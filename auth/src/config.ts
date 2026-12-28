import { sandboxResourceOf, toolScopes } from "@countersign-desk/core";
import type { Principals } from "./identity.ts";

export interface AuthEnv {
  readonly OAUTH_KV: KVNamespace;
  readonly AUTH_ISSUER: string;
  readonly MCP_RESOURCE: string;
  readonly IDENTITY_SECRET?: string;
}

export interface AuthConfig {
  readonly issuer: string;
  readonly hostname: string;
  readonly resources: readonly [string, string];
  readonly site: string;
  readonly secret: string;
}

export const scopesSupported = [
  toolScopes.read,
  toolScopes.write,
  toolScopes.propose,
  toolScopes.execute,
] as const;

export const accessTokenSeconds = 8 * 60 * 60;
export const registrationSeconds = 2 * 24 * 60 * 60;
export const consentPageSeconds = 10 * 60;
export const renewBeforeSeconds = 30 * 60;
const minimumSecretLength = 32;
export const mostBodyBytes = 16 * 1024;
export const localHostnames = ["localhost", "127.0.0.1", "[::1]"];

const httpsOrLocal = (url: URL) =>
  url.protocol === "https:" ||
  (url.protocol === "http:" && localHostnames.includes(url.hostname));

export const urlOf = (text: string) => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};

export const authConfigOf = (env: AuthEnv): AuthConfig | null => {
  const issuer = urlOf(env.AUTH_ISSUER);
  const resource = urlOf(env.MCP_RESOURCE);
  const secret = env.IDENTITY_SECRET;
  return issuer === null ||
    resource === null ||
    typeof secret !== "string" ||
    secret.length < minimumSecretLength ||
    !httpsOrLocal(issuer) ||
    !httpsOrLocal(resource) ||
    issuer.href !== `${issuer.origin}/` ||
    resource.hash !== "" ||
    resource.search !== ""
    ? null
    : {
        issuer: issuer.origin,
        hostname: issuer.hostname,
        resources: [resource.href, sandboxResourceOf(resource.href)],
        site: resource.origin,
        secret,
      };
};

const userIdShape = /^agent-[A-Za-z0-9_-]{43}$/;
const sandboxShape = /^sandbox-[A-Za-z0-9_-]{43}$/;

export const servable = (principals: Principals) =>
  userIdShape.test(principals.agent) && sandboxShape.test(principals.sandbox);

export const grantedScopes = (asked: readonly string[]) => {
  const offered = scopesSupported.filter((scope) => asked.includes(scope));
  return offered.length === 0 ? [toolScopes.read] : offered;
};
