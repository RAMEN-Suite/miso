import AppError, { type AppErrorOptions } from "./app.error.js";
import type { ConfigFinding } from "../models/types.js";

/**
 * Represents a config that can't be used: its format, model or settings have problems. Sent with all findings, so the
 * config can be fixed in one go.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class ConfigInvalidError extends AppError {
  /** The findings of the config checks: every problem, and the warnings */
  public readonly findings: ConfigFinding[];

  constructor(message: string, findings: ConfigFinding[], options?: AppErrorOptions) {
    super(500, "config-invalid", message, options);
    this.findings = findings;
  }
}
