import { WorkerEntrypoint } from "cloudflare:workers";
import { type AuthEnv, authConfigOf } from "./config.ts";
import { authHandler, serverOf } from "./worker.ts";

type Env = AuthEnv & {
  readonly QUOTA: DurableObjectNamespace;
  readonly ASSETS: Fetcher;
};

interface QuotaStub {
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

  private quota(): QuotaStub {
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

  override fetch(request: Request): Promise<Response> {
    return authHandler(this.deps())(request, this.ctx);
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
