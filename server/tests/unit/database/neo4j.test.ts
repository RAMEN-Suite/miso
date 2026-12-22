import { Driver, Neo4jError } from "neo4j-driver";
import { describe, expect, test, vi } from "vitest";
import Neo4jDriver from "../../../src/database/neo4j.js";
import AppError from "../../../src/errors/app.error.js";
import NotFoundError from "../../../src/errors/notFound.error.js";

/**
 * Replaces the driver with one whose write transactions fail with the given error, as the real one does after its
 * retries. Only the database call is replaced: the mapping of its error is the code under test. No test connects, so
 * there is no real driver to restore.
 *
 * @param {Error} error - The error of the database call.
 * @returns {{ close: ReturnType<typeof vi.fn> }} The session's close function, to check it is always closed.
 */
function failWith(error: Error): { close: ReturnType<typeof vi.fn> } {
  const close = vi.fn(() => Promise.resolve());
  const session = { executeWrite: () => Promise.reject(error), close };

  Neo4jDriver.instance = { session: () => session } as unknown as Driver;

  return { close };
}

/**
 * A database error with a Neo4j status code.
 *
 * @param {string} code - The Neo4j status code.
 * @param {string} [classification] - The classification, which the server sends along.
 * @returns {Neo4jError} The error.
 */
function neo4jError(code: string, classification?: Neo4jError["classification"]): Neo4jError {
  const error = new Neo4jError(`Database says ${code}`, code, "50N42", "error: general processing exception");

  if (classification) {
    error.classification = classification;
  }

  return error;
}

describe("Neo4jDriver.commitOrRollback: errors", () => {
  test.for<[string, Neo4jError, number, string]>([
    ["an unreachable database", neo4jError("ServiceUnavailable"), 503, "database-unavailable"],
    ["a lost session", neo4jError("SessionExpired"), 503, "database-unavailable"],
    [
      "a transient error",
      neo4jError("Neo.TransientError.General.DatabaseUnavailable", "TRANSIENT_ERROR"),
      503,
      "database-unavailable",
    ],
    ["an unknown database", neo4jError("Neo.ClientError.Database.DatabaseNotFound"), 503, "database-unavailable"],
    ["wrong credentials", neo4jError("Neo.ClientError.Security.Unauthorized"), 503, "database-unavailable"],
    ["a violated constraint", neo4jError("Neo.ClientError.Schema.ConstraintValidationFailed"), 409, "database-constraint"],
    ["a broken query", neo4jError("Neo.ClientError.Statement.SyntaxError"), 500, "database-query-failed"],
    ["any other database error", neo4jError("Neo.DatabaseError.General.UnknownError"), 500, "internal"],
  ])("maps %s to %i %s, keeping the original as cause", async ([, error, status, code]) => {
    failWith(error);

    await expect(Neo4jDriver.commitOrRollback(() => Promise.resolve())).rejects.toMatchObject({ status, code, cause: error });
  });

  test("an error that isn't a database error is an internal error", async () => {
    failWith(new TypeError("x is undefined"));

    await expect(Neo4jDriver.commitOrRollback(() => Promise.resolve())).rejects.toMatchObject({ status: 500, code: "internal" });
  });

  test("passes an AppError of the work through unchanged", async () => {
    const error = new NotFoundError("No node u1.");

    failWith(error);

    await expect(Neo4jDriver.commitOrRollback(() => Promise.resolve())).rejects.toBe(error);
  });

  test("closes the session also after an error", async () => {
    const { close } = failWith(neo4jError("ServiceUnavailable"));

    await expect(Neo4jDriver.commitOrRollback(() => Promise.resolve())).rejects.toBeInstanceOf(AppError);
    expect(close).toHaveBeenCalledOnce();
  });
});
