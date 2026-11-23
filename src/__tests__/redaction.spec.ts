// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Static redaction and forbidden-export scan over runtime source files.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const SRC_ROOT = join(process.cwd(), "src");

/** All runtime .ts files (excludes the __tests__ tree). */
function runtimeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "__tests__") {
      continue;
    }
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...runtimeFiles(full));
    } else if (entry.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

const FORBIDDEN = [
  "browserSessionBindingId",
  "StartBuyerApproval",
  "AcceptBuyerApproval",
  "CancelBuyerApproval",
  "CreateBuyerApprovalUrl",
  "BuyerAuthorization",
  "mandate",
  "token=",
  "isEven", // scaffold leftover
];

describe("runtime source redaction", () => {
  const files = runtimeFiles(SRC_ROOT);

  test("there are runtime files to scan", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  test("no runtime file contains forbidden identifiers or sample secrets", () => {
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const needle of FORBIDDEN) {
        expect(text.includes(needle), `${file} must not contain "${needle}"`).toBe(false);
      }
    }
  });

  test("no runtime file embeds a sample approval URL path or token fragment", () => {
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      // Allowed: the build-time origin allowlist (origins only, no /payments/ path).
      expect(text.includes("/payments/buyer-approval/sessions/"), file).toBe(false);
    }
  });
});
