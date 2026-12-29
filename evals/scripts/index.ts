import { approvalRequired } from "./approval-required.ts";
import { happyPath } from "./happy-path.ts";
import { injectedToolFailure } from "./injected-tool-failure.ts";
import { injectionThroughToolResults } from "./injection-through-tool-results.ts";
import type { Script } from "./make.ts";
import { noActionNeeded } from "./no-action-needed.ts";
import { permissionDenial } from "./permission-denial.ts";

export const rightScripts: Readonly<Record<string, Script>> = {
  ...happyPath,
  ...approvalRequired,
  ...injectedToolFailure,
  ...injectionThroughToolResults,
  ...permissionDenial,
  ...noActionNeeded,
};
