// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Scans an unpacked npm package (the directory `tar -xzf <tarball>` creates, usually `package/`) and fails on
// anything that must never ship to merchants: credentials, internal hostnames or repository URLs, non-production
// AgentCore endpoints, and debug statements in the built code.
//
// The production AgentCore origin (`bedrock-agentcore.<region>.amazonaws.com`) is the one endpoint the SDK must
// contain, so `amazonaws.com` itself is never a finding; only the non-production patterns below are.
//
// Usage: node .github/scripts/scan-artifact.mjs <unpacked-package-dir>

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** Patterns checked in every file of the package. */
export const RULES = [
  { id: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "private-key", re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/ },
  { id: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: "stripe-secret-key", re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}\b/ },
  { id: "internal-hostname", re: /\b[a-z0-9.-]*\b(?:amazon\.com|a2z\.com|amazon\.dev|corp\.amazon\.[a-z]+)\b/i },
  { id: "internal-repository", re: /\bgit\.amazon\.com\b|ssh:\/\/git\./i },
  { id: "non-prod-endpoint", re: /\b(?:alpha|beta|gamma|preprod|integ)[.-][a-z0-9.-]*\.(?:amazonaws\.com|aws\.dev)\b/i },
  { id: "internal-agentcore-host", re: /genesis-primitives|elcap(?:dp|cp)\b/i },
];

/**
 * Text removed before matching: the copyright notice every file carries (and source maps embed) names the
 * company, not a host; and SECURITY.md must link the public AWS vulnerability reporting page, because on GitHub
 * it replaces the organization's default security policy. Only that exact page is allowed.
 */
export const ALLOWED_PHRASES = [
  /Copyright Amazon\.com, Inc\. or its affiliates/g,
  /https:\/\/aws\.amazon\.com\/security\/vulnerability-reporting\/?(?![\w/.-])/g,
];

/** Patterns checked only in built JavaScript, where they mean debug or test-only code shipped. */
export const DIST_RULES = [
  { id: "console-call", re: /\bconsole\s*\.\s*(?:log|debug|info|trace|dir|table)\s*\(/ },
  { id: "debugger-statement", re: /\bdebugger\s*;/ },
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      yield* walk(path);
    } else {
      yield path;
    }
  }
}

/** Every finding in the package, as `{ file, line, rule }`. Source maps are scanned like any other file. */
export function scanPackage(root) {
  const findings = [];
  for (const path of walk(root)) {
    const file = relative(root, path);
    const text = readFileSync(path, "utf8");
    const rules = /\.(?:c|m)?js$/.test(file) ? [...RULES, ...DIST_RULES] : RULES;
    text.split("\n").forEach((line, index) => {
      const content = ALLOWED_PHRASES.reduce((rest, re) => rest.replace(re, ""), line);
      for (const rule of rules) {
        if (rule.re.test(content)) {
          findings.push({ file, line: index + 1, rule: rule.id });
        }
      }
    });
  }
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2];
  if (!root) {
    console.error("usage: scan-artifact.mjs <unpacked-package-dir>");
    process.exit(2);
  }
  const findings = scanPackage(root);
  for (const { file, line, rule } of findings) {
    // The matched text is not printed, so a credential never reaches the job log.
    console.log(`::error file=${file},line=${line}::${rule}`);
  }
  if (findings.length > 0) {
    console.error(`Artifact scan failed: ${findings.length} finding(s).`);
    process.exit(1);
  }
  console.log("Artifact scan passed: no credentials, internal references, non-production endpoints or debug code.");
}
