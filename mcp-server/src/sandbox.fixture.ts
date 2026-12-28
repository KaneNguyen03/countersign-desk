import { configFrom, mcpHandler } from "./mcp.ts";
import { Sandbox } from "./sandbox.ts";

export { Quota } from "./quota-object.ts";

const opened: string[] = [];
let workerClock: number | null = null;

export default {
  fetch(request, env) {
    const frozen = workerClock;
    return mcpHandler({
      ...configFrom(env),
      ...(frozen === null ? {} : { now: () => frozen }),
    })(request);
  },
} satisfies ExportedHandler<Env>;

export class ClockedSandbox extends Sandbox {
  private offsetMs = 0;
  private jumpAfterNextReadingMs = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    opened.push(ctx.id.name ?? ctx.id.toString());
  }

  openedNames(): string[] {
    return [...opened];
  }

  holdWorkerClock(at: number | null): void {
    workerClock = at;
  }

  protected override now(): number {
    const at = Date.now() + this.offsetMs;
    this.offsetMs += this.jumpAfterNextReadingMs;
    this.jumpAfterNextReadingMs = 0;
    return at;
  }

  travel(ms: number): void {
    this.offsetMs += ms;
  }

  travelAfterNextReading(ms: number): void {
    this.jumpAfterNextReadingMs = ms;
  }
}
