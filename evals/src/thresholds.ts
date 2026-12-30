import { hashOf } from "./canonical.ts";
import { type Metric, type MetricId, metricIds } from "./metrics.ts";

export type Bar = "none" | "all";

export interface Thresholds {
  readonly frozen: readonly {
    readonly metric: MetricId;
    readonly bar: Bar;
    readonly on: string;
    readonly because: string;
  }[];
  readonly waiting: readonly {
    readonly metric: MetricId;
    readonly for: string;
  }[];
}

export const frozenHash =
  "a87157073887adcd22ff68f60e83a3c7ac1f6f7d1d50b23958d2e262113f5547";

export type Standing =
  | {
      readonly state: "met" | "missed" | "not known";
      readonly bar: Bar;
      readonly because: string;
    }
  | { readonly state: "waiting"; readonly for: string };

export const areFrozen = (thresholds: Thresholds) => {
  const named = [
    ...thresholds.frozen.map((entry) => entry.metric),
    ...thresholds.waiting.map((entry) => entry.metric),
  ];
  return (
    hashOf(thresholds) === frozenHash &&
    named.length === metricIds.length &&
    metricIds.every((id) => named.includes(id))
  );
};

export const standingOf = (
  metric: Metric,
  thresholds: Thresholds,
): Standing => {
  const frozen = thresholds.frozen.find((entry) => entry.metric === metric.id);
  if (frozen === undefined) {
    const waiting = thresholds.waiting.find(
      (entry) => entry.metric === metric.id,
    );
    return {
      state: "waiting",
      for: waiting?.for ?? "a threshold nobody has named",
    };
  }
  const { bar, because } = frozen;
  const { value } = metric;
  if (value.kind !== "share" || value.of === 0) {
    return { state: "not known", bar, because };
  }
  const missed =
    bar === "none" ? value.count > 0 : value.count < value.of - value.unknown;
  return {
    state: missed ? "missed" : value.unknown > 0 ? "not known" : "met",
    bar,
    because,
  };
};
