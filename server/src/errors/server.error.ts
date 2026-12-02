import AppError, { type AppErrorOptions } from "./app.error.js";
import type { ProblemCode } from "../models/types.js";

/** Problem codes of a 500 */
type InternalProblemCode = Extract<ProblemCode, "internal" | "database-query-failed" | "config-unavailable">;

/**
 * Represents an internal server error. Used as generic fallback for unexpected errors, and with a more specific code
 * for failed queries and an unreadable config.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class InternalServerError extends AppError {
  constructor(message: string, options?: AppErrorOptions & { code?: InternalProblemCode }) {
    super(500, options?.code ?? "internal", message, options);
  }
}
