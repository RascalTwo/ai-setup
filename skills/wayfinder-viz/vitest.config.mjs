// The skill's own suite, on the viz skill's vitest (this skill has no node_modules of its own):
//   node ../viz/node_modules/vitest/vitest.mjs run --config vitest.config.mjs   (from this folder)
import path from "node:path";

const VIZ = path.resolve(import.meta.dirname, "../viz");
const KIT = path.join(VIZ, "kit");

export default {
  root: import.meta.dirname,
  resolve: {
    alias: [
      // The page imports its own files as .js, which the viz server makes from the .ts.
      { find: /^\.\/eta\.js$/u, replacement: path.join(import.meta.dirname, "template/eta.ts") },
      { find: /^vitest$/u, replacement: path.join(VIZ, "node_modules/vitest/dist/index.js") },
      { find: /^@viz\/kit$/u, replacement: path.join(KIT, "viz.js") },
      { find: /^(?:@viz\/kit|\/_kit)\//u, replacement: `${KIT}/` },
    ],
  },
  test: {
    include: ["tests/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
};
