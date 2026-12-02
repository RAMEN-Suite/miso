import { once } from "events";
import winston from "winston";
import "winston-daily-rotate-file";
import { env } from "./env.js";
import type { Env } from "./schemas/env.schema.js";
import DailyRotateFile from "winston-daily-rotate-file";

const { combine, timestamp, printf, colorize, json, errors } = winston.format;

const logLevels = {
  levels: {
    fatal: 0,
    error: 1,
    warn: 2,
    info: 3,
    http: 4,
    debug: 5,
  },
  colors: {
    fatal: "red",
    error: "red",
    warn: "yellow",
    info: "green",
    http: "magenta",
    debug: "blue",
  },
};

// Custom format for console output
const consoleFormat: winston.Logform.Format = combine(
  timestamp({
    format: "YYYY-MM-DD HH:mm:ss.SSS",
  }),
  errors({ stack: true }),
  colorize({ all: true, colors: logLevels.colors }),
  printf(({ timestamp, level, message, stack, ...meta }) => {
    // Add meta data if present (currently request data from the middleware)
    const metaStr: string = Object.keys(meta).length ? `\n${JSON.stringify(meta, null, 2)}` : "";
    // Error stack if present (used for error handling)
    const stackStr: string = typeof stack === "string" ? `\n${stack}` : "";

    return `${timestamp} [${level}]: ${message}${stackStr}${metaStr}`;
  }),
);

// Output for log files, no need for coloring
const fileFormat: winston.Logform.Format = combine(
  timestamp({
    format: "YYYY-MM-DD HH:mm:ss.SSS",
  }),
  errors({ stack: true }),
  json(),
);

/** How long {@linkcode exitAfterLogging} waits for the logger before it exits anyway */
const LOG_FLUSH_TIMEOUT_MS = 3000 as const;

/** Whether {@linkcode exitAfterLogging} is already waiting for the logger */
let isExiting: boolean = false;

// Base options for the file transports, used for error and combined logs
const baseFileTransportOptions = {
  dirname: "logs",
  // Keep for 14 days
  maxFiles: "14d",
  maxSize: "20m",
  // Files will look like `combined-2023-10-05.log`
  datePattern: "YYYY-MM-DD",
};

const allTransports = [
  new winston.transports.Console({
    format: consoleFormat,
  }),
  new winston.transports.DailyRotateFile({
    ...baseFileTransportOptions,
    filename: "combined-%DATE%.log",
    level: "http",
    format: fileFormat,
  }),
  new winston.transports.DailyRotateFile({
    ...baseFileTransportOptions,
    filename: "errors-%DATE%.log",
    level: "error",
    format: fileFormat,
  }),
];

/**
 * Ends the process once the logger has written everything, so the last log lines (e.g. the fatal error that ends the
 * process) reach the log files: first the logger takes no more entries and hands the queued ones to the transports,
 * then the file transports close their files. Exits anyway after {@linkcode LOG_FLUSH_TIMEOUT_MS}, and only once if
 * called again while waiting.
 *
 * @param {number} exitCode - The exit code of the process.
 * @returns {void} This function does not return any value.
 */
export function exitAfterLogging(exitCode: number): void {
  if (isExiting) {
    return;
  }

  isExiting = true;

  setTimeout(() => process.exit(exitCode), LOG_FLUSH_TIMEOUT_MS).unref();

  const fileTransports: DailyRotateFile[] = logger.transports.filter(
    (transport) => transport instanceof winston.transports.DailyRotateFile,
  );

  logger.on("finish", () => {
    const closed: Promise<unknown>[] = fileTransports.map((transport) => {
      const finished: Promise<unknown> = once(transport, "finish");

      transport.close?.();

      return finished;
    });

    void Promise.all(closed).finally(() => process.exit(exitCode));
  });

  logger.end();
}

/**
 * Returns the transports (console or log files) to use based on the given mode.
 *
 * @param {Env["NODE_ENV"]} mode The mode to select transports for (env `NODE_ENV`); without one, both are used.
 * @returns {winston.transport[]} The transports to use.
 */
function getTransports(mode: Env["NODE_ENV"]): winston.transport[] {
  // The rule can't match winston's transport typings to the `TransportStream` class, although all are real instances
  if (mode === "development") {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    return allTransports.filter((t) => t instanceof winston.transports.Console);
  } else if (mode === "production") {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    return allTransports.filter((t) => t instanceof winston.transports.DailyRotateFile);
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  return allTransports;
}

const logger = winston.createLogger({
  levels: logLevels.levels,
  level: env.LOG_LEVEL,
  transports: getTransports(env.NODE_ENV),
}) as winston.Logger & {
  fatal: winston.LeveledLogMethod;
};

export default logger;
