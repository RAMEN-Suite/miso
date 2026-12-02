import Neo4jDriver from "./database/neo4j.js";
import logger, { exitAfterLogging } from "./logger.js";
import { describeErrorChain } from "./utils/error.js";

/**
 * Registers the handlers of the process: errors no caller handled are logged as fatal and end the process (its state is
 * unknown then; the container restarts it), and a stop (`SIGTERM`) closes the database connections first. Each exit
 * waits for the log files to be written, see {@linkcode exitAfterLogging}.
 *
 * @returns {void} This function does not return any value.
 */
export function registerProcessHandlers(): void {
  process.on("unhandledRejection", (reason: unknown) => {
    logger.fatal(`Unhandled promise rejection\n${describeErrorChain(reason)}`);
    exitAfterLogging(1);
  });

  process.on("uncaughtException", (error: Error) => {
    logger.fatal(`Uncaught exception\n${describeErrorChain(error)}`);
    exitAfterLogging(1);
  });

  process.on("SIGTERM", () => {
    void Neo4jDriver.instance.close().finally(() => exitAfterLogging(0));
  });
}
