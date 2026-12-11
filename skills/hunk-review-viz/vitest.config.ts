import path from "node:path";
import { defineConfig } from "vitest/config";

// The template/ page and scripts/ run elsewhere; only this skill's own *.test.ts files are the suite.
// The page's kit imports (@viz/kit/view-math.js, …) resolve to the viz skill's kit, a sibling folder.
export default defineConfig({
  resolve: {
    alias: [{ find: /^@viz\/kit\//u, replacement: `${path.resolve(import.meta.dirname, "../viz/kit")}/` }],
  },
  test: { include: ["*.test.ts"] },
});
