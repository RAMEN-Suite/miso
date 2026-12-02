/** The kinds of error responses, stable to branch on. Mirrors `PROBLEM_CODES` in `server/src/constants.ts`. */
export const PROBLEM_CODES = [
  "validation-failed",
  "not-found",
  "conflict",
  "database-constraint",
  "database-unavailable",
  "database-query-failed",
  "config-invalid",
  "config-unavailable",
  "upstream-failed",
  "internal",
] as const;

/** The kind of an error response, see {@linkcode PROBLEM_CODES} */
export type ProblemCode = (typeof PROBLEM_CODES)[number];
