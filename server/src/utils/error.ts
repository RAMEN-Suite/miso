import { STATUS_CODES } from "http";
import AppError from "../errors/app.error.js";
import ConfigInvalidError from "../errors/configInvalid.error.js";
import UnknownFilterFieldError from "../errors/unknownFilterField.error.js";
import ValidationError from "../errors/validation.error.js";
import type { ProblemCause, ProblemDetails } from "../models/types.js";

/** How many nested causes are followed, against cycles and endless wrapping */
const MAX_CAUSE_DEPTH: number = 10;

/**
 * The errors wrapped by the given error (its `cause` chain), outermost first. Stops at the depth limit and at errors
 * seen before.
 *
 * @param {unknown} error - The error whose causes are collected (not part of the result).
 * @returns {unknown[]} The wrapped errors.
 */
function causeChainOf(error: unknown): unknown[] {
  const chain: unknown[] = [];
  const seen = new Set<unknown>([error]);
  let current: unknown = error instanceof Error ? error.cause : undefined;

  while (current !== undefined && !seen.has(current) && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    seen.add(current);
    current = current instanceof Error ? current.cause : undefined;
  }

  return chain;
}

/**
 * The original errors behind the given error, outermost first, for the `causes` of the error response. Reads the
 * error's own `code` if it has one as a string (Neo4j statuses, Node system errors like `ENOENT`). No stacks.
 *
 * @param {unknown} error - The error whose causes are collected.
 * @returns {ProblemCause[]} The causes.
 */
export function collectCauses(error: unknown): ProblemCause[] {
  return causeChainOf(error).map(toProblemCause);
}

/**
 * Describes the given error and its causes with their stacks, for the server log.
 *
 * @param {unknown} error - The error to describe.
 * @returns {string} The error's stack, followed by one `Caused by:` block per cause.
 */
export function describeErrorChain(error: unknown): string {
  return [error, ...causeChainOf(error)]
    .map((item, index) => {
      const text: string = item instanceof Error ? (item.stack ?? `${item.name}: ${item.message}`) : String(item);

      return index === 0 ? text : `Caused by: ${text}`;
    })
    .join("\n");
}

/**
 * Builds the error response (RFC 9457 Problem Details) for the given error. An error that isn't an `AppError` is an
 * unexpected one: a 500 `internal` with its message as `detail`.
 *
 * @param {unknown} error - The error to answer with.
 * @param {string} instance - The request path.
 * @param {string} requestId - The id of the request in the server log.
 * @returns {ProblemDetails} The response body.
 */
export function toProblem(error: unknown, instance: string, requestId: string): ProblemDetails {
  const status: number = error instanceof AppError ? error.status : 500;
  const causes: ProblemCause[] = collectCauses(error);
  const base = {
    type: "about:blank",
    title: STATUS_CODES[status] ?? "Error",
    status,
    detail: error instanceof Error ? error.message : "Internal Server Error",
    instance,
    requestId,
    ...(causes.length > 0 ? { causes } : {}),
  };

  if (error instanceof ConfigInvalidError) {
    return { ...base, code: "config-invalid", issues: error.findings };
  }

  if (error instanceof ValidationError) {
    return {
      ...base,
      code: "validation-failed",
      ...(error.diagnostics ? { issues: error.diagnostics } : {}),
      ...(error instanceof UnknownFilterFieldError ? { field: error.field } : {}),
    };
  }

  if (error instanceof AppError && error.code !== "config-invalid" && error.code !== "validation-failed") {
    return { ...base, code: error.code };
  }

  return { ...base, code: "internal" };
}

/**
 * Describes one original error for the error response.
 *
 * @param {unknown} error - The original error, or any thrown value.
 * @returns {ProblemCause} Its name, own code and message.
 */
function toProblemCause(error: unknown): ProblemCause {
  if (!(error instanceof Error)) {
    return { name: typeof error, message: String(error) };
  }

  const code: unknown = "code" in error ? error.code : undefined;

  return { name: error.name, ...(typeof code === "string" ? { code } : {}), message: error.message };
}
