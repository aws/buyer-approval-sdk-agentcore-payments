// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Dual-format (ESM + CJS) build of the published npm package: `dist/index.js`
// (ESM), `dist/index.cjs` (CJS) and their type declarations. Keep in sync with
// the `main`/`module`/`exports` of the published package.json.
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm", "cjs"],
  outExtension: ({ format }) => ({ js: format === "cjs" ? ".cjs" : ".js" }),
  target: "es2020",
  platform: "browser",
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  // The published package must carry no runtime dependencies.
  external: [],
});
