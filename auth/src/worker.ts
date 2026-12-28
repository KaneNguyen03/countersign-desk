import {
  AuthorizationError,
  CimdFetchError,
  OAuthAuthorizationServer,
} from "@cloudflare/workers-oauth-provider";
import {
  type AuthConfig,
  type AuthEnv,
  accessTokenSeconds,
  consentPageSeconds,
  grantedScopes,
  localHostnames,
  registrationSeconds,
  renewBeforeSeconds,
  scopesSupported,
  mostBodyBytes,
  servable,
  urlOf,
} from "./config.ts";
import {
  cookieValue,
  identityCookieOf,
  identityFrom,
  identityLifetimeSeconds,
  isChallenge,
  newIdentity,
  personCodeOf,
  principalsOf,
  setIdentityCookie,
} from "./identity.ts";
import {
  type AgentRole,
  type SignInFacts,
  consentPage,
  isAgentRole,
  layout,
  messagePage,
  noAgentPage,
  personPage,
  endedPage,
  gonePage,
  signInsPage,
} from "./page.ts";

export interface GrantProps {
  readonly role: AgentRole;
  readonly sandbox: string;
  readonly endsAt: number;
}

const isGrantProps = (value: unknown): value is GrantProps =>
  typeof value === "object" &&
  value !== null &&
  "role" in value &&
  isAgentRole(value.role) &&
  "sandbox" in value &&
  typeof value.sandbox === "string" &&
  "endsAt" in value &&
  typeof value.endsAt === "number";

export interface GrantMetadata {
  readonly role: AgentRole;
  readonly app: string | null;
}

const shortestTokenSeconds = 60;

const servers = new Map<string, OAuthAuthorizationServer<AuthEnv>>();

export const serverOf = (config: AuthConfig, now: () => number) => {
  const key = JSON.stringify([config.issuer, config.resources]);
  const found = servers.get(key);
  if (found !== undefined) {
    return found;
  }
  const made = new OAuthAuthorizationServer<AuthEnv>({
    issuer: config.issuer,
    resources: config.resources,
    scopesSupported: [...scopesSupported],
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    clientIdMetadataDocumentFallback: false,
    clientRegistrationTTL: registrationSeconds,
    accessTokenTTL: accessTokenSeconds,
    refreshTokenTTL: 24 * 60 * 60,
    tokenExchangeCallback: ({ grantType, props }) => {
      if (!isGrantProps(props)) {
        return { accessTokenTTL: 60, refreshTokenTTL: 0 };
      }
      const left = Math.floor(props.endsAt - now() / 1000);
      if (left < shortestTokenSeconds) {
        throw new Error("this sign-in has ended");
      }
      const accessTokenTTL = Math.min(accessTokenSeconds, left);
      return grantType === "authorization_code"
        ? { accessTokenTTL, refreshTokenTTL: left }
        : { accessTokenTTL };
    },
    onError: () => undefined,
  });
  servers.set(key, made);
  return made;
};

export type Step =
  | "oauth"
  | "oauth_consent"
  | "oauth_grant"
  | "oauth_registration"
  | "oauth_token"
  | "oauth_revocation"
  | "oauth_listing"
  | "oauth_ending";

export interface AuthTicket {
  readonly at: number;
  readonly who: { readonly kind: "address"; readonly address: string | null };
  readonly toolCall: false;
  readonly sandboxRows: 0;
  readonly outcome: Step;
}

export type AuthAdmission =
  | { readonly admitted: true }
  | {
      readonly admitted: false;
      readonly limit: string;
      readonly retryAfterSeconds: number;
    };

export type QuotaGate = (ticket: AuthTicket) => Promise<unknown>;

const isAuthAdmission = (value: unknown): value is AuthAdmission =>
  typeof value === "object" &&
  value !== null &&
  "admitted" in value &&
  (value.admitted === true ||
    (value.admitted === false &&
      "limit" in value &&
      typeof value.limit === "string" &&
      "retryAfterSeconds" in value &&
      typeof value.retryAfterSeconds === "number" &&
      Number.isFinite(value.retryAfterSeconds)));

export const quotaTimeoutMs = 3000;

const withTimeout = <T>(work: Promise<T>, ms: number) =>
  Promise.race([
    work,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => {
        reject(new Error("timed out"));
      }, ms),
    ),
  ]);

export const securityHeaders = (formTarget: string | null) => ({
  "content-security-policy": `default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'${formTarget === null ? "" : ` ${formTarget}`}; frame-ancestors 'none'; base-uri 'none'`,
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
});

export const formTargetOf = (redirectUri: string) =>
  urlOf(redirectUri)?.origin ?? null;

const html = (
  status: number,
  title: string,
  main: string,
  headers: HeadersInit = {},
  formTarget: string | null = null,
) => {
  const answer = new Headers(headers);
  for (const [name, value] of Object.entries(securityHeaders(formTarget))) {
    answer.set(name, value);
  }
  answer.set("content-type", "text/html; charset=utf-8");
  return new Response(layout(title, main), { status, headers: answer });
};

const plain = (status: number, text: string, headers: HeadersInit = {}) =>
  new Response(text, {
    status,
    headers: {
      ...securityHeaders(null),
      "content-type": "text/plain; charset=utf-8",
      ...headers,
    },
  });

const oauthError = (
  status: number,
  error: string,
  description: string,
  headers: HeadersInit = {},
) =>
  Response.json(
    { error, error_description: description },
    {
      status,
      headers: { "cache-control": "no-store", ...headers },
    },
  );

const assetPaths = new Map([
  ["/authorize/assets/tokens.css", "/tokens.css"],
  ["/authorize/assets/approval.css", "/approval.css"],
  [
    "/authorize/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
    "/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
  ],
  [
    "/authorize/assets/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2",
    "/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2",
  ],
]);

const limitWords: Readonly<Record<string, readonly [string, string]>> = {
  principal_window: [
    "Too many requests from this address",
    "This address sent more than 600 requests in a minute. {nothing} Try again in a minute.",
  ],
  oauth_grants: [
    "Today's sign-ins are used up",
    "Countersign Desk signs in at most 30 agents a day, and today's 30 are done. {nothing} Sign-in opens again at 00:00 UTC; the read-only address needs no sign-in and still works.",
  ],
  principal_oauth_grants: [
    "This address has signed in enough agents today",
    "One address may sign in 3 agents a day, and this one has. {nothing} Sign-in opens again at 00:00 UTC.",
  ],
  oauth_listings: [
    "Today's lists are used up",
    "This demo shares a small free allowance with another project, and today's share of sign-in lists is used up. {nothing} The list opens again at 00:00 UTC, and every sign-in still ends by itself at the time it was given.",
  ],
  principal_oauth_listings: [
    "This address has opened the list enough today",
    "One address may open the list of sign-ins 10 times a day, and this one has. {nothing} It opens again at 00:00 UTC.",
  ],
  oauth_revocations: [
    "Today's revocations are used up",
    "This demo shares a small free allowance with another project, and today's share of revoked tokens is used up. {nothing} A sign-in still ends by itself at the time it was given.",
  ],
  principal_oauth_revocations: [
    "This address has revoked enough tokens today",
    "One address may revoke 10 tokens a day, and this one has. {nothing} It may revoke more after 00:00 UTC.",
  ],
  oauth_endings: [
    "Today's endings are used up",
    "This demo shares a small free allowance with another project, and today's share of ended sign-ins is used up. {nothing} A sign-in still ends by itself at the time it was given.",
  ],
  principal_oauth_endings: [
    "This address has ended enough sign-ins today",
    "One address may end 10 sign-ins a day, and this one has. {nothing} It may end more after 00:00 UTC.",
  ],
};

const shareWords = [
  "Today's share is used up",
  "This demo shares a small free allowance with another project, and today's share of it is used up. {nothing} Try again after 00:00 UTC.",
] as const;

const addressWords = [
  "Too many sign-in requests from this address",
  "This address has asked for more than a sign-in needs today. {nothing} Try again after 00:00 UTC.",
] as const;

const nothingDone = (path: string) =>
  path === "/sign-ins"
    ? "Nothing was changed."
    : path === "/person"
      ? "Nobody was signed in."
      : "Nothing was given to the app.";

const wordsOf = (limit: string, path: string) => {
  const [heading, text] =
    limitWords[limit] ??
    (limit.startsWith("principal_") ? addressWords : shareWords);
  return [heading, text.replace("{nothing}", nothingDone(path))] as const;
};

export interface AuthDeps {
  readonly config: AuthConfig | null;
  readonly env: AuthEnv;
  readonly quota: QuotaGate;
  readonly hold: (key: string, at: number) => Promise<unknown>;
  readonly release: (key: string) => Promise<unknown>;
  readonly assets: Fetcher | null;
  readonly now: () => number;
}

const readForm = async (request: Request) => {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > mostBodyBytes) {
    return null;
  }
  const reader = request.clone().body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (part === undefined || part.done) {
      break;
    }
    size += part.value.byteLength;
    if (size > mostBodyBytes) {
      await reader?.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
};

const sameOrigin = (request: Request, issuer: string) =>
  request.headers.get("origin") === issuer &&
  ["same-origin", null].includes(request.headers.get("sec-fetch-site"));

const consentFields = new Set(["handle", "decision", "role", "shown"]);

const expiredPage = () =>
  html(
    410,
    "Expired",
    messagePage(
      "This sign-in page has expired",
      "A sign-in page lasts 10 minutes. Nothing was given to the app. Start the sign-in again from the app.",
    ),
  );

const onThisComputer = (address: string | undefined) => {
  const target = urlOf(address ?? "");
  return target !== null && localHostnames.includes(target.hostname);
};

const consentError = (error: unknown) => {
  if (
    error instanceof AuthorizationError &&
    error.redirectTo !== undefined &&
    onThisComputer(error.redirectTo)
  ) {
    return new Response(null, {
      status: 303,
      headers: { location: error.redirectTo },
    });
  }
  if (error instanceof CimdFetchError) {
    return html(
      400,
      "Unreadable app",
      messagePage(
        "This app could not be read",
        "Its address names a description this sign-in could not fetch or could not accept: it did not answer in time, was too large, redirected, or was not a valid description of an app. Nothing was given to the app.",
      ),
    );
  }
  if (error instanceof AuthorizationError && error.redirectTo === undefined) {
    return /redirect/i.test(error.description)
      ? html(
          400,
          "Address does not match",
          messagePage(
            "The return address does not match",
            "The app did not name a return address this page can use: one it registered, over https or on this computer. So this page will not send the sign-in anywhere. Nothing was given to the app.",
          ),
        )
      : /client_id/i.test(error.description)
        ? html(
            400,
            "Unknown app",
            messagePage(
              "This site does not know this app",
              "An app that registers itself here is forgotten after 2 days without use. Nothing was given to the app. If starting again shows this page again, remove the server from the app and add it again.",
            ),
          )
        : html(
            400,
            "Not a sign-in",
            messagePage(
              "This sign-in request cannot be used",
              `${error.description}. Nothing was given to the app. Start the sign-in again from the app.`,
            ),
          );
  }
  if (error instanceof AuthorizationError) {
    return html(
      400,
      "Not a sign-in",
      messagePage(
        "This sign-in request cannot be used",
        `${error.description}. Nothing was given to the app, and this page does not send it to an address off this computer that anybody may register. Start the sign-in again from the app.`,
      ),
    );
  }
  throw error;
};

const sha256 = async (text: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const agentKey = (agent: string) => sha256(`agent|${agent}`);

const onceKeyOf = (form: URLSearchParams | null) => {
  const grant = form?.get("grant_type") ?? "";
  const token = form?.get("token") ?? "";
  if (grant === "" && token !== "") {
    return agentKey(token.split(":", 1)[0] ?? "");
  }
  const secret =
    grant === "authorization_code"
      ? form?.get("code")
      : grant === "refresh_token"
        ? form?.get("refresh_token")
        : null;
  return typeof secret === "string" && secret !== ""
    ? sha256(`${grant}|${secret}`)
    : null;
};

const stepOf = (
  request: Request,
  path: string,
  form: URLSearchParams | null,
): Step => {
  if (path === "/authorize") {
    return request.method !== "POST" ? "oauth_consent" : "oauth";
  }
  if (path === "/sign-ins") {
    return "oauth";
  }
  if (request.method !== "POST") {
    return "oauth";
  }
  if (path === "/oauth/register") {
    return "oauth_registration";
  }
  if (path !== "/oauth/token" || form === null) {
    return "oauth";
  }
  const grant = form.get("grant_type");
  return (grant ?? "") === "" && form.has("token")
    ? "oauth_revocation"
    : "oauth_token";
};

type Once = (
  key: string,
  busy: () => Response,
  work: () => Promise<Response>,
) => Promise<Response>;

interface PersonRequest {
  readonly request: Request;
  readonly url: URL;
  readonly config: AuthConfig;
  readonly fields: URLSearchParams | null;
  readonly oauth: ReturnType<OAuthAuthorizationServer<AuthEnv>["getOAuthApi"]>;
  readonly kv: KVNamespace;
  readonly nowSeconds: number;
  readonly nowMs: number;
  readonly once: Once;
  readonly admit: (step: Step) => Promise<Response | null>;
}

const grantIdShape = /^[A-Za-z0-9_-]{1,64}$/;

const metadataOf = (value: unknown): Partial<GrantMetadata> =>
  typeof value === "object" && value !== null
    ? (value as Partial<GrantMetadata>)
    : {};

const personRoutes = async (asked: PersonRequest): Promise<Response> => {
  const { request, url, config, nowSeconds } = asked;
  const identity = await identityFrom(
    config.secret,
    identityCookieOf(request),
    nowSeconds,
  );
  if (identity === null) {
    return html(200, "No agent yet", noAgentPage(config.site));
  }
  const principals = await principalsOf(config.secret, identity);
  if (!servable(principals)) {
    return plain(500, "This sign-in could not make a usable identity.");
  }
  if (url.pathname === "/person") {
    const challenges = url.searchParams.getAll("code_challenge");
    const [challenge] = challenges;
    if (challenges.length !== 1 || !isChallenge(challenge)) {
      return html(
        400,
        "Not a sign-in",
        messagePage(
          "This sign-in request cannot be used",
          `It did not come from the sign-in on ${new URL(config.site).host}, which starts every person's sign-in. Nobody was signed in. Start again there.`,
        ),
      );
    }
    const answer = html(
      200,
      "Sign in to sign proposals",
      personPage({
        site: config.site,
        authHost: url.host,
        code: await personCodeOf(
          config.secret,
          principals,
          challenge,
          asked.nowMs,
        ),
        endsAt: principals.endsAt,
      }),
      {},
      config.site,
    );
    answer.headers.set("referrer-policy", "strict-origin");
    return answer;
  }
  if (request.method !== "POST") {
    const full = await asked.admit("oauth_listing");
    if (full !== null) {
      return full;
    }
    const listed = await asked.oauth.listUserGrants(principals.agent);
    const grants: SignInFacts[] = listed.items
      .filter(
        (grant) =>
          grant.expiresAt === undefined || grant.expiresAt > nowSeconds,
      )
      .map((grant) => {
        const metadata = metadataOf(grant.metadata);
        return {
          id: grant.id,
          app: typeof metadata.app === "string" ? metadata.app : null,
          role: typeof metadata.role === "string" ? metadata.role : null,
          scopes: grant.scope,
          createdAt: grant.createdAt,
          expiresAt: grant.expiresAt ?? null,
        };
      })
      .sort((first, second) => second.createdAt - first.createdAt);
    return html(200, "Sign-ins", signInsPage(grants));
  }
  const fields = asked.fields ?? new URLSearchParams();
  const grant = fields.get("grant") ?? "";
  if (
    [...fields.keys()].some((name) => name !== "grant") ||
    fields.getAll("grant").length !== 1 ||
    !grantIdShape.test(grant)
  ) {
    return html(
      400,
      "Refused",
      messagePage(
        "This form was refused",
        "It held a choice this page did not offer. Nothing was changed.",
      ),
    );
  }
  return asked.once(
    await agentKey(principals.agent),
    () =>
      html(
        503,
        "Busy",
        messagePage(
          "Another request for this browser's agent is being answered",
          "Nothing was changed yet. Try again in a moment.",
        ),
        { "retry-after": "1" },
      ),
    async () => {
      if ((await asked.kv.get(`grant:${principals.agent}:${grant}`)) === null) {
        return html(404, "Already ended", gonePage());
      }
      const full = await asked.admit("oauth_ending");
      if (full !== null) {
        return full;
      }
      await asked.oauth.revokeGrant(grant, principals.agent);
      return html(200, "Ended", endedPage());
    },
  );
};

export const authHandler =
  (deps: AuthDeps) =>
  async (request: Request, ctx: ExecutionContext): Promise<Response> => {
    const { config } = deps;
    if (config === null) {
      return plain(404, "Sign-in is not set up on this site.");
    }
    const url = new URL(request.url);
    if (url.hostname !== config.hostname) {
      return plain(403, "This sign-in answers only on its own host name.");
    }
    const path = url.pathname;
    const asset = assetPaths.get(path) ?? null;
    const known =
      asset !== null ||
      path === "/authorize" ||
      path === "/person" ||
      path === "/sign-ins" ||
      path === "/oauth/token" ||
      path === "/oauth/register" ||
      path.startsWith("/.well-known/");
    if (!known) {
      return plain(404, "There is no such page here.");
    }
    const methods =
      path === "/person"
        ? ["GET", "HEAD"]
        : path === "/authorize" || path === "/sign-ins"
          ? ["GET", "HEAD", "POST"]
          : null;
    if (methods !== null && !methods.includes(request.method)) {
      return plain(405, "This page does not take that method.", {
        allow: methods.join(", "),
      });
    }
    const pagePath =
      path === "/authorize" || path === "/person" || path === "/sign-ins";
    if (
      pagePath &&
      request.method === "POST" &&
      !sameOrigin(request, config.issuer)
    ) {
      return html(
        403,
        "Refused",
        messagePage(
          "This form was refused",
          "It did not come from this sign-in page on this site. Nothing was given to the app.",
        ),
      );
    }
    const readsForm =
      request.method === "POST" &&
      (path === "/authorize" ||
        path === "/oauth/token" ||
        path === "/sign-ins");
    const form = readsForm ? await readForm(request) : null;
    if (readsForm && form === null) {
      return plain(413, "The request is too large.");
    }
    const pageLike = pagePath || asset !== null;
    const admit = async (step: Step): Promise<Response | null> => {
      let admission: AuthAdmission | null;
      try {
        const answer = await withTimeout(
          deps.quota({
            at: deps.now(),
            who: {
              kind: "address",
              address: request.headers.get("cf-connecting-ip"),
            },
            toolCall: false,
            sandboxRows: 0,
            outcome: step,
          }),
          quotaTimeoutMs,
        );
        admission = isAuthAdmission(answer) ? answer : null;
      } catch (error) {
        console.error(error);
        admission = null;
      }
      if (admission === null) {
        return pageLike
          ? html(
              503,
              "Unavailable",
              messagePage(
                "Sign-in could not check its daily limits",
                `So it refused this request. ${nothingDone(path)} Try again in a minute.`,
              ),
              { "retry-after": "30" },
            )
          : oauthError(
              503,
              "temporarily_unavailable",
              "The server could not check its daily limits just now, so it refused this request.",
              { "retry-after": "30" },
            );
      }
      if (admission.admitted) {
        return null;
      }
      const seconds = String(
        Math.max(1, Math.ceil(admission.retryAfterSeconds)),
      );
      const [heading, text] = wordsOf(admission.limit, path);
      const status = admission.limit.startsWith("principal_") ? 429 : 503;
      return pageLike
        ? html(status, heading, messagePage(heading, text), {
            "retry-after": seconds,
          })
        : oauthError(status, "temporarily_unavailable", `${heading}. ${text}`, {
            "retry-after": seconds,
          });
    };
    const once = async (
      key: string,
      busy: () => Response,
      work: () => Promise<Response>,
    ): Promise<Response> => {
      let held: unknown;
      try {
        held = await withTimeout(deps.hold(key, deps.now()), quotaTimeoutMs);
      } catch (error) {
        console.error(error);
        held = null;
      }
      if (held !== true) {
        return held === false
          ? busy()
          : pageLike
            ? html(
                503,
                "Unavailable",
                messagePage(
                  "Sign-in could not check that this is used once",
                  `So it refused this request. ${nothingDone(path)} Try again in a minute.`,
                ),
                { "retry-after": "30" },
              )
            : oauthError(
                503,
                "temporarily_unavailable",
                "The server could not check that this code is used once, so it refused this request.",
                { "retry-after": "30" },
              );
      }
      try {
        return await work();
      } finally {
        await withTimeout(deps.release(key), quotaTimeoutMs).catch(
          (error: unknown) => {
            console.error(error);
          },
        );
      }
    };
    const consentPost = path === "/authorize" && request.method === "POST";
    const fields = form ?? new URLSearchParams();
    const decision = fields.get("decision");
    const role = fields.get("role") ?? "agent";
    if (
      consentPost &&
      ([...fields.keys()].some((name) => !consentFields.has(name)) ||
        fields.getAll("role").length > 1 ||
        fields.getAll("decision").length > 1 ||
        (decision !== "approve" && decision !== "deny") ||
        !isAgentRole(role))
    ) {
      return html(
        400,
        "Refused",
        messagePage(
          "This form was refused",
          "It held a choice this page did not offer. Nothing was given to the app. Start the sign-in again from the app.",
        ),
      );
    }
    const destination = request.headers.get("sec-fetch-dest");
    const speculative =
      request.headers.has("sec-purpose") ||
      (request.headers.get("purpose") ?? "").toLowerCase() === "prefetch";
    if (
      pagePath &&
      request.method !== "POST" &&
      (speculative || (destination !== null && destination !== "document"))
    ) {
      return plain(403, "The sign-in page opens only as a page of its own.");
    }
    const refused = await admit(stepOf(request, path, form));
    if (refused !== null) {
      return refused;
    }
    if (asset !== null) {
      if (deps.assets === null || !["GET", "HEAD"].includes(request.method)) {
        return plain(404, "There is no such page here.");
      }
      const file = await deps.assets.fetch(new URL(asset, url.origin));
      return file.ok ? file : plain(404, "There is no such page here.");
    }
    const server = serverOf(config, deps.now);
    if (path === "/person" || path === "/sign-ins") {
      return personRoutes({
        request,
        url,
        config,
        fields: form,
        oauth: server.getOAuthApi(deps.env),
        kv: deps.env.OAUTH_KV,
        nowSeconds: Math.floor(deps.now() / 1000),
        nowMs: deps.now(),
        once,
        admit,
      });
    }
    if (path !== "/authorize") {
      const key = onceKeyOf(form);
      return key === null
        ? server.fetch(request, deps.env, ctx)
        : once(
            await key,
            () =>
              oauthError(
                503,
                "temporarily_unavailable",
                "Another request with this code or token, or for this agent, is being answered at this moment. Try again in a second.",
                { "retry-after": "1" },
              ),
            () => server.fetch(request, deps.env, ctx),
          );
    }
    const oauth = server.getOAuthApi(deps.env);
    const nowSeconds = Math.floor(deps.now() / 1000);
    if (request.method !== "POST") {
      if (
        [...new Set(url.searchParams.keys())].some(
          (name) => url.searchParams.getAll(name).length > 1,
        )
      ) {
        return html(
          400,
          "Not a sign-in",
          messagePage(
            "This sign-in request cannot be used",
            "It names a parameter twice, which OAuth does not allow, so this page will not guess which one was meant. Nothing was given to the app. Start the sign-in again from the app.",
          ),
        );
      }
      try {
        const asked = await oauth.parseAuthRequest(request);
        const details = await oauth.describeConsent(asked);
        const found = await identityFrom(
          config.secret,
          identityCookieOf(request),
          nowSeconds,
        );
        const held =
          found !== null &&
          found.createdAt + identityLifetimeSeconds - nowSeconds >=
            renewBeforeSeconds
            ? found
            : null;
        const identity = held ?? newIdentity(nowSeconds);
        const principals = await principalsOf(config.secret, identity);

        const consent = await oauth.beginConsent(asked);
        if (held === null) {
          consent.headers.append(
            "set-cookie",
            setIdentityCookie(
              await cookieValue(config.secret, identity),
              principals.endsAt - nowSeconds,
            ),
          );
        }
        return html(
          200,
          "Sign an agent in",
          consentPage({
            clientName: details.clientName,
            clientDomain: details.clientDomain ?? null,
            redirectHost:
              urlOf(details.redirectUri)?.host || details.redirectHost,
            redirectIsLoopback: details.redirectIsLoopback,
            scopes: grantedScopes(details.scope),
            sandboxEndsAt: principals.endsAt,
            sameSandbox: held !== null,
            handle: consent.handle,
            shown: nowSeconds,
          }),
          consent.headers,
          formTargetOf(details.redirectUri),
        );
      } catch (error) {
        return consentError(error);
      }
    }
    const handle = fields.get("handle") ?? "";
    if (!isAgentRole(role)) {
      return plain(400, "This form was refused.");
    }
    const shown = Number(fields.get("shown") ?? "0");
    const answered = () =>
      Number.isFinite(shown) && nowSeconds - shown >= consentPageSeconds
        ? expiredPage()
        : html(
            409,
            "Cannot be used",
            messagePage(
              "This page cannot be used",
              "It was already answered, was opened in another browser, or this browser keeps no cookies. Nothing more was given to the app. Start the sign-in again from the app.",
            ),
          );
    const busy = () =>
      html(
        503,
        "Busy",
        messagePage(
          "Another request for this browser's agent is being answered",
          "Nothing was given to the app yet. Try again in a moment.",
        ),
        { "retry-after": "1" },
      );
    return once(await sha256(`consent|${handle}`), answered, async () => {
      try {
        if (decision === "deny") {
          const denied = await oauth.denyConsent(request, handle);
          return new Response(null, { status: 303, headers: denied.headers });
        }
        const identity = await identityFrom(
          config.secret,
          identityCookieOf(request),
          nowSeconds,
        );
        if (identity === null) {
          return answered();
        }
        const principals = await principalsOf(config.secret, identity);
        if (!servable(principals)) {
          return plain(500, "This sign-in could not make a usable identity.");
        }
        return await once(await agentKey(principals.agent), busy, async () => {
          const full = await admit("oauth_grant");
          if (full !== null) {
            return full;
          }
          const approved = await oauth.approveConsent(request, handle);
          const client = await oauth.lookupClient(approved.request.clientId);
          const { redirectTo } = await oauth.completeAuthorization({
            request: approved.request,
            userId: principals.agent,
            metadata: {
              role,
              app:
                typeof client?.clientName === "string"
                  ? [...client.clientName].slice(0, 1000).join("")
                  : null,
            } satisfies GrantMetadata,
            scope: grantedScopes(approved.request.scope),
            props: {
              role,
              sandbox: principals.sandbox,
              endsAt: principals.endsAt,
            } satisfies GrantProps,
          });
          approved.headers.set("location", redirectTo);
          return new Response(null, {
            status: 303,
            headers: approved.headers,
          });
        });
      } catch (error) {
        if (error instanceof AuthorizationError) {
          return answered();
        }
        throw error;
      }
    });
  };
