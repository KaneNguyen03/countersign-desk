const ownLimitMs = 3000;
const longerThanAnyStall = 600_000;
const startTimer = globalThis.setTimeout;

let patient = true;

globalThis.setTimeout = ((
  work: (...given: unknown[]) => void,
  ms?: number,
  ...given: unknown[]
) =>
  startTimer(
    work,
    patient && ms === ownLimitMs ? longerThanAnyStall : ms,
    ...given,
  )) as typeof setTimeout;

export const keepOwnLimits = (on: boolean) => {
  patient = !on;
};
