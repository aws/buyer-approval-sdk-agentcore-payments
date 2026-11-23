// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Bounded, fail-closed parsing of widget-to-parent messages.
 *
 * The browser channel checks (`event.origin`, `event.source`) are performed by
 * the capture coordinator before this parser runs. This module validates the
 * message envelope identity, enforces the serialized-size ceiling, and
 * validates each known payload schema, reconstructing accepted payloads field
 * by field so extra properties never escape.
 *
 * Outcomes:
 * - `ignore`   : envelope identity failed, or an unknown message type. The
 *                capture ignores it so unrelated page scripts cannot abort the
 *                approval.
 * - `ready`    : authenticated empty READY.
 * - `resize`   : authenticated RESIZE with an in-range integer height.
 * - `terminal` : authenticated TERMINAL with a reconstructed result.
 * - `error`    : authenticated structured ERROR (wire-only fields discarded).
 * - `protocol` : a known message whose payload is malformed, oversized,
 *                circular, or unmeasurable. The capture rejects with
 *                `WIDGET_PROTOCOL_ERROR`.
 */
import type { BuyerApprovalResult, BuyerApprovalStatus } from "../types.js";
import {
  MARKER,
  MAX_MESSAGE_BYTES,
  MAX_RESIZE_HEIGHT,
  MIN_RESIZE_HEIGHT,
  PAYMENT_INTENT_ID_LENGTH,
  PAYMENT_INTENT_ID_RE,
  PROTOCOL_VERSION,
} from "./messages.js";

export type ParsedWidgetMessage =
  | { kind: "ignore" }
  | { kind: "protocol" }
  | { kind: "ready" }
  | { kind: "resize"; height: number }
  | { kind: "terminal"; result: BuyerApprovalResult }
  | { kind: "error" };

const IGNORE: ParsedWidgetMessage = { kind: "ignore" };
const PROTOCOL: ParsedWidgetMessage = { kind: "protocol" };
const READY: ParsedWidgetMessage = { kind: "ready" };

const KNOWN_TYPES = new Set(["READY", "RESIZE", "TERMINAL", "ERROR"]);
const TERMINAL_STATUSES: ReadonlySet<string> = new Set<BuyerApprovalStatus>([
  "CONFIRMED",
  "REJECTED",
  "EXPIRED",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isEmptyObject(v: unknown): boolean {
  return isPlainObject(v) && Object.keys(v).length === 0;
}

/** Measure the serialized byte length. Returns null if circular/unmeasurable. */
function serializedByteLength(value: unknown): number | null {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return null;
  }
  if (typeof serialized !== "string") {
    return null;
  }
  return new TextEncoder().encode(serialized).length;
}

function isPaymentIntentId(v: unknown): v is string {
  return typeof v === "string" && v.length === PAYMENT_INTENT_ID_LENGTH && PAYMENT_INTENT_ID_RE.test(v);
}

function isPaymentIntentVersion(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1;
}

function isResizeHeight(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= MIN_RESIZE_HEIGHT &&
    v <= MAX_RESIZE_HEIGHT
  );
}

/**
 * Parse one message that already passed browser-channel authentication.
 *
 * @param data           the raw `event.data`
 * @param activeInstance the mount instance id for the active capture
 */
export function parseWidgetMessage(data: unknown, activeInstance: string): ParsedWidgetMessage {
  // ── Envelope identity. Any failure is ignored, not a protocol error. ──
  if (!isPlainObject(data)) {
    return IGNORE;
  }
  if (data.marker !== MARKER || data.version !== PROTOCOL_VERSION) {
    return IGNORE;
  }
  if (typeof data.instanceId !== "string" || data.instanceId !== activeInstance) {
    return IGNORE;
  }
  if (typeof data.type !== "string" || !KNOWN_TYPES.has(data.type)) {
    return IGNORE;
  }

  // ── Serialized-size ceiling. Circular/unmeasurable/oversized is malformed. ──
  const bytes = serializedByteLength(data);
  if (bytes === null || bytes > MAX_MESSAGE_BYTES) {
    return PROTOCOL;
  }

  // ── Known schema validation with field-by-field reconstruction. ──
  const payload = data.payload;
  switch (data.type) {
    case "READY": {
      // Payload must be absent or an empty object.
      if (payload !== undefined && !isEmptyObject(payload)) {
        return PROTOCOL;
      }
      return READY;
    }
    case "RESIZE": {
      if (!isPlainObject(payload) || !isResizeHeight(payload.height)) {
        return PROTOCOL;
      }
      return { kind: "resize", height: payload.height };
    }
    case "TERMINAL": {
      if (!isPlainObject(payload)) {
        return PROTOCOL;
      }
      const { status, paymentIntentId, paymentIntentVersion } = payload;
      if (typeof status !== "string" || !TERMINAL_STATUSES.has(status)) {
        return PROTOCOL;
      }
      if (!isPaymentIntentId(paymentIntentId) || !isPaymentIntentVersion(paymentIntentVersion)) {
        return PROTOCOL;
      }
      // Reconstruct exactly three fields so extra payload keys cannot escape.
      return {
        kind: "terminal",
        result: {
          status: status as BuyerApprovalStatus,
          paymentIntentId,
          paymentIntentVersion,
        },
      };
    }
    case "ERROR": {
      if (!isPlainObject(payload)) {
        return PROTOCOL;
      }
      if (payload.code !== "TECHNICAL" || payload.recoveryAction !== "RETURN_TO_MERCHANT") {
        return PROTOCOL;
      }
      if (payload.correlationId !== undefined && typeof payload.correlationId !== "string") {
        return PROTOCOL;
      }
      // Validate then discard all wire-only fields; map to WIDGET_ERROR upstream.
      return { kind: "error" };
    }
    /* c8 ignore next 2 -- unreachable: KNOWN_TYPES gates the switch */
    default:
      return IGNORE;
  }
}
