// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Runs in the default (node) environment: no window, document, or HTMLElement.
import { describe, expect, test } from "vitest";

describe("SSR-safe import", () => {
  test("the environment genuinely lacks browser globals", () => {
    expect(typeof document).toBe("undefined");
    expect(typeof window).toBe("undefined");
    expect(typeof HTMLElement).toBe("undefined");
  });

  test("importing the package does not read browser globals and does not throw", async () => {
    const mod = await import("../index.js");
    expect(typeof mod.captureBuyerApproval).toBe("function");
    expect(typeof mod.BuyerApprovalError).toBe("function");
  });

  test("calling capture without a browser rejects INVALID_ARGUMENT (import still safe)", async () => {
    const { captureBuyerApproval } = await import("../index.js");
    const p = captureBuyerApproval({
      container: {} as unknown as HTMLElement,
      buyerApprovalUrl: "https://bedrock-agentcore.us-west-2.amazonaws.com/payments/x",
    });
    await expect(p).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });
});
