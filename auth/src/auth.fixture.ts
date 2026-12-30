import {
  keepOwnLimits,
  waitsSinceLastAsked,
} from "@countersign-desk/mcp-server/patience";
import { AuthServer as RealAuthServer, type QuotaStub } from "./index.ts";

export interface KvCounts {
  get: number;
  put: number;
  delete: number;
  list: number;
}

export interface ServedDocument {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly never?: boolean;
}

const counts: KvCounts = { get: 0, put: 0, delete: 0, list: 0 };
const documents = new Map<string, ServedDocument>();
const fetched: string[] = [];
let offsetMs = 0;
let heldAt: number | null = null;
const realNow = Date.now.bind(Date);
Date.now = () => heldAt ?? realNow();

const withoutExpiry = (options: unknown): KVNamespacePutOptions => {
  const kept = { ...(options as KVNamespacePutOptions | undefined) };
  delete kept.expiration;
  delete kept.expirationTtl;
  return kept;
};
let validations = 0;
type Failing =
  | "none"
  | "throw"
  | "nonsense"
  | "slow"
  | "hangs"
  | "release-hangs"
  | "quota-throws"
  | "hold-throws";

let failing: Failing = "none";
const releases = { started: 0, finished: 0 };

const counted = (kv: KVNamespace): KVNamespace =>
  new Proxy(kv, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== "function") {
        return value;
      }
      return (...args: unknown[]) => {
        if (
          name === "get" ||
          name === "put" ||
          name === "delete" ||
          name === "list"
        ) {
          counts[name] += 1;
        }
        if (name === "put" && heldAt !== null) {
          const [key, stored, options] = args as Parameters<KVNamespace["put"]>;
          return target.put(key, stored, withoutExpiry(options));
        }
        return (value as (...given: unknown[]) => unknown).apply(target, args);
      };
    },
  });

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  fetched.push(url);
  const served = documents.get(url);
  if (served === undefined) {
    return new Response("Nothing leaves the test.", { status: 502 });
  }
  if (served.never === true) {
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : null);
    return new Promise<Response>((_done, fail) => {
      signal?.addEventListener("abort", () => {
        fail(
          signal.reason instanceof Error ? signal.reason : new Error("aborted"),
        );
      });
    });
  }
  return new Response(served.body, {
    status: served.status,
    headers: { "content-type": "application/json", ...served.headers },
  });
};

export class AuthServer extends RealAuthServer {
  protected override kv(): KVNamespace {
    return counted(this.env.OAUTH_KV);
  }

  protected override quota(): QuotaStub {
    const real = super.quota();
    return {
      admit: async (ticket) => {
        if (failing === "quota-throws") {
          throw new Error("the quota object failed");
        }
        return real.admit(ticket);
      },
      hold: async (key, at) => {
        if (failing === "hold-throws") {
          throw new Error("the hold failed");
        }
        return real.hold(key, at);
      },
      release: async (key) => {
        if (failing === "release-hangs") {
          releases.started += 1;
          await new Promise((done) => setTimeout(done, 200_000));
          releases.finished += 1;
        }
        return real.release(key);
      },
    };
  }

  protected override now(): number {
    return Date.now() + offsetMs;
  }

  override async validateToken(
    resource: string,
    token: string,
  ): Promise<unknown> {
    validations += 1;
    if (failing === "throw") {
      throw new Error("the authorization server failed");
    }
    if (failing === "nonsense") {
      return { props: "nonsense", expiresAt: "soon" };
    }
    if (failing === "slow") {
      await new Promise((done) => setTimeout(done, 200));
    }
    if (failing === "hangs") {
      await new Promise((done) => setTimeout(done, 120_000));
    }
    return super.validateToken(resource, token);
  }

  override async personOf(code: unknown, verifier: unknown): Promise<unknown> {
    if (failing === "hangs") {
      await new Promise((done) => setTimeout(done, 120_000));
    }
    return super.personOf(code, verifier);
  }

  waitsSinceLastAsked(): number[] {
    return waitsSinceLastAsked();
  }

  releaseCount(): { started: number; finished: number } {
    return { ...releases };
  }

  validationCount(): number {
    return validations;
  }

  kvCounts(): KvCounts {
    return { ...counts };
  }

  fetchedUrls(): string[] {
    return [...fetched];
  }

  serve(url: string, document: ServedDocument | null): void {
    if (document === null) {
      documents.delete(url);
    } else {
      documents.set(url, document);
    }
  }

  travel(ms: number): void {
    offsetMs += ms;
  }

  holdClock(at: number | null): void {
    heldAt = at;
  }

  fail(mode: Failing): void {
    keepOwnLimits(mode === "hangs" || mode === "release-hangs");
    failing = mode;
  }
}

export default AuthServer;
