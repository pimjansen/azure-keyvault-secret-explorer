import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin is not needed for unit
// tests. Saved lists and recent vaults go to a fresh temporary folder, never
// to the real .cache/.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["app/**/*.test.ts", "scripts/**/*.test.ts"],
    environment: "node",
    restoreMocks: true,
    mockReset: true,
    env: {
      KEYVAULT_CACHE_DIR: mkdtempSync(path.join(tmpdir(), "kv-explorer-test-")),
    },
  },
});
