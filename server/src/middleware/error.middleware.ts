import { NextFunction, Request, Response } from "express";
import logger from "../logger.js";
import type { ProblemDetails } from "../models/types.js";
import { describeErrorChain, toProblem } from "../utils/error.js";

/**
 * Generic error handler. Logs the error with its causes and stacks (and its `issues`, if it has any), and answers with
 * Problem Details (RFC 9457) that carry the causes without stacks.
 *
 * @param {unknown} error - The error object that was thrown or passed to the next function.
 * @param {Request} req - The Express request object.
 * @param {Response} res - The Express response object.
 * @param {NextFunction} _next - The next middleware function in the stack. Unused, but Express only
 * recognises a function with four parameters as an error handler.
 * @returns {void} This function does not return any value.
 */
export default function errorMiddleware(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId: string = typeof res.locals.requestId === "string" ? res.locals.requestId : "";
  const problem: ProblemDetails = toProblem(error, req.originalUrl, requestId);
  const level: "error" | "warn" = problem.status >= 500 ? "error" : "warn";

  logger.log(level, `${req.method} ${req.originalUrl} -> ${problem.status} ${problem.code}\n${describeErrorChain(error)}`, {
    requestId,
    ...("issues" in problem && problem.issues ? { issues: problem.issues } : {}),
  });

  res.status(problem.status).type("application/problem+json").json(problem);
}
