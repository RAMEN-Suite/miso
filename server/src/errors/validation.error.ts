import AppError, { type AppErrorOptions } from "./app.error.js";
import type { ElementDiagnostic } from "../models/types.js";

/**
 * Represents an error for validation failures (e.g. missing required fields in the payload).
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class ValidationError extends AppError {
  /** The findings of a write validated with the model, sent as `issues` of the error response */
  public readonly diagnostics?: ElementDiagnostic[];

  constructor(message: string, options?: AppErrorOptions & { diagnostics?: ElementDiagnostic[] }) {
    super(400, "validation-failed", message, options);
    this.diagnostics = options?.diagnostics;
  }
}
