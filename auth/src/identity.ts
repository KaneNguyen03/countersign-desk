export const identityCookie = "__Host-countersign-identity";

export const identityLifetimeSeconds = 24 * 60 * 60;

const cookieShape = /^([A-Za-z0-9_-]{22})\.([1-9]\d{9})\.([A-Za-z0-9_-]{43})$/;

const encoder = new TextEncoder();

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const fromBase64url = (text: string) =>
  Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (character) => character.charCodeAt(0),
  );

export interface Identity {
  readonly id: string;
  readonly createdAt: number;
}

export interface Principals {
  readonly sandbox: string;
  readonly agent: string;
  readonly person: string;
  readonly endsAt: number;
}

const keyOf = (secret: string) =>
  crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

const signed = async (secret: string, text: string) =>
  new Uint8Array(
    await crypto.subtle.sign("HMAC", await keyOf(secret), encoder.encode(text)),
  );

const sealOf = (identity: Identity) =>
  `identity|${identity.id}|${String(identity.createdAt)}`;

export const newIdentity = (nowSeconds: number): Identity => ({
  id: base64url(crypto.getRandomValues(new Uint8Array(16))),
  createdAt: Math.floor(nowSeconds),
});

export const cookieValue = async (secret: string, identity: Identity) =>
  `${identity.id}.${String(identity.createdAt)}.${base64url(await signed(secret, sealOf(identity)))}`;

export const identityFrom = async (
  secret: string,
  value: string | null,
  nowSeconds: number,
): Promise<Identity | null> => {
  const match = value === null ? null : cookieShape.exec(value);
  if (match === null) {
    return null;
  }
  const [, id = "", created = "", mac = ""] = match;
  const identity = { id, createdAt: Number(created) };
  const genuine = await crypto.subtle.verify(
    "HMAC",
    await keyOf(secret),
    fromBase64url(mac),
    encoder.encode(sealOf(identity)),
  );
  return genuine &&
    identity.createdAt <= nowSeconds + 60 &&
    nowSeconds < identity.createdAt + identityLifetimeSeconds
    ? identity
    : null;
};

export const principalsOf = async (
  secret: string,
  identity: Identity,
): Promise<Principals> => {
  const derived = async (label: string) =>
    base64url(await signed(secret, `${label}|${identity.id}`));
  return {
    sandbox: `sandbox-${await derived("sandbox")}`,
    agent: `agent-${await derived("agent")}`,
    person: `person-${await derived("person")}`,
    endsAt: identity.createdAt + identityLifetimeSeconds,
  };
};

export const identityCookieOf = (request: Request) => {
  const found = (request.headers.get("cookie") ?? "")
    .split(/; */)
    .filter((part) => part.startsWith(`${identityCookie}=`))
    .map((part) => part.slice(identityCookie.length + 1));
  return found.length === 1 ? (found[0] ?? null) : null;
};

export const setIdentityCookie = (value: string, maxAgeSeconds: number) =>
  `${identityCookie}=${value}; Max-Age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}; Path=/; Secure; HttpOnly; SameSite=Lax`;

export const personCodeSeconds = 10 * 60;

export interface PersonCode {
  readonly person: string;
  readonly sandbox: string;
  readonly endsAt: number;
  readonly nonce: string;
  readonly madeAt: number;
  readonly expiresAt: number;
  readonly thisBrowser: boolean;
}

const challengeShape = /^[A-Za-z0-9_-]{43}$/;
const verifierShape = /^[A-Za-z0-9._~-]{43,128}$/;
const personShape = /^person-[A-Za-z0-9_-]{43}$/;
const sandboxShape = /^sandbox-[A-Za-z0-9_-]{43}$/;
const nonceShape = /^[A-Za-z0-9_-]{22}$/;
const codeShape = /^([A-Za-z0-9_-]{1,800})\.([A-Za-z0-9_-]{43})$/;

export const isChallenge = (value: unknown): value is string =>
  typeof value === "string" && challengeShape.test(value);

const codeSeal = (payload: string) => `person-code|${payload}`;

export const challengeOf = async (verifier: string) =>
  base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(verifier)),
    ),
  );

export const personCodeOf = async (
  secret: string,
  principals: Principals,
  challenge: string,
  nowMs: number,
) => {
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        p: principals.person,
        s: principals.sandbox,
        e: principals.endsAt,
        c: challenge,
        n: base64url(crypto.getRandomValues(new Uint8Array(16))),
        m: Math.floor(nowMs),
        x: Math.floor(nowMs / 1000) + personCodeSeconds,
      }),
    ),
  );
  return `${payload}.${base64url(await signed(secret, codeSeal(payload)))}`;
};

const fieldsOf = (
  payload: string,
): Readonly<Record<string, unknown>> | null => {
  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(fromBase64url(payload)),
    );
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Readonly<Record<string, unknown>>)
      : null;
  } catch {
    return null;
  }
};

export const personFromCode = async (
  secret: string,
  code: unknown,
  verifier: unknown,
  nowSeconds: number,
): Promise<PersonCode | null> => {
  const match =
    typeof code === "string" && code.length <= 1000
      ? codeShape.exec(code)
      : null;
  if (match === null) {
    return null;
  }
  const [, payload = "", mac = ""] = match;
  const genuine = await crypto.subtle.verify(
    "HMAC",
    await keyOf(secret),
    fromBase64url(mac),
    encoder.encode(codeSeal(payload)),
  );
  const fields = genuine ? fieldsOf(payload) : null;
  if (fields === null) {
    return null;
  }
  const { p, s, e, c, n, m, x } = fields;
  return typeof p === "string" &&
    personShape.test(p) &&
    typeof s === "string" &&
    sandboxShape.test(s) &&
    typeof e === "number" &&
    Number.isSafeInteger(e) &&
    nowSeconds < e &&
    typeof n === "string" &&
    nonceShape.test(n) &&
    typeof m === "number" &&
    Number.isSafeInteger(m) &&
    typeof x === "number" &&
    Number.isSafeInteger(x) &&
    nowSeconds < x &&
    x <= nowSeconds + personCodeSeconds + 60 &&
    typeof c === "string"
    ? {
        person: p,
        sandbox: s,
        endsAt: e,
        nonce: n,
        madeAt: m,
        expiresAt: x,
        thisBrowser:
          typeof verifier === "string" &&
          verifierShape.test(verifier) &&
          c === (await challengeOf(verifier)),
      }
    : null;
};
