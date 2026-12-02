import AppError, { type AppErrorOptions } from "./app.error.js";

/**
 * Represents an error for resources that could not be found in the database.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class NotFoundError extends AppError {
  constructor(message: string, options?: AppErrorOptions) {
    super(404, "not-found", message, options);
  }
}
