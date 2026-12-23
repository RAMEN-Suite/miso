import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    // `src/env.ts` parses these on import, so they must be set before any test file loads
    env: {
      APP_PORT: "8080",
      GUIDELINES_URL: "guidelines.development.json",
      // Console only (no log files) and quiet unless the process dies
      LOG_LEVEL: "fatal",
      NEO4J_PW: "test",
      NEO4J_URI: "bolt://localhost:7687",
      NEO4J_USER: "neo4j",
      NODE_ENV: "development",
      TORI_URL: "http://tori.test",
    },
  },
});
