import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: [
    "./src/server/tables.server.ts",
    "../../apps/web/src/agent/agent-tables.server.ts",
    "../../apps/web/src/connect/connect-tables.server.ts",
    "../../apps/web/src/portfolio/lumen-history-table.server.ts",
  ],
  out: "./drizzle",
});
