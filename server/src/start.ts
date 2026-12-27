// First import: checks the environment variables before anything else runs
import { env } from "./env.js";
import app from "./app.js";
import Neo4jDriver from "./database/neo4j.js";
import logger from "./logger.js";
import { registerProcessHandlers } from "./process.js";

registerProcessHandlers();

void Neo4jDriver.createDatabaseConnection();

app.listen(env.APP_PORT, (): void => {
  logger.info("Server started", {
    api: `${env.PROTOCOL}://${env.APP_HOST}:${env.APP_PORT}/api`,
    mode: env.NODE_ENV ?? "not set (logs to the console and to files)",
    logLevel: env.LOG_LEVEL,
    database: `${env.NEO4J_URI} (database "${env.DATABASE_NAME}")`,
    config: env.GUIDELINES_URL,
    node: process.version,
  });
});
