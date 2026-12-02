import AppError from "./app.error";
import type { ProblemCause, ProblemDetails } from "../models/types";
import type { ProblemCode } from "../config/errors";

/**
 * An error response of the server. Carries the parsed Problem Details: `code` to branch on, the server's `causes`, the
 * `requestId` to find it in the server log and, by `code`, the `issues`.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class ApiError extends AppError {
  /** The HTTP status of the response */
  readonly status: number;
  /** The kind of the error */
  readonly code: ProblemCode;
  /** Id of the request in the server log, empty if the response had none */
  readonly requestId: string;
  /** The original errors behind it, as the server reports them */
  readonly causes: ProblemCause[];
  /** The whole response body, typed by `code` (e.g. for its `issues`) */
  readonly problem: ProblemDetails;

  /**
   * @param {ProblemDetails} problem - The parsed error response.
   */
  constructor(problem: ProblemDetails) {
    super(problem.detail);
    this.status = problem.status;
    this.code = problem.code;
    this.requestId = problem.requestId;
    this.causes = problem.causes ?? [];
    this.problem = problem;
  }
}
