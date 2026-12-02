import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";

/**
 * Gives every request an id (`res.locals.requestId`), which the request log and error responses carry to find the
 * log lines of a failed request.
 *
 * @param {Request} _req - The Express request object.
 * @param {Response} res - The Express response object.
 * @param {NextFunction} next - The next middleware function in the stack.
 * @returns {void} This function does not return any value.
 */
export default function requestIdMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.locals.requestId = randomUUID();
  next();
}
