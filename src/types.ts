// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Public P0 type surface for the Buyer Approval SDK.
 *
 * The SDK validates an opaque Buyer Approval URL, mounts the AgentCore-hosted
 * widget in a merchant-provided element, authenticates the widget's browser
 * messages, and resolves with the buyer's terminal approval result. These types
 * are the entire public data contract. They never carry an approval URL, a
 * capability, a session identifier, a browser binding, a connector, a payment
 * method, display data, PSP data, or any private payment-authorization grant.
 */

/** Terminal approval outcomes recorded by AgentCore. */
export type BuyerApprovalStatus = "CONFIRMED" | "REJECTED" | "EXPIRED";

/**
 * The complete result returned to the merchant page.
 *
 * `CONFIRMED` means AgentCore recorded buyer approval. It does not mean the
 * payment succeeded. The object contains exactly these three properties.
 */
export interface BuyerApprovalResult {
  status: BuyerApprovalStatus;
  paymentIntentId: string;
  paymentIntentVersion: number;
}

/**
 * Options for a single {@link captureBuyerApproval} call.
 *
 * `container` must be a connected `HTMLElement`. `buyerApprovalUrl` is treated
 * as an opaque, credential-bearing value and is never decoded, logged,
 * normalized, or reconstructed. `signal` optionally aborts the capture.
 */
export interface CaptureBuyerApprovalOptions {
  container: HTMLElement;
  buyerApprovalUrl: string;
  signal?: AbortSignal;
  /**
   * Language to show the approval in, as a BCP 47 tag such as `"de"`, `"pt-BR"` or `"zh-Hant-TW"`; typically
   * the language your page is in. The widget shows the closest language it is translated into, else the buyer's
   * browser language, else English. Omit it (not `""`) to use the buyer's browser language.
   *
   * Accepted shape: a 2-3 letter language followed by at most three script, region or variant subtags, at most
   * 35 characters, without `-u-`/`-x-` extensions. Anything else rejects with `INVALID_ARGUMENT`.
   */
  locale?: string;
}

/** Stable technical failure codes. Never buyer outcomes. */
export type BuyerApprovalErrorCode =
  | "INVALID_ARGUMENT"
  | "INVALID_APPROVAL_URL"
  | "CONTAINER_IN_USE"
  | "WIDGET_LOAD_FAILED"
  | "WIDGET_PROTOCOL_ERROR"
  | "WIDGET_ERROR";
