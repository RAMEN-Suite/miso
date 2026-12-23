import type { Request, Response } from "express";
import { afterEach, describe, expect, test, vi } from "vitest";
import NotFoundError from "../../../src/errors/notFound.error.js";
import logger from "../../../src/logger.js";
import errorMiddleware from "../../../src/middleware/error.middleware.js";

/**
 * A response that records what the middleware sends.
 *
 * @param {Record<string, unknown>} locals - The response locals.
 * @returns {{ res: Response; sent: { status?: number; type?: string; body?: unknown } }} The response and what was sent.
 */
function recordingResponse(locals: Record<string, unknown> = {}): {
  res: Response;
  sent: { status?: number; type?: string; body?: unknown };
} {
  const sent: { status?: number; type?: string; body?: unknown } = {};
  const res = {
    locals,
    status(code: number) {
      sent.status = code;

      return this;
    },
    type(contentType: string) {
      sent.type = contentType;

      return this;
    },
    json(body: unknown) {
      sent.body = body;

      return this;
    },
  };

  return { res: res as unknown as Response, sent };
}

/** The request every test fails on */
const req = { method: "GET", originalUrl: "/api/contents/u1" } as unknown as Request;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("errorMiddleware", () => {
  test("answers with Problem Details as application/problem+json, with the request id", () => {
    const { res, sent } = recordingResponse({ requestId: "req-1" });

    errorMiddleware(new NotFoundError("No node u1."), req, res, vi.fn());

    expect(sent.status).toBe(404);
    expect(sent.type).toBe("application/problem+json");
    expect(sent.body).toMatchObject({ code: "not-found", instance: "/api/contents/u1", requestId: "req-1" });
  });

  test("logs client errors as warnings and server errors as errors", () => {
    const log = vi.spyOn(logger, "log");

    errorMiddleware(new NotFoundError("No node u1."), req, recordingResponse().res, vi.fn());
    errorMiddleware(new Error("Unexpected."), req, recordingResponse().res, vi.fn());

    expect(log.mock.calls.map(([level]) => level)).toEqual(["warn", "error"]);
  });

  test("sends an empty request id if the request has none", () => {
    const { res, sent } = recordingResponse();

    errorMiddleware(new Error("Unexpected."), req, res, vi.fn());

    expect(sent.body).toMatchObject({ status: 500, code: "internal", requestId: "" });
  });
});
