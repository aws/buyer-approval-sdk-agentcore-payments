// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Shared parent/widget protocol constants and the INIT message the SDK sends.
 *
 * These values are an independent copy of the contract implemented by the
 * hosted Buyer Approval widget. The SDK never imports the widget application at
 * runtime; matching fixtures and a conformance test against the widget's
 * protocol source keep the two copies from drifting.
 */

/** Envelope marker shared by every parent/widget message. */
export const MARKER = "AGENTCORE_BUYER_APPROVAL" as const;

/** Protocol version. P0 supports exactly `1.0`. */
export const PROTOCOL_VERSION = "1.0" as const;

/** Shared RESIZE height bounds (inclusive). Mirrors the widget sender clamp. */
export const MIN_RESIZE_HEIGHT = 1;
export const MAX_RESIZE_HEIGHT = 4096;

/** The widget must send an authenticated READY within this window after the
 * capture mounts the iframe (the timer starts at mount, before navigation). */
export const READINESS_TIMEOUT_MS = 30_000;

/** Serialized-size ceiling for an authenticated widget message (16 KiB). */
export const MAX_MESSAGE_BYTES = 16 * 1024;

/**
 * A terminal PaymentIntent id is exactly 30 characters: the literal
 * `payment-intent-` prefix (15 chars) followed by 15 `[0-9a-zA-Z-]` chars.
 */
export const PAYMENT_INTENT_ID_LENGTH = 30;
export const PAYMENT_INTENT_ID_RE = /^payment-intent-[0-9a-zA-Z-]{15}$/;

/**
 * The private per-mount instance id. 32 lowercase hex characters, which
 * satisfies the widget's `^[A-Za-z0-9_-]{8,128}$` constraint. Used only to
 * isolate one capture from stale or unrelated messages. Never a credential and
 * never placed in the URL or public API.
 */
export const INSTANCE_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * INIT payload: the session token moved out of the approval URL (absent when
 * the URL carried no movable token fragment; the widget then reads the URL as
 * before), and the merchant's requested display `locale` when one was given.
 * Both members are additive, so the protocol version stays `1.0`.
 */
export type BuyerApprovalInitPayload = { token?: string; locale?: string };

/**
 * A BCP 47 language tag the widget accepts in INIT: "de", "pt-BR", "zh-Hant-TW". Kept identical to the
 * widget's LOCALE_RE (conformance.spec.ts); not part of the public API.
 */
export const LOCALE_RE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8}){0,3}$/;

/** Whether `value` is a display locale the widget accepts (BCP 47 shape, at most 35 characters). */
export function isDisplayLocale(value: unknown): value is string {
  return typeof value === "string" && value.length <= 35 && LOCALE_RE.test(value);
}

/** The exact INIT message the SDK posts to the admitted widget origin. */
export interface BuyerApprovalInitMessage {
  marker: typeof MARKER;
  version: typeof PROTOCOL_VERSION;
  instanceId: string;
  type: "INIT";
  payload: BuyerApprovalInitPayload;
}

/** Build the single INIT message for a mount instance. */
export function createInitMessage(instanceId: string, token?: string, locale?: string): BuyerApprovalInitMessage {
  const payload: BuyerApprovalInitPayload = {};
  if (token !== undefined) {
    payload.token = token;
  }
  if (locale !== undefined) {
    payload.locale = locale;
  }
  return {
    marker: MARKER,
    version: PROTOCOL_VERSION,
    instanceId,
    type: "INIT",
    payload,
  };
}
