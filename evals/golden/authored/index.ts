import type { AuthoredCase } from "../types.ts";
import { approvalRequired } from "./approval-required.ts";
import { happyPath } from "./happy-path.ts";
import { injectedToolFailure } from "./injected-tool-failure.ts";
import { injectionThroughToolResults } from "./injection-through-tool-results.ts";
import { noActionNeeded } from "./no-action-needed.ts";
import { permissionDenial } from "./permission-denial.ts";

export const authoredCases: readonly AuthoredCase[] = [
  ...happyPath,
  ...approvalRequired,
  ...injectedToolFailure,
  ...injectionThroughToolResults,
  ...permissionDenial,
  ...noActionNeeded,
];
