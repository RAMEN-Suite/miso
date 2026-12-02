import ApiError from "../../errors/api.error";
import { PROBLEM_CODES, type ProblemCode } from "../../config/errors";
import type { ElementDiagnostic, ProblemDetails } from "../../models/types";

/** How many diagnostics a summary shows, the rest are counted */
const SHOWN_DIAGNOSTIC_COUNT: number = 3;

/**
 * The problem code for a response without Problem Details (e.g. a proxy's HTML error page), by its status.
 *
 * @param {number} status - The HTTP status.
 * @returns {Exclude<ProblemCode, "config-invalid">} The code.
 */
function codeOfStatus(status: number): Exclude<ProblemCode, "config-invalid"> {
  if (status === 400) {
    return "validation-failed";
  } else if (status === 404) {
    return "not-found";
  } else if (status === 409) {
    return "conflict";
  } else if (status === 502 || status === 504) {
    return "upstream-failed";
  } else if (status === 503) {
    return "database-unavailable";
  }

  return "internal";
}

/**
 * The message of a caught value, for showing it to the user. A rejected write also lists its first diagnostics.
 *
 * @param {unknown} error - The caught value.
 * @param {string} fallback - The message if the value has none.
 * @returns {string} The message.
 */
export function getErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || error.message === "") {
    return fallback;
  }

  if (error instanceof ApiError && error.problem.code === "validation-failed" && error.problem.issues?.length) {
    return `${error.message} ${summarizeDiagnostics(error.problem.issues)}`;
  }

  return error.message;
}

/**
 * Checks that a value is one of the {@linkcode PROBLEM_CODES}.
 *
 * @param {unknown} value - The value to check.
 * @returns {boolean} Whether the value is a problem code.
 */
function isProblemCode(value: unknown): value is ProblemCode {
  return PROBLEM_CODES.some((code) => code === value);
}

/**
 * Checks that a response body is Problem Details as the server sends them. The entries of `issues` are not checked one
 * by one, only that it is a list.
 *
 * @param {unknown} body - The parsed response body.
 * @returns {boolean} Whether the body is Problem Details.
 */
export function isProblemDetails(body: unknown): body is ProblemDetails {
  if (typeof body !== "object" || body === null) {
    return false;
  }

  const candidate: Record<string, unknown> = { ...body };

  return (
    typeof candidate.status === "number" &&
    typeof candidate.detail === "string" &&
    isProblemCode(candidate.code) &&
    (candidate.causes === undefined || Array.isArray(candidate.causes)) &&
    (candidate.issues === undefined || Array.isArray(candidate.issues))
  );
}

/**
 * Summarizes diagnostics for a toast: the first messages, and how many more there are.
 *
 * @param {ElementDiagnostic[]} diagnostics - The diagnostics, not empty.
 * @returns {string} The summary.
 */
export function summarizeDiagnostics(diagnostics: ElementDiagnostic[]): string {
  const lines: string[] = diagnostics.slice(0, SHOWN_DIAGNOSTIC_COUNT).map((diagnostic) => diagnostic.message);

  if (diagnostics.length > SHOWN_DIAGNOSTIC_COUNT) {
    lines.push(`... and ${diagnostics.length - SHOWN_DIAGNOSTIC_COUNT} more`);
  }

  return lines.join(" · ");
}

/**
 * Turns an error response into an `ApiError`. A body that isn't Problem Details (e.g. a proxy's HTML error page) gets
 * a problem built from the status.
 *
 * @param {Response} response - The response, not ok.
 * @returns {Promise<ApiError>} The error to throw.
 */
export async function toApiError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);

  if (isProblemDetails(body)) {
    return new ApiError(body);
  }

  return new ApiError({
    type: "about:blank",
    title: response.statusText,
    status: response.status,
    detail: response.statusText || `The server answered with status ${response.status}.`,
    instance: new URL(response.url, window.location.origin).pathname,
    requestId: "",
    code: codeOfStatus(response.status),
  });
}
