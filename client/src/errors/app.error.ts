/**
 * Generic error class for application-level errors.
 *
 * @extends {Error} - The base error class.
 */
export default class AppError extends Error {
  /**
   * @param {string} message - What went wrong.
   * @param {ErrorOptions} [options] - The original error as `cause`.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = this.constructor.name;
  }
}
