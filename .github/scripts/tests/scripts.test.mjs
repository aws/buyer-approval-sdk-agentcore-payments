// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Tests for the CI and release check scripts. Run with: node --test .github/scripts/tests/*.test.mjs

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scanPackage } from "../scan-artifact.mjs";
import { checkFile } from "../check-oss-hygiene.mjs";
import { checkLockfile } from "../check-npm-registry.mjs";
import { compareTrees } from "../compare-packages.mjs";

function packageDir(files) {
  const root = mkdtempSync(join(tmpdir(), "scan-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

// Built from parts so that this file itself never contains a matching string.
const host = (...parts) => parts.join(".");

test("the artifact scan passes the production AgentCore origin the SDK must contain", () => {
  const root = packageDir({
    "dist/index.js": 'const ORIGIN = /^https:\\/\\/bedrock-agentcore\\.[a-z0-9-]+\\.amazonaws\\.com$/;\nconsole.warn("x");\n',
    "README.md": "Calls `https://bedrock-agentcore.<region>.amazonaws.com/payments/`.\n",
  });
  assert.deepEqual(scanPackage(root), []);
});

test("the artifact scan fails on internal hosts, non-production endpoints, credentials and debug code", () => {
  const root = packageDir({
    "dist/index.js": `fetch("https://${host("gamma", "us-west-2", "example", "aws", "dev")}");\nconsole.log(1);\ndebugger;\n`,
    "README.md": `See https://${host("w", "amazon", "com")}/x and ${"AKIA" + "ABCDEFGHIJKLMNOP"}.\n`,
    "package.json": `{"repository":"ssh://${host("git", "amazon", "com")}/pkg/x"}\n`,
  });
  const rules = scanPackage(root).map((f) => `${f.file}:${f.rule}`).sort();
  assert.deepEqual(rules, [
    "README.md:aws-access-key",
    "README.md:internal-hostname",
    "dist/index.js:console-call",
    "dist/index.js:debugger-statement",
    "dist/index.js:non-prod-endpoint",
    "package.json:internal-hostname",
    "package.json:internal-repository",
  ]);
});

test("the artifact scan allows only the public vulnerability reporting page on the amazon.com domain", () => {
  const reporting = `https://${host("aws", "amazon", "com")}/security/vulnerability-reporting/`;
  const ok = packageDir({ "SECURITY.md": `Report issues via our [page](${reporting}).\n` });
  assert.deepEqual(scanPackage(ok), []);
  const other = packageDir({
    "SECURITY.md": `See https://${host("aws", "amazon", "com")}/security/other and ${reporting}evil.\n`,
  });
  assert.deepEqual(scanPackage(other).map((f) => `${f.file}:${f.rule}`), ["SECURITY.md:internal-hostname"]);
});

test("the hygiene check requires the SPDX header on source files but not on declarations", () => {
  const ok = "// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.\n// SPDX-License-Identifier: Apache-2.0\n\nexport {};\n";
  assert.deepEqual(checkFile("src/a.ts", ok), []);
  assert.deepEqual(checkFile("src/a.ts", "export {};\n").map((p) => p.rule), ["missing-spdx-header"]);
  assert.deepEqual(checkFile("dist/a.d.ts", "export {};\n"), []);
});

test("the hygiene check flags internal names but allows the required open source contact addresses", () => {
  assert.deepEqual(checkFile("README.md", `Built with ${"bra" + "zil"}-build.\n`).map((p) => p.rule), ["internal-build-system"]);
  assert.deepEqual(checkFile("CODE_OF_CONDUCT.md", `Contact ${"opensource-codeofconduct@" + host("amazon", "com")}.\n`), []);
});

test("the registry check accepts registry.npmjs.org tarballs and rejects anything else", () => {
  const good = { packages: { "": {}, "node_modules/@scope/pkg": { version: "1.2.3", resolved: "https://registry.npmjs.org/@scope/pkg/-/pkg-1.2.3.tgz", integrity: "sha512-x" } } };
  assert.deepEqual(checkLockfile(good), []);
  const bad = { packages: { "node_modules/left": { version: "1.0.0", resolved: "https://example.com/left-1.0.0.tgz" } } };
  assert.equal(checkLockfile(bad).length, 2);
});

test("the package comparison names added, removed and changed files", () => {
  const a = new Map([["package.json", "1"], ["dist/index.js", "2"]]);
  assert.deepEqual(compareTrees(a, new Map(a)), []);
  const b = new Map([["package.json", "1"], ["dist/index.js", "3"], ["extra.js", "4"]]);
  assert.deepEqual(compareTrees(a, b), ["dist/index.js: contents differ", "extra.js: only in the second package"]);
});
