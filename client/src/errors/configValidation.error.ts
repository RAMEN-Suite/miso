import AppError from "./app.error";
import type { ConfigFinding } from "../schemas/misoConfig.schema";

/**
 * Represents a config that can't be used: its format, model or settings have problems. Carries all findings (problems
 * and warnings), from the client's checks or from the server's `config-invalid` response.
 *
 * @extends {AppError} - The generic `AppError` class.
 */
export default class ConfigValidationError extends AppError {
  /** The findings, each with its path in the config */
  readonly findings: ConfigFinding[];

  /**
   * @param {ConfigFinding[]} findings - The findings of the config checks.
   * @param {ErrorOptions} [options] - The original error as `cause`, e.g. the server's error response.
   */
  constructor(findings: ConfigFinding[], options?: ErrorOptions) {
    const problemCount: number = findings.filter((finding) => finding.severity === "problem").length;

    super(`The config has ${problemCount} problem(s).`, options);
    this.findings = findings;
  }
}
