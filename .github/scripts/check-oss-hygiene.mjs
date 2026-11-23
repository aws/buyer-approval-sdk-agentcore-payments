// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Fails CI when a tracked file would leak internal detail into this public repository, or a source file lacks
// the Apache-2.0 SPDX header the open source review requires.
//
// - Every TypeScript and JavaScript source file starts with the copyright line and the SPDX identifier.
// - No tracked file contains an internal hostname, repository URL, package name or build-system marker, and
//   there is no internal build file at the root.
//
// The scripts in .github/scripts/ hold these patterns themselves, so they are checked for headers only.
//
// Usage: node .github/scripts/check-oss-hygiene.mjs  (from the repository root)

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const HEADER = [
  "// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.",
  "// SPDX-License-Identifier: Apache-2.0",
];

export const INTERNAL_PATTERNS = [
  { id: "internal-hostname", re: /\b(?:amazon\.com|a2z\.com|amazon\.dev|corp\.amazon\.[a-z]+)\b/i },
  { id: "internal-repository", re: /\bgit\.amazon\.com\b|ssh:\/\/git\./i },
  { id: "internal-package", re: /AmazonBedrockAgentCore|@amzn\//i },
  { id: "internal-build-system", re: /\bbrazil(?:-build)?\b|npm-pretty-much|NpmPrettyMuch/i },
  { id: "internal-agentcore-host", re: /genesis-primitives|elcap(?:dp|cp)\b/i },
];

/** Contact and policy addresses the Amazon open source templates require (Code of Conduct, security reporting). */
const ALLOWED_PHRASES = [
  /Copyright Amazon\.com, Inc\. or its affiliates/g,
  /opensource-codeofconduct@amazon\.com/g,
  /aws-security@amazon\.com/g,
  /aws\.amazon\.com\/security\/vulnerability-reporting/g,
];

const INTERNAL_BUILD_FILES = ["Config", "build.xml", ".brazil"];

export function checkFile(path, text) {
  const problems = [];
  if (/\.(?:ts|mts|cts|js|mjs|cjs)$/.test(path) && !/\.d\.ts$/.test(path)) {
    const head = text.split("\n").slice(0, HEADER.length);
    if (HEADER.some((line, i) => head[i] !== line)) {
      problems.push({ path, line: 1, rule: "missing-spdx-header" });
    }
  }
  if (!path.startsWith(".github/scripts/")) {
    text.split("\n").forEach((line, index) => {
      const content = ALLOWED_PHRASES.reduce((rest, re) => rest.replace(re, ""), line);
      for (const { id, re } of INTERNAL_PATTERNS) {
        if (re.test(content)) problems.push({ path, line: index + 1, rule: id });
      }
    });
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  const problems = [];
  for (const name of INTERNAL_BUILD_FILES) {
    if (existsSync(name)) problems.push({ path: name, line: 1, rule: "internal-build-file" });
  }
  for (const path of files) {
    if (path === "package-lock.json") continue; // resolved URLs are checked by check-npm-registry.mjs
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\u0000")) continue; // binary
    problems.push(...checkFile(path, text));
  }
  for (const { path, line, rule } of problems) {
    console.log(`::error file=${path},line=${line}::${rule}`);
  }
  if (problems.length > 0) {
    console.error(`Open source hygiene check failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(`Open source hygiene check passed (${files.length} tracked files).`);
}
