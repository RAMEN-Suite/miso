import { describe, expect, test } from "vitest";
import ConfigInvalidError from "../../../src/errors/configInvalid.error.js";
import ConflictError from "../../../src/errors/conflict.error.js";
import NotFoundError from "../../../src/errors/notFound.error.js";
import InternalServerError from "../../../src/errors/server.error.js";
import UnknownFilterFieldError from "../../../src/errors/unknownFilterField.error.js";
import UpstreamError from "../../../src/errors/upstream.error.js";
import ValidationError from "../../../src/errors/validation.error.js";
import { collectCauses, describeErrorChain, toProblem } from "../../../src/utils/error.js";

/**
 * An error with a string `code`, like Node's system errors and Neo4j's.
 *
 * @param {string} message - The message.
 * @param {string} code - The code.
 * @returns {Error} The error.
 */
function codedError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("toProblem", () => {
  test("builds Problem Details with the request's path and id", () => {
    expect(toProblem(new NotFoundError("No node u1."), "/api/contents/u1", "req-1")).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
      detail: "No node u1.",
      instance: "/api/contents/u1",
      requestId: "req-1",
      code: "not-found",
    });
  });

  test.for<[Error, number, string]>([
    [new ConflictError("Changed meanwhile."), 409, "conflict"],
    [new ConflictError("Duplicate.", { code: "database-constraint" }), 409, "database-constraint"],
    [new InternalServerError("Query failed.", { code: "database-query-failed" }), 500, "database-query-failed"],
    [new UpstreamError("Tool down."), 502, "upstream-failed"],
    [new Error("Unexpected."), 500, "internal"],
  ])("answers %s with %i %s", ([error, status, code]) => {
    expect(toProblem(error, "/", "")).toMatchObject({ status, code, detail: error.message });
  });

  test("a thrown value that isn't an error is an internal error", () => {
    expect(toProblem("boom", "/", "")).toMatchObject({ status: 500, code: "internal", detail: "Internal Server Error" });
  });

  test("passes the diagnostics of a validation as issues, and the field of an unknown filter field", () => {
    const diagnostics = [{ severity: "error" as const, code: "MISO_X", message: "Bad value.", uuid: "u1" }];

    expect(toProblem(new ValidationError("Invalid.", { diagnostics }), "/", "")).toMatchObject({
      status: 400,
      code: "validation-failed",
      issues: diagnostics,
    });
    expect(toProblem(new UnknownFilterFieldError("status"), "/", "")).toMatchObject({
      code: "validation-failed",
      field: "status",
    });
  });

  test("passes the findings of an invalid config as issues", () => {
    const findings = [{ severity: "problem" as const, path: "model", message: "missing" }];

    expect(toProblem(new ConfigInvalidError("No Miso config.", findings), "/", "")).toMatchObject({
      status: 500,
      code: "config-invalid",
      issues: findings,
    });
  });

  test("lists the causes with their own codes, without stacks", () => {
    const error = new ConflictError("Duplicate.", {
      code: "database-constraint",
      cause: codedError("Node already exists", "Neo.ClientError.Schema.ConstraintValidationFailed"),
    });

    expect(toProblem(error, "/", "").causes).toEqual([
      { name: "Error", code: "Neo.ClientError.Schema.ConstraintValidationFailed", message: "Node already exists" },
    ]);
  });

  test("has no causes without a cause", () => {
    expect(toProblem(new NotFoundError("x"), "/", "")).not.toHaveProperty("causes");
  });
});

describe("collectCauses", () => {
  test("follows the chain outermost first, also through values that aren't errors", () => {
    const error = new Error("outer", { cause: new Error("middle", { cause: "inner" }) });

    expect(collectCauses(error)).toEqual([
      { name: "Error", message: "middle" },
      { name: "string", message: "inner" },
    ]);
  });

  test("stops at a cycle and after ten causes", () => {
    const cyclic = new Error("a");
    cyclic.cause = new Error("b", { cause: cyclic });

    let deep = new Error("0");

    for (let index = 1; index <= 20; index++) {
      deep = new Error(String(index), { cause: deep });
    }

    expect(collectCauses(cyclic)).toHaveLength(1);
    expect(collectCauses(deep)).toHaveLength(10);
  });
});

describe("describeErrorChain", () => {
  test("joins the stacks of the error and its causes for the log", () => {
    const description: string = describeErrorChain(new Error("outer", { cause: new Error("inner") }));

    expect(description).toMatch(/^Error: outer\n/);
    expect(description).toContain("\nCaused by: Error: inner");
  });
});
