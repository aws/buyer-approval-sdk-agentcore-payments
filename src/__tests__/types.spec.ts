// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from "vitest";
import * as sdk from "../index.js";
import {
  BuyerApprovalError,
  captureBuyerApproval,
} from "../index.js";
import type {
  BuyerApprovalErrorCode,
  BuyerApprovalResult,
  BuyerApprovalStatus,
  CaptureBuyerApprovalOptions,
} from "../index.js";

describe("public contract", () => {
  test("exposes exactly the P0 runtime exports", () => {
    const keys = Object.keys(sdk).sort();
    expect(keys).toEqual(["BuyerApprovalError", "captureBuyerApproval"]);
  });

  test("has no scaffold or legacy runtime exports", () => {
    const record = sdk as Record<string, unknown>;
    expect(record.isEven).toBeUndefined();
    expect(record.default).toBeUndefined();
    // No Buyer Authorization aliases, mandate, session, connector, or PSP.
    for (const forbidden of [
      "captureBuyerAuthorization",
      "BuyerAuthorizationError",
      "mandate",
      "createMandate",
      "StartBuyerApproval",
      "AcceptBuyerApproval",
      "CancelBuyerApproval",
      "CreateBuyerApprovalUrl",
      "MARKER",
      "__setTestTrustedOrigins",
    ]) {
      expect(record[forbidden]).toBeUndefined();
    }
  });

  test("captureBuyerApproval is a function returning a Promise", () => {
    expect(typeof captureBuyerApproval).toBe("function");
    // Called with no browser env (node) -> rejects, but must be a Promise.
    const p = captureBuyerApproval({
      container: undefined as unknown as HTMLElement,
      buyerApprovalUrl: "x",
    });
    expect(p).toBeInstanceOf(Promise);
    return p.catch(() => undefined);
  });

  test("BuyerApprovalError carries a code and generic message", () => {
    const err = new BuyerApprovalError("WIDGET_ERROR");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(BuyerApprovalError);
    expect(err.name).toBe("BuyerApprovalError");
    expect(err.code).toBe("WIDGET_ERROR");
    expect(typeof err.message).toBe("string");
    expect(err.message.length).toBeGreaterThan(0);
  });

  test("result type narrows across all three statuses", () => {
    const statuses: BuyerApprovalStatus[] = ["CONFIRMED", "REJECTED", "EXPIRED"];
    for (const status of statuses) {
      const result: BuyerApprovalResult = {
        status,
        paymentIntentId: "payment-intent-000000000000001",
        paymentIntentVersion: 1,
      };
      expect(result.status).toBe(status);
    }
  });

  test("options type requires container + url and allows optional signal", () => {
    const controller = new AbortController();
    const withSignal: CaptureBuyerApprovalOptions = {
      container: {} as HTMLElement,
      buyerApprovalUrl: "https://example/payments/x",
      signal: controller.signal,
    };
    const withoutSignal: CaptureBuyerApprovalOptions = {
      container: {} as HTMLElement,
      buyerApprovalUrl: "https://example/payments/x",
    };
    expect(withSignal.signal).toBeDefined();
    expect(withoutSignal.signal).toBeUndefined();
  });

  test("all six error codes are assignable to the public union", () => {
    const codes: BuyerApprovalErrorCode[] = [
      "INVALID_ARGUMENT",
      "INVALID_APPROVAL_URL",
      "CONTAINER_IN_USE",
      "WIDGET_LOAD_FAILED",
      "WIDGET_PROTOCOL_ERROR",
      "WIDGET_ERROR",
    ];
    for (const code of codes) {
      expect(new BuyerApprovalError(code).code).toBe(code);
    }
  });
});
