// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Fails when an install could come from anywhere but the public npm registry: a committed .npmrc, or a
// package-lock.json entry that is not the registry.npmjs.org tarball for its own name and version with an
// integrity hash. Runs before `npm ci` in CI and in the release workflow.
//
// Usage: node .github/scripts/check-npm-registry.mjs  (from the repository root)

import { existsSync, readFileSync } from "node:fs";

export function checkLockfile(lock) {
  const problems = [];
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (key === "" || entry.link) continue; // the root package and workspace links have no tarball
    const name = entry.name ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const base = name.startsWith("@") ? name.split("/")[1] : name;
    const expected = `https://registry.npmjs.org/${name}/-/${base}-${entry.version}.tgz`;
    if (entry.resolved !== expected) {
      problems.push(`${key}: resolved ${entry.resolved ?? "(none)"}, expected ${expected}`);
    }
    if (typeof entry.integrity !== "string" || !entry.integrity.startsWith("sha512-")) {
      problems.push(`${key}: no sha512 integrity hash`);
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = [];
  if (existsSync(".npmrc")) problems.push(".npmrc is committed; installs must use the default public registry");
  problems.push(...checkLockfile(JSON.parse(readFileSync("package-lock.json", "utf8"))));
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length > 0) {
    console.error(`npm registry check failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log("npm registry check passed: every dependency resolves from registry.npmjs.org with an integrity hash.");
}
