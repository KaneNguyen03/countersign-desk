import {
  type AccessRole,
  type ToolName,
  isAccessRole,
  isToolName,
  mayCall,
  scopeFor,
  toolKinds,
  toolScopes,
} from "@countersign-desk/core";

export type SignedInRole = Exclude<AccessRole, "anonymous">;

export type Caller =
  | { readonly kind: "anonymous"; readonly role: "anonymous" }
  | {
      readonly kind: "signed-in";
      readonly role: SignedInRole;
      readonly subject: string;
      readonly scopes: readonly string[];
      readonly sandbox: string;
      readonly expiresAt: number;
    };

export interface VerifiedToken {
  readonly subject: unknown;
  readonly role: unknown;
  readonly scopes: unknown;
  readonly sandbox: unknown;
  readonly audience: unknown;
  readonly expiresAt: unknown;
}

export type TokenVerifier = (
  resource: string,
  token: string,
) => Promise<VerifiedToken | null>;

export interface Refusal {
  readonly status: 400 | 401 | 403;
  readonly error:
    "invalid_request" | "invalid_token" | "insufficient_scope" | null;
  readonly scope: string | null;
  readonly description: string;
}

export const anonymous: Caller = Object.freeze({
  kind: "anonymous",
  role: "anonymous",
});

export const maxTokenLength = 4096;

const tokenCharacters = /^[A-Za-z0-9\-._~+/:]+=*$/;
const sandboxName = /^[A-Za-z0-9_-]{1,64}$/;

const refused = (
  status: Refusal["status"],
  error: Refusal["error"],
  description: string,
): Refusal => ({ status, error, scope: null, description });

export const notValidHere: Refusal = {
  ...refused(
    401,
    "invalid_token",
    "The access token is not valid for this server. Get a new one.",
  ),
  scope: toolScopes.read,
};

const isScopeList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  (value as unknown[]).every((scope) => typeof scope === "string");

const signedIn = (
  claims: VerifiedToken,
  resource: string,
  nowMs: number,
): Caller | Refusal => {
  const { subject, role, scopes, sandbox, audience, expiresAt } = claims;
  return audience === resource &&
    typeof expiresAt === "number" &&
    Number.isFinite(expiresAt) &&
    expiresAt * 1000 > nowMs &&
    isAccessRole(role) &&
    role !== "anonymous" &&
    typeof subject === "string" &&
    subject.length > 0 &&
    subject.length <= 200 &&
    typeof sandbox === "string" &&
    sandboxName.test(sandbox) &&
    isScopeList(scopes)
    ? Object.freeze({
        kind: "signed-in",
        role,
        subject,
        scopes: Object.freeze([...scopes]),
        sandbox,
        expiresAt,
      })
    : notValidHere;
};

export const callerOf = async (
  request: Request,
  verify: TokenVerifier | null,
  resource: string | null,
  nowMs: number,
): Promise<Caller | Refusal> => {
  if (new URL(request.url).searchParams.has("access_token")) {
    return refused(
      400,
      "invalid_request",
      "Send the access token only in the Authorization header, never in the address.",
    );
  }
  const header = request.headers.get("authorization");
  if (header === null) {
    return anonymous;
  }
  if (header.includes(",")) {
    return refused(
      400,
      "invalid_request",
      "Send one Authorization header with one bearer token.",
    );
  }
  const scheme = header.split(" ", 1)[0] ?? "";
  if (scheme.toLowerCase() !== "bearer") {
    return refused(401, null, "This server accepts only Bearer tokens.");
  }
  const token = header.slice(scheme.length).replace(/^ +/, "");
  if (
    token.length > maxTokenLength ||
    !tokenCharacters.test(token) ||
    verify === null ||
    resource === null
  ) {
    return notValidHere;
  }
  const claims = await verify(resource, token);
  return claims === null ? notValidHere : signedIn(claims, resource, nowMs);
};

export const isRefusal = (value: Caller | Refusal): value is Refusal =>
  "status" in value;

export const isBuilt = (tool: ToolName) =>
  toolKinds[tool] === "read" || toolKinds[tool] === "write";

const notBuilt = (tool: ToolName) =>
  isBuilt(tool) ? "" : " It is not available yet.";

export const mayUse = (caller: Caller, tool: ToolName) =>
  mayCall(caller.role, tool) &&
  (caller.kind === "anonymous" || caller.scopes.includes(scopeFor(tool)));

export const permissionFor = (
  caller: Caller,
  tool: unknown,
): Refusal | null => {
  if (!isToolName(tool) || mayUse(caller, tool)) {
    return null;
  }
  const scope = scopeFor(tool);
  if (caller.kind === "anonymous") {
    return {
      status: 401,
      error: null,
      scope: `${toolScopes.read} ${scope}`,
      description: `${tool} needs a signed-in caller with the scope ${scope}.${notBuilt(tool)}`,
    };
  }
  return {
    status: 403,
    error: "insufficient_scope",
    scope,
    description: mayCall(caller.role, tool)
      ? `${tool} needs the scope ${scope}.${notBuilt(tool)}`
      : `The role ${caller.role} may not call ${tool}.${notBuilt(tool)}`,
  };
};

export const notBuiltYet = (tool: ToolName) => `${tool} is not available yet.`;
