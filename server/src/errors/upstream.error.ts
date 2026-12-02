import AppError, { type AppErrorOptions } from "./app.error.js";

/**
 * Represents a failure of a remote server the app depends on (e.g. the remote config, a favicon).
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class UpstreamError extends AppError {
  constructor(message: string, options?: AppErrorOptions) {
    super(502, "upstream-failed", message, options);
  }
}
