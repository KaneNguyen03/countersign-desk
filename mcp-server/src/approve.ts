import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { hostHeaderValidationResponse } from "@modelcontextprotocol/server";
import { estimatedRows } from "./caps.ts";
import {
  type Notice,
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
import type { SignIn } from "./sign-in.ts";
import {
  type Done,
  type Session,
  type ProposalView,
  type RefusalReason,
  isUnusableSandbox,
  refusalReasons,
  fingerprintLength,
  sessionEnded,
} from "./store.ts";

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
}

export const cookieName = "__Host-countersign";
const cookieMostBytes = 1024;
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
}

const respond = (request: Request, answer: Answer) =>
  new Response(request.method === "HEAD" ? null : answer.body, {
    status: answer.status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...securityHeaders,
      ...answer.headers,
    },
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
}

const fromBase64 = (text: string) => {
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

export const cookiesNamed = (request: Request) =>
  (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`))
    .map((part) => part.slice(cookieName.length + 1));

const claimOf = (request: Request): Claim | null => {
  const values = cookiesNamed(request);
  const [value] = values;
  if (values.length !== 1 || value === undefined) {
    return null;
  }
  if (value.length > cookieMostBytes) {
    return null;
  }
  const [version, sandbox, began, id, extra] = value.split(".");
  const sandboxName = sandbox === undefined ? null : fromBase64(sandbox);
  const beganMs = began === undefined ? NaN : parseInt(began, 36);
  if (
    version !== "v1" ||
    extra !== undefined ||
    sandboxName === null ||
    !Number.isSafeInteger(beganMs) ||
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
  };
};

const cookieFor = (claim: Claim) =>
  `${cookieName}=v1.${Buffer.from(claim.sandbox).toString("base64url")}.${claim.began.toString(36)}.${claim.id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${String(sessionSeconds)}`;

const clearedCookie = `${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;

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
    (request.headers.get("content-type") ?? "").split(";")[0]?.trim() !==
    "application/x-www-form-urlencoded"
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
  ): Answer | null => {
    if (admission === null) {
      return page(
        503,
        "Try again shortly",
        `${newsBlock("The server could not check its daily limits just now, so it refused this request. Try again in 30 seconds.", "alert")}<h1>Try again shortly</h1>`,
        "",
        { "retry-after": "30" },
      );
    }
    if (admission.admitted) {
      return null;
    }
    const limit = config.limitText(admission);
    return page(
      limit.status,
      "Limit reached",
      `${newsBlock(limit.text, "alert")}<h1>${admission.limit === "principal_window" ? "Too many requests this minute" : "The day's share is used up"}</h1><p class="lead">${posted ? "Nothing was signed." : withSession ? "A decision you made before stands." : "Nothing was changed."} Try again in ${escaped(String(limit.seconds))} seconds.</p>`,
      "",
      { "retry-after": String(limit.seconds) },
    );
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

  const signInRoute = async (
    request: Request,
    url: URL,
    claim: Claim | null,
  ): Promise<Answer> => {
    if (request.method !== "POST") {
      const notice = url.searchParams.get("notice");
      return page(
        200,
        "Sign in",
        signInPage(
          config.signIn?.choices ?? null,
          returnPath(url.searchParams.get("return")),
          claim === null &&
            notice !== null &&
            Object.hasOwn(signInNotices, notice)
            ? (signInNotices[notice] ?? null)
            : null,
          null,
        ),
      );
    }
    if (config.signIn === null) {
      return page(403, "Sign in", signInPage(null, "/approve", null, null));
    }
    const fields = await fieldsOf(config, request, [
      "person",
      "role",
      "return",
    ]);
    if (!(fields instanceof URLSearchParams)) {
      return fields;
    }
    const back = returnPath(fields.get("return"));
    const person = await config.signIn.check(
      fields.get("person") ?? "",
      fields.get("role") ?? "",
    );
    if (person === null) {
      return page(
        400,
        "Sign in",
        signInPage(
          config.signIn.choices,
          back,
          null,
          "Choose one of the test people, in a role that person may take.",
        ),
      );
    }
    if (claim !== null) {
      try {
        await sandboxOf(claim.sandbox).closeSession(claim.hash);
      } catch (error) {
        console.error(error);
      }
    }
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    );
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
    return redirect(back, {
      "set-cookie": cookieFor({
        sandbox: person.sandbox,
        began,
        id,
        hash: hashOf(id),
      }),
    });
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
    const header = signedInBlock(session, formToken(claim.id, "sign-out"));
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
      pathname === "/sign-out"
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
    if (request.method === "POST" && !fromThisPage(request)) {
      return plain(403, "This form must be sent from this page on this site.");
    }
    const claim = claimOf(request);
    const signingIn = pathname === "/sign-in" && request.method === "POST";
    const admission = await config.admitted({
      at: config.now(),
      who: {
        kind: "address",
        address: request.headers.get("cf-connecting-ip"),
      },
      toolCall: false,
      sandboxRows: signingIn ? estimatedRows.session : 0,
      outcome: signingIn ? "sign_in" : "page",
    });
    const refused = refusalOf(
      admission,
      request.method === "POST",
      claim !== null,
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
    );
};
