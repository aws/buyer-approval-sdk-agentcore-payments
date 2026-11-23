// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Compares two packed npm tarballs file by file and fails on any difference. The release workflow packs the
// tagged commit twice, in two separate jobs from clean checkouts, and runs this on the two results: the package
// that is published must be exactly what that commit builds, with nothing added by the machine that built it.
//
// npm pack writes every entry with a fixed mtime and mode, so two clean builds of the same commit produce the same
// bytes; the comparison is over the unpacked contents so that a difference names the file that changed.
//
// Usage: node .github/scripts/compare-packages.mjs <published.tgz> <rebuilt.tgz>

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

function unpack(tarball) {
  const dir = mkdtempSync(join(tmpdir(), "pkg-"));
  execFileSync("tar", ["-xzf", tarball, "-C", dir]);
  return dir;
}

function digests(root) {
  const out = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.set(relative(root, path), createHash("sha256").update(readFileSync(path)).digest("hex"));
    }
  };
  walk(root);
  return out;
}

export function compareTrees(a, b) {
  const differences = [];
  for (const [file, hash] of a) {
    if (!b.has(file)) differences.push(`${file}: only in the first package`);
    else if (b.get(file) !== hash) differences.push(`${file}: contents differ`);
  }
  for (const file of b.keys()) {
    if (!a.has(file)) differences.push(`${file}: only in the second package`);
  }
  return differences;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [first, second] = process.argv.slice(2);
  if (!first || !second) {
    console.error("usage: compare-packages.mjs <published.tgz> <rebuilt.tgz>");
    process.exit(2);
  }
  const a = digests(unpack(first));
  const differences = compareTrees(a, digests(unpack(second)));
  for (const difference of differences) console.log(`::error::${difference}`);
  if (differences.length > 0) {
    console.error(`The packages differ in ${differences.length} file(s); the release is not reproducible.`);
    process.exit(1);
  }
  console.log(`Reproducible: both builds produced the same ${a.size} files.`);
  for (const [file, hash] of a) console.log(`  ${hash}  ${file}`);
}
