// First import: checks the environment variables before anything else runs
import { env } from "./env.js";
import express, { Application } from "express";
import cors from "cors";
import Neo4jDriver from "./database/neo4j.js";
import routes from "./routes/index.js";
import errorMiddleware from "./middleware/error.middleware.js";
import loggerMiddleware from "./middleware/logger.middleware.js";
import requestIdMiddleware from "./middleware/requestId.middleware.js";
import logger from "./logger.js";
import { registerProcessHandlers } from "./process.js";

const app: Application = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(requestIdMiddleware);

// HTTP request logging
app.use(loggerMiddleware);

app.use("/api", routes);

// Error handling
app.use(errorMiddleware);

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
