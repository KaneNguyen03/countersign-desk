import { configFrom, mcpHandler, worker } from "./mcp.ts";
import { Sandbox } from "./sandbox.ts";

export { Quota } from "./quota-object.ts";

const opened: string[] = [];
let workerClock: number | null = null;
let closingHangs = false;
const closings = { started: 0, finished: 0 };

export default {
  fetch(request, env) {
    const frozen = workerClock;
    return frozen === null
      ? worker.fetch(request, env)
      : mcpHandler({ ...configFrom(env), now: () => frozen })(request);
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

  tableCounts(): Record<string, number> {
    const sql = this.ctx.storage.sql;
    return Object.fromEntries(
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
        )
        .toArray()
        .map(({ name }) => [
          name,
          Number(
            sql
              .exec<{ rows: number }>(`SELECT count(*) AS rows FROM "${name}"`)
              .one().rows,
          ),
        ]),
    );
  }

  newestRow(table: "notes" | "proposals"): Record<string, unknown> | null {
    const [row] = this.ctx.storage.sql
      .exec<Record<string, SqlStorageValue>>(
        `SELECT * FROM "${table}" ORDER BY id DESC LIMIT 1`,
      )
      .toArray();
    return row ?? null;
  }

  holdWorkerClock(at: number | null): void {
    workerClock = at;
  }

  hangClosing(on: boolean): void {
    closingHangs = on;
  }

  closingCount(): { started: number; finished: number } {
    return { ...closings };
  }

  override async closeSession(hash: string): Promise<void> {
    if (closingHangs) {
      closings.started += 1;
      await new Promise((done) => setTimeout(done, 200_000));
      closings.finished += 1;
    }
    return super.closeSession(hash);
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
