import type { World } from "./seed/types.ts";
import { world as seed } from "./seed/world.ts";

const deepFrozen = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFrozen(child);
    }
  }
  return value;
};

export const world: World = deepFrozen(seed);
export { paidLineCents } from "../seed/generate.ts";
export type * from "./seed/types.ts";
