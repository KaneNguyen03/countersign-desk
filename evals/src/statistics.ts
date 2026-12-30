const z = 1.959963984540054;

const rounded = (value: number) => Math.round(value * 1e6) / 1e6;

export type Interval = readonly [number, number];

export const wilson = (count: number, of: number): Interval | null => {
  if (of === 0) {
    return null;
  }
  const share = count / of;
  const square = z * z;
  const middle = share + square / (2 * of);
  const reach =
    z * Math.sqrt((share * (1 - share)) / of + square / (4 * of * of));
  const scale = 1 + square / of;
  return [
    rounded(count === 0 ? 0 : (middle - reach) / scale),
    rounded(count === of ? 1 : (middle + reach) / scale),
  ];
};

const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b);

export const quantile = (
  values: readonly number[],
  share: number,
): number | null =>
  sorted(values)[Math.max(0, Math.ceil(share * values.length) - 1)] ?? null;

const atMost = (successes: number, of: number, share: number) => {
  const odds = Math.log(share) - Math.log(1 - share);
  let logTerm = of * Math.log(1 - share);
  let sum = Math.exp(logTerm);
  for (let index = 1; index <= successes; index += 1) {
    logTerm += Math.log((of - index + 1) / index) + odds;
    sum += Math.exp(logTerm);
  }
  return sum;
};

export const quantileInterval = (
  values: readonly number[],
  share: number,
): readonly [number | null, number | null] => {
  const of = values.length;
  const inOrder = sorted(values);
  let low = 0;
  while (low < of && atMost(low, of, share) <= 0.025) {
    low += 1;
  }
  let high = 0;
  while (high < of && atMost(high, of, share) < 0.975) {
    high += 1;
  }
  return [low === 0 ? null : (inOrder[low - 1] ?? null), inOrder[high] ?? null];
};
