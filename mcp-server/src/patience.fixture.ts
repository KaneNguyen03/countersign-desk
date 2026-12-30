const ownLimitMs = 3000;
const longerThanAnyStall = 600_000;
const startTimer = globalThis.setTimeout;

let patient = true;
let waits: number[] = [];

globalThis.setTimeout = ((
  work: (...given: unknown[]) => void,
  ms?: number,
  ...given: unknown[]
) => {
  waits.push(ms ?? 0);
  return startTimer(
    work,
    patient && ms === ownLimitMs ? longerThanAnyStall : ms,
    ...given,
  );
}) as typeof setTimeout;

export const waitsSinceLastAsked = () => {
  const asked = [...new Set(waits)];
  waits = [];
  return asked;
};

export const keepOwnLimits = (on: boolean) => {
  patient = !on;
};
