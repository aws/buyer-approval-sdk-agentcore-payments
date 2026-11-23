// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * The single error type thrown for every technical failure. Caller abort and
 * container removal use a platform-standard `AbortError` instead (see
 * `capture.ts`), never this class.
 *
 * Messages are generic and sanitized. They never contain the approval URL, its
 * query or fragment, PaymentIntent data, a widget payload, an attacker-supplied
 * origin, or private service details.
 */
import type { BuyerApprovalErrorCode } from "./types.js";

/** Generic, sanitized message for each stable error code. */
const MESSAGES: Record<BuyerApprovalErrorCode, string> = {
  INVALID_ARGUMENT: "Invalid argument.",
  INVALID_APPROVAL_URL: "Invalid approval URL.",
  CONTAINER_IN_USE: "The container already has an active capture.",
  WIDGET_LOAD_FAILED: "The approval widget did not become ready.",
  WIDGET_PROTOCOL_ERROR: "The approval widget sent a malformed message.",
  WIDGET_ERROR: "The approval widget reported a technical error.",
};

export class BuyerApprovalError extends Error {
  readonly code: BuyerApprovalErrorCode;

  constructor(code: BuyerApprovalErrorCode, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = "BuyerApprovalError";
    this.code = code;
    // Restore the prototype chain for instanceof across transpile targets.
    Object.setPrototypeOf(this, BuyerApprovalError.prototype);
  }
}
