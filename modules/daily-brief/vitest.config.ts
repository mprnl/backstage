import path from "node:path";

import { defineConfig } from "vitest/config";

const kitSrc =
  process.env.BACKSTAGE_KIT ?? path.resolve(process.cwd(), "..", "backstage", "packages", "module-kit", "src");

const alias = [
  { find: /^@backstage\/module-kit$/, replacement: path.join(kitSrc, "index.ts") },
  { find: /^@backstage\/module-kit\/testing$/, replacement: path.join(kitSrc, "testing.ts") },
  { find: /^@backstage\/module-kit\/json-store$/, replacement: path.join(kitSrc, "json-store.ts") },
  { find: /^@backstage\/module-kit\/storage-core$/, replacement: path.join(kitSrc, "storage-core.ts") },
];

export default defineConfig({
  test: { environment: "node" },
  resolve: { alias },
});
