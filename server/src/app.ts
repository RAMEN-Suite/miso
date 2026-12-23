import express, { Application } from "express";
import cors from "cors";
import routes from "./routes/index.js";
import errorMiddleware from "./middleware/error.middleware.js";
import loggerMiddleware from "./middleware/logger.middleware.js";
import requestIdMiddleware from "./middleware/requestId.middleware.js";

/** The Express app without a listener or database connection, so tests can send requests to it. */
const app: Application = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(requestIdMiddleware);

// HTTP request logging
app.use(loggerMiddleware);

app.use("/api", routes);

// Error handling
app.use(errorMiddleware);

export default app;
