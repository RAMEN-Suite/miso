import { RAMEN_INSTANCE_ERROR, VALIDATION_ERROR } from "@ramen-suite/core";
import ApiError from "../../errors/api.error";
import { PROBLEM_CODES, type ProblemCode } from "../../config/errors";
import type { ElementDiagnostic, ProblemDetails } from "../../models/types";

/** Core's codes of a property value that doesn't fit its data type */
const WRONG_VALUE_CODES: readonly string[] = [
  VALIDATION_ERROR.INSTANCE_PROPERTY_ARRAY_REQUIRED,
  VALIDATION_ERROR.INSTANCE_PROPERTY_LITERAL_INVALID,
  VALIDATION_ERROR.INSTANCE_PROPERTY_SCALAR_REQUIRED,
  VALIDATION_ERROR.INSTANCE_PROPERTY_TYPE_INVALID,
];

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
 * A diagnostic in plain words for the user, for the common findings of RAMEN core. Others keep core's message.
 *
 * @param {ElementDiagnostic} diagnostic - The diagnostic.
 * @returns {string} The message.
 */
function describeDiagnostic(diagnostic: ElementDiagnostic): string {
  const property: string = diagnostic.attribute ? `"${diagnostic.attribute}"` : "A property";

  // Core's codes are enums, compared as strings
  const code: string = diagnostic.code;

  if (code === (RAMEN_INSTANCE_ERROR.ANNOTATION_RELATION_CARDINALITY as string)) {
    return "An annotation has too few or too many references.";
  } else if (code === (VALIDATION_ERROR.INSTANCE_PROPERTY_REQUIRED as string)) {
    return `${property} is required.`;
  } else if (WRONG_VALUE_CODES.includes(code)) {
    return `${property} has a value of the wrong type.`;
  } else if (code === (VALIDATION_ERROR.INSTANCE_CARDINALITY_INVALID as string) && diagnostic.attribute) {
    return `${property} has too few or too many values.`;
  }

  return diagnostic.message;
}

/**
 * The message of a caught value, for showing it to the user. A write rejected by the validation also lists its first
 * diagnostics.
 *
 * @param {unknown} error - The caught value.
 * @param {string} fallback - The message if the value has none.
 * @param {string} [rejectedMessage] - The message for a write rejected by the validation, instead of the server's
 *   generic one, e.g. why a delete was refused.
 * @returns {string} The message.
 */
export function getErrorMessage(error: unknown, fallback: string, rejectedMessage?: string): string {
  if (!(error instanceof Error) || error.message === "") {
    return fallback;
  }

  if (error instanceof ApiError && error.problem.code === "validation-failed" && error.problem.issues?.length) {
    return `${rejectedMessage ?? error.message} ${summarizeDiagnostics(error.problem.issues)}`;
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
 * Summarizes diagnostics for a toast: the first messages in plain words (see {@linkcode describeDiagnostic}), each
 * once, and how many more there are.
 *
 * @param {ElementDiagnostic[]} diagnostics - The diagnostics, not empty.
 * @returns {string} The summary.
 */
export function summarizeDiagnostics(diagnostics: ElementDiagnostic[]): string {
  const messages: string[] = [...new Set(diagnostics.map(describeDiagnostic))];
  const lines: string[] = messages.slice(0, SHOWN_DIAGNOSTIC_COUNT);

  if (messages.length > SHOWN_DIAGNOSTIC_COUNT) {
    lines.push(`... and ${messages.length - SHOWN_DIAGNOSTIC_COUNT} more`);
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
