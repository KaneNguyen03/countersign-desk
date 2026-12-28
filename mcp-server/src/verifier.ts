import type { TokenVerifier, VerifiedToken } from "./caller.ts";
import { withTimeout } from "./timeout.ts";

export interface AuthBinding {
  validateToken(resource: string, token: string): Promise<unknown>;
  personOf(code: string, verifier: string): Promise<unknown>;
}

export const longestTokenSeconds = 25 * 60 * 60;

export const verifierTimeoutMs = 3000;

const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === "object" && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : null;

export const bindingVerifier =
  (
    auth: Pick<AuthBinding, "validateToken">,
    now: () => number = Date.now,
    timeoutMs = verifierTimeoutMs,
  ): TokenVerifier =>
  async (resource, token): Promise<VerifiedToken | null> => {
    const found: unknown = await withTimeout(
      auth.validateToken(resource, token),
      timeoutMs,
      "the authorization server",
    );
    if (found === null) {
      return null;
    }
    const fields = record(found);
    const props = record(fields?.["props"]);
    const expiresAt = fields?.["expiresAt"];
    if (
      fields === null ||
      props === null ||
      typeof expiresAt !== "number" ||
      !Number.isFinite(expiresAt) ||
      expiresAt > now() / 1000 + longestTokenSeconds
    ) {
      throw new Error(
        "the authorization server answered something that is not a token's record",
      );
    }
    return {
      subject: fields["userId"],
      role: props["role"],
      scopes: fields["scope"],
      sandbox: props["sandbox"],
      audience: fields["audience"],
      expiresAt,
    };
  };

export const eitherVerifier =
  (first: TokenVerifier | null, second: TokenVerifier | null) =>
  async (resource: string, token: string): Promise<VerifiedToken | null> =>
    (first === null ? null : await first(resource, token)) ??
    (second === null ? null : await second(resource, token));
