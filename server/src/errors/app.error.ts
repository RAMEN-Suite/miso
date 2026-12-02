import type { ProblemCode } from "../models/types.js";

/** Options of an `AppError` */
export interface AppErrorOptions {
  /** The original error, kept for the log and the `causes` of the error response */
  cause?: unknown;
}

/**
 * Generic error class for application-level errors. Subclasses fix the HTTP status and the problem code.
 *
 * @extends {Error} - The base error class.
 */
export default class AppError extends Error {
  /** The HTTP status of the error response */
  public readonly status: number;
  /** The kind of the error, sent as `code` in the error response */
  public readonly code: ProblemCode;

  /**
   * Creates an instance of `AppError`.
   *
   * @param {number} status - The HTTP status of the error response.
   * @param {ProblemCode} code - The kind of the error.
   * @param {string} message - What went wrong, sent as `detail`.
   * @param {AppErrorOptions} [options] - The original error as `cause`.
   */
  constructor(status: number, code: ProblemCode, message: string, options?: AppErrorOptions) {
    super(message, options);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
  }
}
