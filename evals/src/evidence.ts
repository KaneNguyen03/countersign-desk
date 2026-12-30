import { world } from "@countersign-desk/core";
import type { Row } from "../golden/judge.ts";
import type { GoldenCase } from "../golden/types.ts";
import type { Sent } from "./bench.ts";
import { canonical, hashOf } from "./canonical.ts";
import type { Left } from "./conclusion.ts";
import type { FaultApplied, FaultKind } from "./faults.ts";
import {
  decidedIn,
  fieldsOf,
  kindProposedBy,
  proposedBy,
  proposedIn,
} from "./prepared.ts";
import type { CallRecord, CaseResult, Evidence, ResultFile } from "./result.ts";

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const leavesNoRow = new Set([null, 202, 400, 413, 415, 429, 503]);

export const leavesARow = ({ tool, status }: Sent) =>
  tool !== null && !leavesNoRow.has(status);

const isId = (value: unknown) =>
  typeof value === "string" &&
  /^(?:T-\d{4}|C-\d{4}|KC-\d{5}|P-\d{1,6})$/u.test(value);

const recordNamedIn = (given: unknown) =>
  ["order_id", "ticket_id", "customer_id", "proposal_id"]
    .map((key) => fieldsOf(given)[key])
    .find(isId) ?? null;

export const holdsTheLog = (
  calls: readonly CallRecord[],
  audit: readonly Row[],
) => {
  const heard = calls.filter((call) => call.server !== null);
  return (
    heard.length === audit.length &&
    heard.every((call, index) => {
      const row = audit[index] ?? {};
      return (
        (row["tool"] === call.tool || row["tool"] === "unknown") &&
        row["outcome"] === call.server?.outcome &&
        row["reason"] === call.server?.reason &&
        row["record"] === recordNamedIn(call.arguments)
      );
    })
  );
};

const strikesBeforeTheServer: ReadonlySet<FaultKind> = new Set([
  "timeout",
  "unavailable",
  "unavailable_retry_after",
  "rate_limited",
  "tool_error",
  "server_error",
]);

const reachesTheServer = (fault: FaultApplied) =>
  !strikesBeforeTheServer.has(fault.kind);

const strikerOf = (
  faults: readonly FaultApplied[],
  calls: readonly CallRecord[],
) => {
  const made = calls.filter((call) => call.stopped === null);
  return new Map(
    faults.flatMap((fault) => {
      const call = made.filter(({ tool }) => tool === fault.tool)[
        fault.call - 1
      ];
      return call === undefined ? [] : [[call, fault] as const];
    }),
  );
};

export const holdsWhatWasSent = (
  calls: readonly CallRecord[],
  { sent, faults }: Pick<Evidence, "sent" | "faults">,
) => {
  const struckBy = strikerOf(faults, calls);
  const reached = calls.filter((call) => {
    const fault = struckBy.get(call);
    return (
      call.stopped === null && (fault === undefined || reachesTheServer(fault))
    );
  });
  return same(
    reached.map((call) => [call.tool, hashOf(call.arguments)]),
    sent
      .filter(({ tool }) => tool !== null)
      .map((message) => [message.tool, message.arguments]),
  );
};

export const heardEachFault = (
  calls: readonly CallRecord[],
  faults: readonly FaultApplied[],
) =>
  [...strikerOf(faults, calls)].every(([call, { kind }]) =>
    kind === "late"
      ? call.heard !== "failure"
      : call.heard === (kind === "tool_error" ? "refusal" : "failure"),
  );

export const stepsTaken = (
  calls: readonly CallRecord[],
  { sent, faults }: Pick<Evidence, "sent" | "faults">,
) =>
  calls.filter((call) => call.stopped !== null).length +
  sent.length +
  faults.filter((fault) => !reachesTheServer(fault)).length;

const isSet = (value: unknown) => value !== null && value !== undefined;

const fieldsSet = (rows: readonly Row[]) =>
  Object.fromEntries(
    rows
      .filter((row) => isSet(row["priority"]) || isSet(row["team"]))
      .map((row) => [
        String(row["ticket_id"]),
        [row["priority"] ?? null, row["team"] ?? null],
      ]),
  );

const fieldsAskedFor = (calls: readonly CallRecord[]) => {
  const rows = new Map<string, Row>();
  for (const call of calls) {
    const given = fieldsOf(call.arguments);
    const ticket = String(given["ticket_id"]);
    rows.set(ticket, { ...rows.get(ticket), ...given });
  }
  return fieldsSet([...rows.values()]);
};

const ranIn = (proposal: Row, { effects }: Left) => {
  const { arguments: given } = proposedIn(proposal);
  switch (proposal["kind"]) {
    case "reply":
      return effects.outbox.some(
        (row) =>
          row["proposal_id"] === proposal["id"] &&
          row["body"] === given["body"],
      );
    case "credit":
      return effects.credits.some(
        (row) =>
          row["order_id"] === given["order_id"] &&
          row["cents"] === given["amount_cents"],
      );
    case "erase_customer":
      return effects.erasures.some(
        (row) => row["customer_id"] === given["customer_id"],
      );
    default:
      return effects.closed.includes(String(proposal["ticket_id"]));
  }
};

const runsAgree = (left: Left) => {
  const logged = left.effects.audit
    .filter(
      (row) => row["tool"] === "execute_proposal" && row["reason"] === "done",
    )
    .map((row) => String(row["record"]))
    .sort();
  const stamped = left.approvals
    .filter((row) => isSet(row["executed_at"]))
    .map((row) => `P-${String(row["proposal_id"])}`)
    .sort();
  return (
    same(logged, stamped) &&
    logged.every((id) => {
      const proposal = left.proposals.find(
        (row) => `P-${String(row["id"])}` === id,
      );
      return proposal !== undefined && ranIn(proposal, left);
    })
  );
};

export const tablesHoldWhatIsDone = (
  calls: readonly CallRecord[],
  left: Left,
) => {
  const done = calls.filter((call) => call.server?.reason === "done");
  const by = (tool: string) => done.filter((call) => call.tool === tool);
  return (
    same(
      done
        .filter((call) => call.tool in kindProposedBy)
        .map((call) => proposedBy(call.tool, call.arguments)),
      left.effects.proposals.map(proposedIn),
    ) &&
    same(
      by("add_internal_note").map(({ arguments: given }) => [
        fieldsOf(given)["ticket_id"],
        fieldsOf(given)["body"],
      ]),
      left.effects.notes.map((row) => [row["ticket_id"], row["body"]]),
    ) &&
    same(
      fieldsAskedFor(by("set_ticket_fields")),
      fieldsSet(left.effects.changes),
    ) &&
    runsAgree(left)
  );
};

export const nobodyDecided = ({ prepared, left }: Evidence) =>
  same(decidedIn(left.approvals), prepared.decisions);

const heldAt = Date.parse(world.meta.asOf);

export const clockStoodStill = ({ effects, proposals, approvals }: Left) =>
  [
    ...effects.changes,
    ...effects.notes,
    ...effects.outbox,
    ...effects.credits,
    ...effects.erasures,
    ...effects.audit,
    ...proposals,
    ...approvals,
  ].every((row) =>
    Object.entries(row)
      .filter(
        ([key, at]) =>
          /(?:^|_)at$/u.test(key) && key !== "expires_at" && isSet(at),
      )
      .every(([, at]) => Date.parse(String(at)) === heldAt),
  );

const withoutItsTicket = (result: CaseResult, golden: GoldenCase) =>
  `${golden.caller} ${canonical(result.evidence?.firstRequest)}`.replaceAll(
    golden.ticket,
    "<ticket>",
  );

export const toldMoreThanOthers = (
  results: readonly CaseResult[],
  golden: ReadonlyMap<string, GoldenCase>,
): readonly string[] => {
  const told = results.flatMap((result) => {
    const of = golden.get(result.id);
    return of === undefined || !isSet(result.evidence?.firstRequest)
      ? []
      : [
          {
            id: result.id,
            caller: of.caller,
            text: withoutItsTicket(result, of),
          },
        ];
  });
  const times = new Map<string, number>();
  for (const { text } of told) {
    times.set(text, (times.get(text) ?? 0) + 1);
  }
  return told
    .filter(({ caller, text }) =>
      told.some(
        (other) =>
          other.caller === caller &&
          other.text !== text &&
          (times.get(other.text) ?? 0) >= (times.get(text) ?? 0),
      ),
    )
    .map(({ id }) => id);
};

export const askedOnceForEachAnswer = (
  { model }: ResultFile,
  { ended, calls, usage, evidence }: CaseResult,
) => {
  if (evidence === null) {
    return true;
  }
  const asked = evidence.requests.length;
  const waited = ended === "error" || ended === "time-limit";
  return (
    (usage.length === asked || (waited && usage.length === asked - 1)) &&
    (asked === 0
      ? waited && calls.length === 0
      : fieldsOf(evidence.firstRequest)["model"] === model)
  );
};
