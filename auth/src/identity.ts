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
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${identityCookie}=`))
    .map((part) => part.slice(identityCookie.length + 1));
  return found.length === 1 ? (found[0] ?? null) : null;
};

export const setIdentityCookie = (value: string, maxAgeSeconds: number) =>
  `${identityCookie}=${value}; Max-Age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}; Path=/; Secure; HttpOnly; SameSite=Lax`;
