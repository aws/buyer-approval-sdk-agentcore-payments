// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from "vitest";
import { BuyerApprovalError } from "../errors.js";
import type { BuyerApprovalErrorCode } from "../types.js";

const CODES: BuyerApprovalErrorCode[] = [
  "INVALID_ARGUMENT",
  "INVALID_APPROVAL_URL",
  "CONTAINER_IN_USE",
  "WIDGET_LOAD_FAILED",
  "WIDGET_PROTOCOL_ERROR",
  "WIDGET_ERROR",
];

const SENSITIVE_SUBSTRINGS = [
  "https://",
  "token",
  "payment-intent-",
  "session",
  "Bearer",
  "?",
  "#",
];

describe("BuyerApprovalError", () => {
  test("is an Error subclass with a stable name", () => {
    const err = new BuyerApprovalError("INVALID_ARGUMENT");
    expect(err instanceof Error).toBe(true);
    expect(err instanceof BuyerApprovalError).toBe(true);
    expect(err.name).toBe("BuyerApprovalError");
    expect(err.stack).toBeDefined();
  });

  test("exposes each of the six codes with a non-empty generic message", () => {
    for (const code of CODES) {
      const err = new BuyerApprovalError(code);
      expect(err.code).toBe(code);
      expect(err.message.length).toBeGreaterThan(0);
    }
  });

  test("default messages never contain sensitive substrings", () => {
    for (const code of CODES) {
      const err = new BuyerApprovalError(code);
      const haystack = `${err.name} ${err.message} ${err.stack ?? ""}`;
      for (const needle of SENSITIVE_SUBSTRINGS) {
        expect(haystack.includes(needle)).toBe(false);
      }
    }
  });

  test("code is readonly at the type level but present at runtime", () => {
    const err = new BuyerApprovalError("WIDGET_PROTOCOL_ERROR");
    expect(Object.prototype.hasOwnProperty.call(err, "code")).toBe(true);
  });
});
