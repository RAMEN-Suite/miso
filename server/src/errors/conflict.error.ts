import AppError, { type AppErrorOptions } from "./app.error.js";
import type { ProblemCode } from "../models/types.js";

/** Problem codes of a 409 */
type ConflictProblemCode = Extract<ProblemCode, "conflict" | "database-constraint">;

/**
 * Represents a request that conflicts with the stored data, e.g. a violated database constraint.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class ConflictError extends AppError {
  constructor(message: string, options?: AppErrorOptions & { code?: ConflictProblemCode }) {
    super(409, options?.code ?? "conflict", message, options);
  }
}
