import AppError, { type AppErrorOptions } from "./app.error.js";

/**
 * Represents an error for an unreachable database (also after the driver's retries of transient errors).
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class DatabaseConnectionError extends AppError {
  constructor(message: string, options?: AppErrorOptions) {
    super(503, "database-unavailable", message, options);
  }
}
