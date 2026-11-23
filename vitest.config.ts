// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Default to the node environment so SSR-safety and pure-logic suites run
    // without browser globals. DOM suites opt in via a
    // `// @vitest-environment jsdom` docblock.
    environment: "node",
    // .github/scripts/tests run under node --test (see ci.yml), not vitest.
    exclude: [...configDefaults.exclude, "**/dist/**", ".github/**"],
    silent: "passed-only",
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**"],
      skipFull: true,
      reporter: ["text-summary", "html"],
      reportsDirectory: "coverage",
    },
  },
});
