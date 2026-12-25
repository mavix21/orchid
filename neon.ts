import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: false,
  branch: (branch) =>
    branch.exists || branch.isDefault || branch.name === "dev"
      ? {}
      : { ttl: "7d" },
});
