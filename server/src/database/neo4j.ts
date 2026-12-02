import neo4j, { Driver, ManagedTransaction, Neo4jError, QueryResult, ServerInfo, Session } from "neo4j-driver";
import AppError from "../errors/app.error.js";
import ConflictError from "../errors/conflict.error.js";
import DatabaseConnectionError from "../errors/databaseConnection.error.js";
import InternalServerError from "../errors/server.error.js";
import { env } from "../env.js";
import { NEO4J_STATUS_CODES } from "../constants.js";
import logger from "../logger.js";
import { describeErrorChain } from "../utils/error.js";

export default class Neo4jDriver {
  public static instance: Driver;

  /**
   * Checks the health of the database connection: that the server answers and accepts the login, and that the app's
   * database (`DATABASE_NAME`) can be queried.
   *
   * @returns {Promise<ServerInfo>} The server information of the database.
   * @throws {AppError} A `DatabaseConnectionError` if the database is unreachable or rejects the app's settings, see
   * {@linkcode toAppError}.
   */
  public static async checkDatabaseConnection(): Promise<ServerInfo> {
    const session: Session = this.openSession();

    try {
      const serverInfo: ServerInfo = await this.instance.getServerInfo();

      await session.executeRead((tx) => tx.run("CALL db.ping()"));

      return serverInfo;
    } catch (error: unknown) {
      throw this.toAppError(error);
    } finally {
      await session.close();
    }
  }

  /**
   * Runs work in one write transaction (the driver's `session.executeWrite`): commits if the work returns, rolls back if
   * it throws. The driver may retry the work on transient errors, so it must have no side effects outside the
   * transaction.
   *
   * @param {(tx: ManagedTransaction) => Promise<T>} work - The queries and checks to run in the transaction.
   * @return {Promise<T>} The result of the work.
   * @throws {AppError} The error the work threw (e.g. a `ValidationError`), or a database error.
   */
  public static async commitOrRollback<T>(work: (tx: ManagedTransaction) => Promise<T>): Promise<T> {
    const session: Session = this.openSession();

    try {
      return await session.executeWrite(work);
    } catch (error: unknown) {
      throw this.toAppError(error);
    } finally {
      await session.close();
    }
  }

  /**
   * Initializes the driver and logs whether the database is reachable. An unreachable database is not fatal: requests
   * answer with a `database-unavailable` error until it is reachable.
   *
   * @return {Promise<Driver>} A promise that resolves to the Neo4j driver instance.
   */
  public static async createDatabaseConnection(): Promise<Driver> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- neo4j-driver declares `Config` as a class, but its API takes a plain object
    this.instance = neo4j.driver(env.NEO4J_URI, neo4j.auth.basic(env.NEO4J_USER, env.NEO4J_PW), {
      disableLosslessIntegers: true,
    });

    try {
      const serverInfo: ServerInfo = await this.checkDatabaseConnection();

      logger.info(`Database connection established: ${JSON.stringify(serverInfo)}`);
    } catch (error: unknown) {
      logger.error(`Database connection failed\n${describeErrorChain(error)}`);
    }

    return this.instance;
  }

  /**
   * Opens a session on the app's database (`DATABASE_NAME`). Every database call goes through it, so the health check
   * and the queries use the same database.
   *
   * @returns {Session} The session; the caller closes it.
   */
  private static openSession(): Session {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- neo4j-driver declares `SessionConfig` as a class, but its API takes a plain object
    return this.instance.session({ database: env.DATABASE_NAME });
  }

  /**
   * Runs a query in its own write transaction and returns the result.
   *
   * @param {string} query The query to run.
   * @param {Record<string, unknown>} [params] The parameters to pass to the query.
   * @return {Promise<QueryResult>} A promise that resolves to the query result.
   * @throws {AppError} A database error, see {@linkcode toAppError}.
   */
  public static async runQuery(query: string, params?: Record<string, unknown>): Promise<QueryResult> {
    // TODO: This should ideally be split up in "exectuteWrite" and "executeRead"
    return this.commitOrRollback((tx) => tx.run(query, params));
  }

  /**
   * Turns the error of a database call into an `AppError` that keeps it as `cause`, by the Neo4j code and
   * classification. An `AppError` (e.g. thrown by the work of a transaction) is returned as is.
   * - Unreachable database (`ServiceUnavailable`, `SessionExpired`, transient errors after the driver's retries): 503
   * - Database rejects the app's settings (credentials, permissions, unknown database): 503
   * - Violated constraint: 409 `database-constraint`
   * - Error of one of our queries (syntax, types, parameters): 500 `database-query-failed`
   * - Anything else: 500 `internal`
   *
   * @param {unknown} error - The error of the database call.
   * @returns {AppError} The error to throw.
   */
  private static toAppError(error: unknown): AppError {
    if (error instanceof AppError) {
      return error;
    }

    if (!(error instanceof Neo4jError)) {
      return new InternalServerError("An unexpected error occurred in a database call.", { cause: error });
    }

    if (
      error.code === NEO4J_STATUS_CODES.serviceUnavailable ||
      error.code === NEO4J_STATUS_CODES.sessionExpired ||
      error.classification === "TRANSIENT_ERROR"
    ) {
      return new DatabaseConnectionError("The database is not reachable.", { cause: error });
    } else if (
      error.code === NEO4J_STATUS_CODES.databaseNotFound ||
      error.code.startsWith(NEO4J_STATUS_CODES.securityErrorPrefix)
    ) {
      return new DatabaseConnectionError("The database rejects the app's connection settings.", { cause: error });
    } else if (error.code === NEO4J_STATUS_CODES.constraintValidationFailed) {
      return new ConflictError("The data conflicts with a database constraint.", {
        code: "database-constraint",
        cause: error,
      });
    } else if (error.code.startsWith(NEO4J_STATUS_CODES.statementErrorPrefix)) {
      return new InternalServerError("A database query failed.", { code: "database-query-failed", cause: error });
    } else {
      return new InternalServerError("The database reported an error.", { cause: error });
    }
  }
}
