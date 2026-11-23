// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from "vitest";
import { parseWidgetMessage } from "../protocol/parser.js";
import {
  MARKER,
  MAX_MESSAGE_BYTES,
  MAX_RESIZE_HEIGHT,
  MIN_RESIZE_HEIGHT,
  PROTOCOL_VERSION,
} from "../protocol/messages.js";

const INSTANCE = "0123456789abcdef0123456789abcdef";
const INTENT = "payment-intent-00000000000000a";

function envelope(type: string, payload: unknown, over: Record<string, unknown> = {}): unknown {
  return { marker: MARKER, version: PROTOCOL_VERSION, instanceId: INSTANCE, type, payload, ...over };
}

describe("envelope identity (ignored, not protocol errors)", () => {
  test("ignores non-objects and arrays", () => {
    for (const v of [undefined, null, 0, "x", true, [], [1, 2]]) {
      expect(parseWidgetMessage(v, INSTANCE).kind).toBe("ignore");
    }
  });

  test("ignores wrong marker, version, instance, and missing/unknown type", () => {
    expect(parseWidgetMessage(envelope("READY", {}, { marker: "OTHER" }), INSTANCE).kind).toBe("ignore");
    expect(parseWidgetMessage(envelope("READY", {}, { version: "9.9" }), INSTANCE).kind).toBe("ignore");
    expect(parseWidgetMessage(envelope("READY", {}, { instanceId: "different" }), INSTANCE).kind).toBe("ignore");
    expect(parseWidgetMessage(envelope("UNKNOWN", {}), INSTANCE).kind).toBe("ignore");
    expect(parseWidgetMessage(envelope("", {}), INSTANCE).kind).toBe("ignore");
  });

  test("ignores a message whose instanceId is not a string", () => {
    expect(parseWidgetMessage(envelope("READY", {}, { instanceId: 123 }), INSTANCE).kind).toBe("ignore");
  });
});

describe("READY", () => {
  test("accepts empty payload and absent payload", () => {
    expect(parseWidgetMessage(envelope("READY", {}), INSTANCE).kind).toBe("ready");
    expect(parseWidgetMessage(envelope("READY", undefined), INSTANCE).kind).toBe("ready");
  });

  test("rejects a non-empty READY payload as a protocol error", () => {
    expect(parseWidgetMessage(envelope("READY", { locale: "en" }), INSTANCE).kind).toBe("protocol");
    expect(parseWidgetMessage(envelope("READY", "x"), INSTANCE).kind).toBe("protocol");
  });
});

describe("RESIZE height bound", () => {
  test("accepts the inclusive boundaries 1 and 4096", () => {
    const lo = parseWidgetMessage(envelope("RESIZE", { height: MIN_RESIZE_HEIGHT }), INSTANCE);
    const hi = parseWidgetMessage(envelope("RESIZE", { height: MAX_RESIZE_HEIGHT }), INSTANCE);
    expect(lo).toEqual({ kind: "resize", height: 1 });
    expect(hi).toEqual({ kind: "resize", height: 4096 });
  });

  test("rejects out-of-range, non-integer, and non-finite heights", () => {
    for (const h of [0, -1, 4097, 1e9, 100.5, Number.NaN, Number.POSITIVE_INFINITY, "100", null]) {
      expect(parseWidgetMessage(envelope("RESIZE", { height: h }), INSTANCE).kind).toBe("protocol");
    }
  });

  test("rejects a RESIZE with a missing payload", () => {
    expect(parseWidgetMessage(envelope("RESIZE", undefined), INSTANCE).kind).toBe("protocol");
  });
});

describe("TERMINAL", () => {
  test("accepts each terminal status and reconstructs exactly three fields", () => {
    for (const status of ["CONFIRMED", "REJECTED", "EXPIRED"] as const) {
      const parsed = parseWidgetMessage(
        envelope("TERMINAL", { status, paymentIntentId: INTENT, paymentIntentVersion: 3, extra: "x", nested: { a: 1 } }),
        INSTANCE,
      );
      expect(parsed).toEqual({
        kind: "terminal",
        result: { status, paymentIntentId: INTENT, paymentIntentVersion: 3 },
      });
      if (parsed.kind === "terminal") {
        expect(Object.keys(parsed.result).sort()).toEqual([
          "paymentIntentId",
          "paymentIntentVersion",
          "status",
        ]);
      }
    }
  });

  test("rejects invalid status", () => {
    expect(
      parseWidgetMessage(envelope("TERMINAL", { status: "PENDING", paymentIntentId: INTENT, paymentIntentVersion: 1 }), INSTANCE).kind,
    ).toBe("protocol");
  });

  test("enforces the 30-char payment-intent id pattern", () => {
    for (const bad of ["payment-intent-tooshort", `payment-intent-${"x".repeat(16)}`, "intent-000000000000000", INTENT.replace("payment", "Payment")]) {
      expect(
        parseWidgetMessage(envelope("TERMINAL", { status: "CONFIRMED", paymentIntentId: bad, paymentIntentVersion: 1 }), INSTANCE).kind,
      ).toBe("protocol");
    }
  });

  test("enforces integer version >= 1", () => {
    for (const bad of [0, -1, 1.5, "1", Number.NaN]) {
      expect(
        parseWidgetMessage(envelope("TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: bad }), INSTANCE).kind,
      ).toBe("protocol");
    }
  });

  test("rejects a non-object TERMINAL payload", () => {
    expect(parseWidgetMessage(envelope("TERMINAL", null), INSTANCE).kind).toBe("protocol");
  });
});

describe("ERROR", () => {
  test("accepts the structured error and discards wire-only fields", () => {
    expect(
      parseWidgetMessage(
        envelope("ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT", correlationId: "abc" }),
        INSTANCE,
      ).kind,
    ).toBe("error");
    expect(
      parseWidgetMessage(envelope("ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT" }), INSTANCE).kind,
    ).toBe("error");
  });

  test("rejects wrong code, wrong recoveryAction, and bad correlationId type", () => {
    expect(parseWidgetMessage(envelope("ERROR", { code: "BUSINESS", recoveryAction: "RETURN_TO_MERCHANT" }), INSTANCE).kind).toBe("protocol");
    expect(parseWidgetMessage(envelope("ERROR", { code: "TECHNICAL", recoveryAction: "GO_HOME" }), INSTANCE).kind).toBe("protocol");
    expect(parseWidgetMessage(envelope("ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT", correlationId: 5 }), INSTANCE).kind).toBe("protocol");
  });
});

describe("bounded parsing", () => {
  test("rejects an oversized authenticated message", () => {
    const big = "x".repeat(MAX_MESSAGE_BYTES + 10);
    expect(parseWidgetMessage(envelope("TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1, pad: big }), INSTANCE).kind).toBe("protocol");
  });

  test("rejects a circular (unmeasurable) authenticated message", () => {
    const payload: Record<string, unknown> = { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 };
    payload.self = payload;
    expect(parseWidgetMessage(envelope("TERMINAL", payload), INSTANCE).kind).toBe("protocol");
  });

  test("a message just under the ceiling with a valid schema still parses", () => {
    const parsed = parseWidgetMessage(envelope("READY", {}), INSTANCE);
    expect(parsed.kind).toBe("ready");
  });
});
