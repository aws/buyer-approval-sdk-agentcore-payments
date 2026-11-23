// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Container preflight validation and single-capture claim.
 *
 * One active capture claims a container at a time. A second capture on the same
 * container rejects with `CONTAINER_IN_USE`. The SDK appends and later removes
 * only its own iframe; it never deletes merchant-owned children.
 */
import { BuyerApprovalError } from "../errors.js";

/** Module-private registry of containers with an active capture. */
const claimed = new WeakSet<HTMLElement>();

const ELEMENT_NODE = 1;

/**
 * True when the value behaves like a connected element. Checked at call time
 * (never at module evaluation) so the package stays safe to import under SSR.
 * Uses structural checks instead of a cross-realm `instanceof HTMLElement`.
 */
function isConnectedElement(value: unknown): value is HTMLElement {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const node = value as { nodeType?: unknown; isConnected?: unknown };
  return node.nodeType === ELEMENT_NODE && node.isConnected === true;
}

/**
 * Validate `container` is a connected `HTMLElement`. Throws
 * `BuyerApprovalError("INVALID_ARGUMENT")` otherwise. Performs no DOM mutation.
 */
export function assertValidContainer(container: unknown): asserts container is HTMLElement {
  if (!isConnectedElement(container)) {
    throw new BuyerApprovalError("INVALID_ARGUMENT");
  }
}

/**
 * Claim the container for a capture. Throws `BuyerApprovalError("CONTAINER_IN_USE")`
 * without disturbing the existing capture if it is already claimed.
 */
export function claimContainer(container: HTMLElement): void {
  if (claimed.has(container)) {
    throw new BuyerApprovalError("CONTAINER_IN_USE");
  }
  claimed.add(container);
}

/** Release the container claim. Idempotent. */
export function releaseContainer(container: HTMLElement): void {
  claimed.delete(container);
}
