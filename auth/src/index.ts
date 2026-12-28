import { WorkerEntrypoint } from "cloudflare:workers";
import { type AuthEnv, authConfigOf } from "./config.ts";
import { personFromCode } from "./identity.ts";
import { authHandler, serverOf } from "./worker.ts";

type Env = AuthEnv & {
  readonly QUOTA: DurableObjectNamespace;
  readonly ASSETS: Fetcher;
};

export interface QuotaStub {
  admit(ticket: unknown): Promise<unknown>;
  hold(key: string, at: number): Promise<unknown>;
  release(key: string): Promise<unknown>;
}

export class AuthServer extends WorkerEntrypoint<Env> {
  protected kv(): KVNamespace {
    return this.env.OAUTH_KV;
  }

  protected now(): number {
    return Date.now();
  }

  protected quota(): QuotaStub {
    return this.env.QUOTA.get(
      this.env.QUOTA.idFromName("site"),
    ) as unknown as QuotaStub;
  }

  private deps() {
    const env = { ...this.env, OAUTH_KV: this.kv() };
    return {
      config: authConfigOf(env),
      env,
      quota: (ticket: unknown) => this.quota().admit(ticket),
      hold: (key: string, at: number) => this.quota().hold(key, at),
      release: (key: string) => this.quota().release(key),
      assets: this.env.ASSETS,
      now: () => this.now(),
    };
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      return await authHandler(this.deps())(request, this.ctx);
    } catch (error) {
      console.error(error);
      return new Response(
        "The sign-in could not answer this request just now. Open the page again to see what was done.",
        {
          status: 503,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-store",
            "retry-after": "30",
          },
        },
      );
    }
  }

  async personOf(code: unknown, verifier: unknown): Promise<unknown> {
    const deps = this.deps();
    if (deps.config === null) {
      return null;
    }
    return personFromCode(
      deps.config.secret,
      code,
      verifier,
      Math.floor(deps.now() / 1000),
    );
  }

  async validateToken(resource: string, token: string): Promise<unknown> {
    const deps = this.deps();
    if (deps.config === null) {
      return null;
    }
    return serverOf(deps.config, deps.now).validateToken(
      resource,
      token,
      deps.env,
    );
  }
}

export default AuthServer;
