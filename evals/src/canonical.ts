import { createHash } from "node:crypto";

export const canonical = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonical(entry ?? null)).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};

export const hashOf = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex");
