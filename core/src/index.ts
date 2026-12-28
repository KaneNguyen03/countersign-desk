import { deepFrozen } from "./frozen.ts";
import type { World } from "./seed/types.ts";
import { world as seed } from "./seed/world.ts";

export const world: World = deepFrozen(seed);
export { deepFrozen } from "./frozen.ts";
export { paidLineCents } from "../seed/generate.ts";
export type * from "./seed/types.ts";
export * from "./permissions.ts";
export * from "./credit.ts";
export * from "./html.ts";
export * from "./resources.ts";
