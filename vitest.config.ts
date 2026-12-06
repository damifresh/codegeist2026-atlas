// vitest config
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      // Vite resolves bare specifiers ON ITS OWN (not from tsconfig `paths`).
      // Point the real @forge/apis + @forge/express at the local stub so
      // `npx vitest` works before `forge init` rewrites imports.
      "@forge/apis": path.resolve(__dirname, "./src/stubs/forge-apis.ts"),
      "@forge/express": path.resolve(__dirname, "./src/stubs/forge-apis.ts"),
      "@forge/rovo": path.resolve(__dirname, "./src/stubs/forge-apis.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"],
  },
});