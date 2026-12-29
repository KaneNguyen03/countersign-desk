import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { hostHeaderValidationResponse } from "@modelcontextprotocol/server";
import { estimatedRows } from "./caps.ts";
import {
  type Notice,
  browserSignInPage,
  escaped,
  layout,
  listPage,
  messagePage,
  newsBlock,
  notices,
  proposalPage,
  signInPage,
  signedInBlock,
} from "./page.ts";
import type { Admission, Ticket } from "./quota.ts";
import type { Sandbox } from "./sandbox.ts";
import type { BrowserSignIn, SignIn, TestSignIn } from "./sign-in.ts";
import {
  type Done,
  type Session,
  type ProposalView,
  type RefusalReason,
  isUnusableSandbox,
  refusalReasons,
  fingerprintLength,
  sandboxNotStarted,
  sessionEnded,
  signInCodeSeconds,
  signInUsed,
} from "./store.ts";
import { withTimeout } from "./timeout.ts";

export interface PageConfig {
  readonly hostnames: readonly string[];
  readonly sandboxes: DurableObjectNamespace<Sandbox>;
  readonly signIn: SignIn | null;
  readonly assets: Fetcher | null;
  readonly admitted: (ticket: Ticket) => Promise<Admission | null>;
  readonly limitText: (admission: Admission & { admitted: false }) => {
    readonly status: 429 | 503;
    readonly text: string;
    readonly seconds: number;
  };
  readonly readBody: (request: Request) => Promise<Uint8Array | null>;
  readonly now: () => number;
  readonly secret: string | null;
}

export const cookieName = "__Host-countersign";
export const pendingCookieName = "__Host-countersign-pending";
const cookieMostBytes = 1024;
export const signInTimeoutMs = 3000;
const sessionSeconds = 30 * 60;

export const securityHeaders = {
  "content-security-policy":
    "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
} as const;

export const isPagePath = (pathname: string) =>
  pathname === "/approve" ||
  pathname.startsWith("/approve/") ||
  pathname === "/sign-in" ||
  pathname === "/sign-in/back" ||
  pathname === "/sign-out";

const assetPaths = new Map([
  ["/approve/assets/tokens.css", "/tokens.css"],
  ["/approve/assets/approval.css", "/approval.css"],
  [
    "/approve/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
    "/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
  ],
  [
    "/approve/assets/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2",
    "/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2",
  ],
]);

const proposalPath = /^\/approve\/(P-[1-9]\d{0,5})$/;

const fingerprintShape = new RegExp(`^[0-9a-f]{${String(fingerprintLength)}}$`);

const damaged = false;

const fingerprintIn = (url: URL): string | null | typeof damaged => {
  const values = url.searchParams.getAll("sha256");
  const [value] = values;
  return value === undefined
    ? null
    : values.length === 1 && fingerprintShape.test(value)
      ? value
      : damaged;
};

const proposalAddress = (
  id: string,
  fingerprint: string | null,
  notice: string | null = null,
) => {
  const query = [
    ...(notice === null ? [] : [`notice=${notice}`]),
    ...(fingerprint === null ? [] : [`sha256=${fingerprint}`]),
  ].join("&");
  return `/approve/${id}${query === "" ? "" : `?${query}`}`;
};

const returnPath = (value: string | null) =>
  value !== null &&
  new RegExp(
    `^/approve(?:/P-[1-9]\\d{0,5}(?:\\?sha256=[0-9a-f]{${String(fingerprintLength)}})?)?$`,
  ).test(value)
    ? value
    : "/approve";

interface Answer {
  readonly status: number;
  readonly body: string | ReadableStream | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cookies?: readonly string[];
}

const respond = (
  request: Request,
  answer: Answer,
  formTarget: string | null,
) => {
  const response = new Response(
    request.method === "HEAD" ? null : answer.body,
    {
      status: answer.status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        ...securityHeaders,
        ...(formTarget === null
          ? {}
          : {
              "content-security-policy": securityHeaders[
                "content-security-policy"
              ].replace(
                "form-action 'self'",
                `form-action 'self' ${formTarget}`,
              ),
            }),
        ...answer.headers,
      },
    },
  );
  for (const cookie of answer.cookies ?? []) {
    response.headers.append("set-cookie", cookie);
  }
  return response;
};

const withCookies = (answer: Answer, cookies: readonly string[]): Answer => ({
  ...answer,
  cookies: [...(answer.cookies ?? []), ...cookies],
});

const plain = (status: number, text: string, headers = {}): Answer => ({
  status,
  body: text,
  headers: { "content-type": "text/plain; charset=utf-8", ...headers },
});

const page = (
  status: number,
  title: string,
  main: string,
  header = "",
  headers: Readonly<Record<string, string>> = {},
): Answer => ({ status, body: layout(title, header, main), headers });

const redirect = (location: string, headers = {}): Answer => ({
  status: 303,
  body: null,
  headers: { location, ...headers },
});

interface Claim {
  readonly sandbox: string;
  readonly began: number;
  readonly id: string;
  readonly hash: string;
  readonly subject: string;
}

const fromBase64 = (text: string | undefined) => {
  if (text === undefined) {
    return null;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.from(text, "base64url"),
    );
    return Buffer.from(decoded).toString("base64url") === text &&
      decoded.length >= 1 &&
      decoded.length <= 200 &&
      !/[\p{Cc}]/u.test(decoded)
      ? decoded
      : null;
  } catch {
    return null;
  }
};

const hashOf = (id: string) => createHash("sha256").update(id).digest("hex");

const sealOf = (secret: string, purpose: string, text: string) =>
  createHmac("sha256", secret).update(`${purpose}|${text}`).digest("base64url");

const namedIn = (request: Request, name: string) =>
  (request.headers.get("cookie") ?? "")
    .split(/; */)
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));

export const cookiesNamed = (request: Request) => namedIn(request, cookieName);

const sealedParts = (
  request: Request,
  name: string,
  secret: string | null,
  purpose: string,
  count: number,
) => {
  const values = namedIn(request, name);
  const [value] = values;
  if (
    secret === null ||
    values.length !== 1 ||
    value === undefined ||
    value.length > cookieMostBytes
  ) {
    return null;
  }
  const parts = value.split(".");
  const seal = parts.pop();
  return parts.length === count &&
    sameToken(seal ?? null, sealOf(secret, purpose, parts.join(".")))
    ? parts
    : null;
};

const claimOf = (
  request: Request,
  secret: string | null,
  now: number,
): Claim | null => {
  const parts = sealedParts(request, cookieName, secret, "session", 6);
  if (parts === null) {
    return null;
  }
  const [version, sandbox, began, until, id, subject] = parts;
  const sandboxName = fromBase64(sandbox);
  const subjectName = fromBase64(subject);
  const beganMs = began === undefined ? NaN : parseInt(began, 36);
  const untilMs = until === undefined ? NaN : parseInt(until, 36);
  if (
    version !== "v2" ||
    sandboxName === null ||
    subjectName === null ||
    !Number.isSafeInteger(beganMs) ||
    !Number.isSafeInteger(untilMs) ||
    now >= untilMs ||
    id === undefined ||
    !/^[A-Za-z0-9_-]{43}$/.test(id)
  ) {
    return null;
  }
  return {
    sandbox: sandboxName,
    began: beganMs,
    id,
    hash: hashOf(id),
    subject: subjectName,
  };
};

export const sessionCookieFor = (
  secret: string,
  claim: Omit<Claim, "hash">,
  now: number,
) => {
  const body = [
    "v2",
    Buffer.from(claim.sandbox).toString("base64url"),
    claim.began.toString(36),
    (now + sessionSeconds * 1000).toString(36),
    claim.id,
    Buffer.from(claim.subject).toString("base64url"),
  ].join(".");
  return `${cookieName}=${body}.${sealOf(secret, "session", body)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${String(sessionSeconds)}`;
};

const clearedCookie = `${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;

interface Pending {
  readonly verifier: string;
  readonly back: string;
  readonly previous: { readonly sandbox: string; readonly hash: string } | null;
}

const pendingOf = (
  request: Request,
  secret: string | null,
  now: number,
): Pending | null => {
  const parts = sealedParts(request, pendingCookieName, secret, "pending", 6);
  if (parts === null) {
    return null;
  }
  const [version, verifier, back, sandbox, hash, until] = parts;
  const untilMs = until === undefined ? NaN : parseInt(until, 36);
  const previous =
    sandbox === "-" && hash === "-"
      ? null
      : fromBase64(sandbox) !== null && /^[0-9a-f]{64}$/.test(hash ?? "")
        ? { sandbox: fromBase64(sandbox) ?? "", hash: hash ?? "" }
        : undefined;
  const backPath = fromBase64(back);
  return version === "v1" &&
    verifier !== undefined &&
    /^[A-Za-z0-9_-]{43}$/.test(verifier) &&
    backPath !== null &&
    returnPath(backPath) === backPath &&
    previous !== undefined &&
    Number.isSafeInteger(untilMs) &&
    now < untilMs
    ? { verifier, back: backPath, previous }
    : null;
};

const pendingCookieFor = (secret: string, pending: Pending, now: number) => {
  const body = [
    "v1",
    pending.verifier,
    Buffer.from(pending.back).toString("base64url"),
    pending.previous === null
      ? "-"
      : Buffer.from(pending.previous.sandbox).toString("base64url"),
    pending.previous?.hash ?? "-",
    (now + signInCodeSeconds * 1000).toString(36),
  ].join(".");
  return `${pendingCookieName}=${body}.${sealOf(secret, "pending", body)}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=${String(signInCodeSeconds)}`;
};

const clearedPending = `${pendingCookieName}=; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=0`;

export const formToken = (id: string, purpose: string) =>
  createHmac("sha256", id).update(purpose).digest("base64url");

export const decisionPurpose = (proposalId: string, hash: string) =>
  `decide ${proposalId} ${hash}`;

const sameToken = (given: string | null, expected: string) =>
  given !== null &&
  Buffer.byteLength(given) === Buffer.byteLength(expected) &&
  timingSafeEqual(Buffer.from(given), Buffer.from(expected));

const fromThisPage = (request: Request) => {
  const site = request.headers.get("sec-fetch-site");
  return (
    request.headers.get("origin") === new URL(request.url).origin &&
    (site === null || site === "same-origin")
  );
};

const fieldsOf = async (
  config: PageConfig,
  request: Request,
  allowed: readonly string[],
): Promise<URLSearchParams | Answer> => {
  if (
    (request.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.replace(/^[ \t]+|[ \t]+$/g, "") !== "application/x-www-form-urlencoded"
  ) {
    return plain(415, "This page takes only form posts.");
  }
  const body = await config.readBody(request);
  if (body === null) {
    return plain(413, "The form is larger than this page takes.");
  }
  const fields = new URLSearchParams(new TextDecoder().decode(body));
  const names = [...fields.keys()];
  if (
    names.some((name) => !allowed.includes(name)) ||
    new Set(names).size !== names.length
  ) {
    return plain(400, "The form holds a field this page does not take.");
  }
  return fields;
};

const unmapped: readonly string[] = ["not_found", "sandbox_expired", "failed"];

const refusalNotice: Readonly<Record<string, Notice>> = {
  already_decided: "already_decided",
  approval_mismatch: "mismatch",
  proposal_expired: "expired",
  approval_role_refused: "role",
  self_approval: "self",
};

export const approvalPages = (config: PageConfig) => {
  const sandboxOf = (name: string) =>
    config.sandboxes.get(config.sandboxes.idFromName(name));

  const toSignIn = (path: string, notice: string | null) =>
    redirect(
      `/sign-in?return=${encodeURIComponent(path)}${notice === null ? "" : `&notice=${notice}`}`,
      notice === null ? {} : { "set-cookie": clearedCookie },
    );

  const unusable = (error: unknown): Answer | null =>
    error instanceof Error && isUnusableSandbox(error.message)
      ? page(
          503,
          "Sandbox unavailable",
          messagePage(
            "Your sandbox cannot be read",
            "Its records could not be brought up to date, and trying again will not help. It is deleted 24 hours after its first call, and you can sign in to a fresh one then.",
          ),
        )
      : null;

  const refusalOf = (
    admission: Admission | null,
    posted: boolean,
    withSession: boolean,
    asked: { readonly person: boolean; readonly signingOut: boolean } = {
      person: false,
      signingOut: false,
    },
  ): Answer | null => {
    const signedOut = asked.signingOut
      ? { cookies: [clearedCookie] as const }
      : {};
    const outcome = asked.signingOut
      ? "You are signed out in this browser."
      : posted
        ? "Nothing was signed."
        : withSession
          ? "A decision you made before stands."
          : "Nothing was changed.";
    if (admission === null) {
      return {
        ...page(
          503,
          "Try again shortly",
          `${newsBlock("The server could not check its daily limits just now, so it refused this request. Try again in 30 seconds.", "alert")}<h1>Try again shortly</h1>${asked.signingOut ? `<p class="lead">${outcome}</p>` : ""}`,
          "",
          { "retry-after": "30" },
        ),
        ...signedOut,
      };
    }
    if (admission.admitted) {
      return null;
    }
    const limit = config.limitText(admission);
    const heading =
      admission.limit === "principal_window"
        ? "Too many requests this minute"
        : admission.limit.startsWith("principal_")
          ? asked.person
            ? "You have reached today's limit"
            : "This address has reached today's limit"
          : "The day's share is used up";
    const when =
      admission.limit === "principal_window"
        ? `Try again in ${escaped(String(limit.seconds))} seconds.`
        : "Try again after 00:00 UTC.";
    return {
      ...page(
        limit.status,
        "Limit reached",
        `${newsBlock(limit.text, "alert")}<h1>${heading}</h1><p class="lead">${outcome} ${when}</p>`,
        "",
        { "retry-after": String(limit.seconds) },
      ),
      ...signedOut,
    };
  };

  const failedAt = (back?: readonly [string, string]) =>
    page(
      500,
      "Something failed",
      messagePage(
        "This could not be completed",
        "The server could not read or record this just now. If you were deciding a proposal, open it again before you try once more: it shows whether your decision was recorded. If it fails again, tell a person.",
        back,
      ),
    );

  const failed = failedAt();

  const notFromHere = (
    heading: string,
    text: string,
    back?: readonly [string, string],
  ) => page(403, heading, messagePage(heading, text, back));

  const anotherProposal = (
    id: string,
    here: "none" | "other" | "unknown",
    header?: string,
  ) =>
    page(
      404,
      "Another proposal",
      messagePage(
        "This address is for another proposal",
        `${here === "unknown" ? `It names ${id} with a fingerprint this server never makes, so it was not made for the ${id} of any sandbox.` : `It was made for a proposal numbered ${id} in another sandbox, or in this one before it was reset, and ${here === "none" ? `there is no ${id} here now` : `the ${id} here now is a different one`}.`} Nothing was signed. Only a person signed in to the sandbox where a proposal was made can sign it: if the agent works in your sandbox, ask it for a new address; if not, the person who signs in to its sandbox can. The list shows what waits in yours.`,
      ),
      header,
    );

  const signInNotices: Readonly<Record<string, string>> = {
    ended: "Your session ended. Sign in again to come back to the same place.",
    reset:
      "Your sandbox was reset or reached its end since you signed in, and your session went with it. Sign in again.",
    signed_out: "You signed out.",
  };

  const newId = () =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    );

  const signedIn = (
    secret: string,
    person: { readonly subject: string; readonly sandbox: string },
    began: number,
    id: string,
    back: string,
    previous: { readonly sandbox: string; readonly hash: string } | null,
  ) => {
    const cookie = sessionCookieFor(
      secret,
      { sandbox: person.sandbox, began, id, subject: person.subject },
      config.now(),
    );
    return async (): Promise<Answer> => {
      if (previous !== null) {
        try {
          await withTimeout(
            sandboxOf(previous.sandbox).closeSession(previous.hash),
            signInTimeoutMs,
            "the sandbox",
          );
        } catch (error) {
          console.error(error);
        }
      }
      return redirect(back, { "set-cookie": cookie });
    };
  };

  const testSignInRoute = async (
    signIn: TestSignIn,
    secret: string,
    request: Request,
    claim: Claim | null,
  ): Promise<Answer> => {
    const fields = await fieldsOf(config, request, [
      "person",
      "role",
      "return",
    ]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    const back = returnPath(fields.get("return"));
    const person = await signIn.check(
      fields.get("person") ?? "",
      fields.get("role") ?? "",
    );
    if (person === null) {
      return page(
        400,
        "Sign in",
        signInPage(
          signIn.choices,
          back,
          null,
          "Choose one of the test people, in a role that person may take.",
        ),
      );
    }
    const id = newId();
    let began: number;
    try {
      const session = await sandboxOf(person.sandbox).openSession({
        hash: hashOf(id),
        subject: person.subject,
        role: person.role,
      });
      began = Date.parse(session.beganAt);
    } catch (error) {
      console.error(error);
      return unusable(error) ?? failed;
    }
    return signedIn(
      secret,
      person,
      began,
      id,
      back,
      claim === null ? null : { sandbox: claim.sandbox, hash: claim.hash },
    )();
  };

  const browserStart = async (
    signIn: BrowserSignIn,
    secret: string,
    request: Request,
    claim: Claim | null,
  ): Promise<Answer> => {
    const fields = await fieldsOf(config, request, ["return"]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    const verifier = newId();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    return redirect(`${signIn.authOrigin}/person?code_challenge=${challenge}`, {
      "set-cookie": pendingCookieFor(
        secret,
        {
          verifier,
          back: returnPath(fields.get("return")),
          previous:
            claim === null
              ? null
              : { sandbox: claim.sandbox, hash: claim.hash },
        },
        config.now(),
      ),
    });
  };

  const notSignedIn = (
    status: number,
    heading: string,
    text: string,
    back: string | null = null,
  ) =>
    page(
      status,
      heading,
      messagePage(
        heading,
        `${text} This signed nobody in; if you were signed in here, you still are.`,
        [
          back === null || back === "/approve"
            ? "/sign-in"
            : `/sign-in?return=${encodeURIComponent(back)}`,
          "Start the sign-in again",
        ],
      ),
    );

  const backRoute = async (
    signIn: BrowserSignIn,
    secret: string,
    request: Request,
  ): Promise<Answer> => {
    const fields = await fieldsOf(config, request, ["code", "role"]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    const role = fields.get("role");
    const roleTaken = role === "supervisor" || role === "admin";
    const pending = pendingOf(request, secret, config.now());
    let person: Awaited<ReturnType<BrowserSignIn["redeem"]>>;
    try {
      person = await withTimeout(
        signIn.redeem(fields.get("code") ?? "", pending?.verifier ?? ""),
        signInTimeoutMs,
      );
    } catch (error) {
      console.error(error);
      return notSignedIn(
        503,
        "The sign-in could not be checked",
        "The server could not ask the sign-in just now. Try the same button again in 30 seconds: the sign-in this browser started still stands.",
        pending?.back ?? null,
      );
    }
    if (person !== null && (pending === null || !person.thisBrowser)) {
      try {
        await withTimeout(
          sandboxOf(person.sandbox).spendSignIn(person.nonce),
          signInTimeoutMs,
          "the sandbox",
        );
      } catch (error) {
        console.error(error);
      }
    }
    if (pending === null) {
      return notSignedIn(
        400,
        "This browser holds no open sign-in",
        "None was started in it, the one started in it was finished already or is more than 10 minutes old, or this browser keeps no cookie from this site.",
      );
    }
    if (person === null || !person.thisBrowser) {
      return notSignedIn(
        400,
        "This sign-in cannot be used",
        "It was not made for the sign-in this browser has open, it is more than 10 minutes old, or this browser's 24 hours ended. The sign-in this browser has open still stands.",
        pending.back,
      );
    }
    const taken = (answer: Answer) => withCookies(answer, [clearedPending]);
    if (!roleTaken) {
      return taken(
        notSignedIn(
          400,
          "Choose a role",
          "The sign-in came back without a role you may sign with.",
          pending.back,
        ),
      );
    }
    const id = newId();
    let began: number;
    try {
      const session = await sandboxOf(person.sandbox).openSession({
        hash: hashOf(id),
        subject: person.person,
        role,
        once: person.nonce,
        madeAt: person.madeAt,
        endsAt: person.endsAt * 1000,
      });
      began = Date.parse(session.beganAt);
    } catch (error) {
      if (error instanceof Error && error.message === signInUsed) {
        return taken(
          notSignedIn(
            409,
            "This sign-in was used already",
            "Each sign-in works once.",
            pending.back,
          ),
        );
      }
      if (error instanceof Error && error.message === sandboxNotStarted) {
        return taken(
          page(
            409,
            "Nothing to sign yet",
            messagePage(
              "Nothing to sign yet",
              "No agent signed in from this browser has called a tool yet, so there is nothing to sign. Nobody was signed in. Once your agent proposes something, open the address it gives you, in this browser.",
            ),
          ),
        );
      }
      console.error(error);
      return taken(unusable(error) ?? failed);
    }
    return taken(
      await signedIn(
        secret,
        { subject: person.person, sandbox: person.sandbox },
        began,
        id,
        pending.back,
        pending.previous,
      )(),
    );
  };

  const signInRoute = async (
    request: Request,
    url: URL,
    claim: Claim | null,
  ): Promise<Answer> => {
    const signIn = config.signIn;
    const back = returnPath(url.searchParams.get("return"));
    if (request.method !== "POST") {
      const notice = url.searchParams.get("notice");
      const news =
        claim === null &&
        notice !== null &&
        Object.hasOwn(signInNotices, notice)
          ? (signInNotices[notice] ?? null)
          : null;
      return page(
        200,
        "Sign in",
        signIn?.kind === "browser"
          ? browserSignInPage(
              new URL(request.url).host,
              new URL(signIn.authOrigin).host,
              back,
              news,
            )
          : signInPage(
              signIn === null ? null : signIn.choices,
              back,
              news,
              null,
            ),
      );
    }
    if (signIn === null || config.secret === null) {
      return page(403, "Sign in", signInPage(null, "/approve", null, null));
    }
    return signIn.kind === "test"
      ? testSignInRoute(signIn, config.secret, request, claim)
      : browserStart(signIn, config.secret, request, claim);
  };

  const signOutRoute = async (
    request: Request,
    claim: Claim | null,
  ): Promise<Answer> => {
    const fields = await fieldsOf(config, request, ["token"]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    if (
      claim === null ||
      !sameToken(fields.get("token"), formToken(claim.id, "sign-out"))
    ) {
      return notFromHere(
        "Nothing was changed",
        "This sign-out form belongs to an earlier sign-in, or it did not come from your page. Sign out from the page you have open now.",
      );
    }
    try {
      await sandboxOf(claim.sandbox).closeSession(claim.hash);
    } catch (error) {
      console.error(error);
      return unusable(error) ?? failed;
    }
    return redirect("/sign-in?notice=signed_out", {
      "set-cookie": clearedCookie,
    });
  };

  const decideRoute = async (
    request: Request,
    id: string,
    claim: Claim,
  ): Promise<Answer> => {
    const part = fingerprintIn(new URL(request.url));
    const fingerprint = part === damaged ? null : part;
    const fields = await fieldsOf(config, request, [
      "hash",
      "verdict",
      "reason",
      "token",
    ]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    const hash = fields.get("hash") ?? "";
    const verdict = fields.get("verdict");
    if (
      !/^[0-9a-f]{64}$/.test(hash) ||
      (verdict !== "approve" && verdict !== "reject") ||
      !sameToken(
        fields.get("token"),
        formToken(claim.id, decisionPurpose(id, hash)),
      )
    ) {
      return notFromHere(
        "Nothing was signed",
        "This form belongs to an earlier sign-in, or it did not come from your page. Open the proposal again and decide there.",
        [proposalAddress(id, fingerprint), `Open ${id} again`],
      );
    }
    if (fingerprint !== null && !hash.startsWith(fingerprint)) {
      return anotherProposal(id, "other");
    }
    const reason = fields.get("reason");
    if (
      verdict === "reject" &&
      !(refusalReasons as readonly (string | null)[]).includes(reason)
    ) {
      return redirect(
        `${proposalAddress(id, fingerprint, "reason")}#reason-error`,
      );
    }
    if (verdict === "approve" && reason !== null) {
      return plain(400, "An approval takes no reason.");
    }
    let person: Session | null;
    try {
      person = await sandboxOf(claim.sandbox).sessionOf(claim.hash);
    } catch (error) {
      console.error(error);
      return unusable(error) ?? failed;
    }
    if (person === null) {
      return toSignIn(proposalAddress(id, fingerprint), "ended");
    }
    const refused = refusalOf(
      await config.admitted({
        at: config.now(),
        who: {
          kind: "subject",
          subject: person.subject,
          sandbox: claim.sandbox,
        },
        toolCall: false,
        sandboxRows: estimatedRows.auditedCall,
        outcome: "page",
      }),
      true,
      true,
    );
    if (refused !== null) {
      return refused;
    }
    let decided: Done<ProposalView>;
    try {
      decided = await sandboxOf(claim.sandbox).recordDecision({
        sessionHash: claim.hash,
        proposalId: id,
        shownHash: hash,
        verdict,
        reason: verdict === "reject" ? (reason as RefusalReason) : null,
      });
    } catch (error) {
      if (error instanceof Error && error.message === sessionEnded) {
        return toSignIn(proposalAddress(id, fingerprint), "ended");
      }
      console.error(error);
      return (
        unusable(error) ??
        failedAt([proposalAddress(id, fingerprint), `Open ${id} again`])
      );
    }
    const notice: Notice | null =
      decided.done !== undefined
        ? verdict === "approve"
          ? "approved"
          : "refused"
        : (refusalNotice[decided.refused] ??
          (unmapped.includes(decided.refused) ? null : "cannot_run"));
    if (notice === null) {
      return decided.refused === "not_found"
        ? page(
            404,
            "No such proposal",
            messagePage(
              "No such proposal",
              `There is no proposal ${id} in your sandbox. Proposals live in the sandbox that made them, and ids start again after a reset.`,
            ),
          )
        : decided.refused === "sandbox_expired"
          ? toSignIn(proposalAddress(id, fingerprint), "reset")
          : failed;
    }
    return redirect(`${proposalAddress(id, fingerprint, notice)}#news`);
  };

  const readRoute = async (
    url: URL,
    id: string | null,
    claim: Claim,
  ): Promise<Answer> => {
    const part = fingerprintIn(url);
    const fingerprint = part === damaged ? null : part;
    const data = await sandboxOf(claim.sandbox).approvalPage(claim.hash);
    if (data.session === null) {
      return toSignIn(
        id === null ? url.pathname : proposalAddress(id, fingerprint),
        data.firstChangeAt === null ||
          Date.parse(data.firstChangeAt) > claim.began
          ? "reset"
          : "ended",
      );
    }
    const session = data.session;
    const header = signedInBlock(
      session,
      formToken(claim.id, "sign-out"),
      config.signIn?.kind === "browser"
        ? `${config.signIn.authOrigin}/sign-ins`
        : null,
    );
    if (id === null) {
      return page(
        200,
        "Proposals",
        listPage(data.items, session, null),
        header,
      );
    }
    const item = data.items.find((entry) => entry.proposal.id === id);
    if (
      fingerprint !== null &&
      item?.hash.slice(0, fingerprintLength) !== fingerprint
    ) {
      return anotherProposal(id, item === undefined ? "none" : "other", header);
    }
    if (item === undefined) {
      return page(
        404,
        "No such proposal",
        messagePage(
          "No such proposal",
          `There is no proposal ${id} in your sandbox. Proposals live in the sandbox that made them, and ids start again after a reset.`,
        ),
        header,
      );
    }
    const asked = url.searchParams.get("notice");
    const notice = notices.find((entry) => entry === asked) ?? null;
    return page(
      200,
      id,
      proposalPage(
        item,
        data.items,
        session,
        formToken(claim.id, decisionPurpose(id, item.hash)),
        notice,
        fingerprint,
      ),
      header,
    );
  };

  const assetRoute = async (url: URL, source: string): Promise<Answer> => {
    if (config.assets === null) {
      return plain(404, "Not found.");
    }
    const asset = await config.assets.fetch(new URL(source, url.origin));
    if (!asset.ok) {
      return plain(404, "Not found.");
    }
    return {
      status: 200,
      body: asset.body,
      headers: {
        "content-type":
          asset.headers.get("content-type") ?? "application/octet-stream",
        "cache-control": "public, max-age=3600",
      },
    };
  };

  const answer = async (request: Request): Promise<Answer> => {
    if (request.headers.has("authorization")) {
      return plain(
        403,
        "The approval page takes no Authorization header and no bearer token. A person signs in on the page itself.",
      );
    }
    if (hostHeaderValidationResponse(request, [...config.hostnames])) {
      return plain(
        403,
        "This page answers only on this site's own host names.",
      );
    }
    const url = new URL(request.url);
    const { pathname } = url;
    const proposal = proposalPath.exec(pathname)?.[1] ?? null;
    const asset = assetPaths.get(pathname) ?? null;
    const methods =
      pathname === "/sign-out" || pathname === "/sign-in/back"
        ? ["POST"]
        : pathname === "/sign-in" || proposal !== null
          ? ["GET", "HEAD", "POST"]
          : pathname === "/approve" || asset !== null
            ? ["GET", "HEAD"]
            : null;
    if (methods === null) {
      return page(
        404,
        "Not found",
        messagePage("Not found", "There is no such page here."),
      );
    }
    if (!methods.includes(request.method)) {
      return plain(405, "This page does not take that method.", {
        allow: methods.join(", "),
      });
    }
    const signIn = config.signIn;
    const backPath = pathname === "/sign-in/back";
    if (
      request.method === "POST" &&
      (backPath
        ? signIn?.kind !== "browser" ||
          request.headers.get("origin") !== signIn.authOrigin
        : !fromThisPage(request))
    ) {
      return plain(
        403,
        backPath
          ? "This sign-in must come from the sign-in page of this site."
          : "This form must be sent from this page on this site.",
      );
    }
    const destination = request.headers.get("sec-fetch-dest");
    const speculative =
      request.headers.has("sec-purpose") ||
      (request.headers.get("purpose") ?? "").toLowerCase() === "prefetch";
    if (
      request.method !== "POST" &&
      asset === null &&
      (speculative || (destination !== null && destination !== "document"))
    ) {
      return plain(403, "The approval page opens only as a page of its own.");
    }
    const claim = claimOf(request, config.secret, config.now());
    const opensSession =
      request.method === "POST" &&
      config.secret !== null &&
      ((signIn?.kind === "test" && pathname === "/sign-in") ||
        (signIn?.kind === "browser" && backPath));
    const person =
      claim !== null &&
      !opensSession &&
      asset === null &&
      signIn?.kind === "browser"
        ? claim
        : null;
    const admission = await config.admitted({
      at: config.now(),
      who:
        person === null
          ? {
              kind: "address",
              address: request.headers.get("cf-connecting-ip"),
            }
          : {
              kind: "subject",
              subject: person.subject,
              sandbox: person.sandbox,
            },
      toolCall: false,
      sandboxRows: opensSession
        ? signIn?.kind === "browser"
          ? estimatedRows.browserSession
          : estimatedRows.session
        : 0,
      outcome: opensSession
        ? "sign_in"
        : person === null
          ? "page"
          : request.method === "POST" && proposal !== null
            ? "decision"
            : "person_page",
    });
    const refused = refusalOf(
      admission,
      request.method === "POST",
      claim !== null,
      {
        person: person !== null,
        signingOut: pathname === "/sign-out" && claim !== null,
      },
    );
    if (refused !== null) {
      return refused;
    }
    if (asset !== null) {
      return assetRoute(url, asset);
    }
    if (pathname === "/sign-in") {
      return signInRoute(request, url, claim);
    }
    if (backPath) {
      return signIn?.kind === "browser" && config.secret !== null
        ? await backRoute(signIn, config.secret, request)
        : page(403, "Sign in", signInPage(null, "/approve", null, null));
    }
    if (pathname === "/sign-out") {
      return signOutRoute(request, claim);
    }
    const part = fingerprintIn(url);
    if (proposal !== null && part === damaged) {
      return anotherProposal(proposal, "unknown");
    }
    if (claim === null) {
      return toSignIn(
        proposal === null
          ? pathname
          : proposalAddress(proposal, part === damaged ? null : part),
        cookiesNamed(request).length > 0 ? "ended" : null,
      );
    }
    try {
      return request.method === "POST" && proposal !== null
        ? await decideRoute(request, proposal, claim)
        : await readRoute(url, proposal, claim);
    } catch (error) {
      console.error(error);
      return unusable(error) ?? failed;
    }
  };

  return async (request: Request) =>
    respond(
      request,
      await answer(request).catch((error: unknown) => {
        console.error(error);
        return unusable(error) ?? failed;
      }),
      config.signIn?.kind === "browser" ? config.signIn.authOrigin : null,
    );
};
