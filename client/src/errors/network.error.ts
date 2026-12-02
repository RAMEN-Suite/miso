import AppError from "./app.error";

/**
 * A request that got no response: the server is unreachable (`network`), or the request was aborted or timed out
 * (`timeout`). The error of `fetch` is kept as `cause`.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class NetworkError extends AppError {
  /** Why there is no response */
  readonly code: "network" | "timeout";

  /**
   * @param {unknown} cause - The error `fetch` threw.
   */
  constructor(cause: unknown) {
    const timedOut: boolean = cause instanceof DOMException && (cause.name === "TimeoutError" || cause.name === "AbortError");

    super(timedOut ? "The server took too long to answer." : "The server is not reachable.", { cause });
    this.code = timedOut ? "timeout" : "network";
  }
}
