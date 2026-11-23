// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * `@aws/buyer-approval-sdk-agentcore-payments`
 *
 * The parent-page Buyer Approval SDK. Validates an opaque, AgentCore-hosted
 * Buyer Approval URL, mounts the hosted widget in a merchant element,
 * authenticates the widget's browser messages, and resolves with the buyer's
 * terminal approval result.
 *
 * This entry point exposes exactly the P0 surface: the three result/options
 * types, the error code union, the `BuyerApprovalError` class, and the
 * `captureBuyerApproval` function. Nothing else is public.
 */
export type {
  BuyerApprovalStatus,
  BuyerApprovalResult,
  CaptureBuyerApprovalOptions,
  BuyerApprovalErrorCode,
} from "./types.js";

export { BuyerApprovalError } from "./errors.js";
export { captureBuyerApproval } from "./capture.js";
