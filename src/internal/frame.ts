// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Iframe and mount-identity helpers. All browser globals are read at call time,
 * never at module evaluation, to keep the package safe to import under SSR.
 */
import { INSTANCE_ID_RE } from "../protocol/messages.js";

/**
 * Generate a private per-mount instance id: 128 random bits encoded as 32
 * lowercase hexadecimal characters. Satisfies the widget's
 * `^[A-Za-z0-9_-]{8,128}$` constraint. Not a credential.
 */
export function generateInstanceId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  // Defensive: the fixed construction always matches, but fail closed if not.
  /* c8 ignore next 3 -- unreachable with a conforming crypto implementation */
  if (!INSTANCE_ID_RE.test(out)) {
    throw new Error("generated instance id failed validation");
  }
  return out;
}

/**
 * Create the approval iframe without a `src`. Sets an accessible title and a
 * no-referrer policy. The caller installs listeners, then appends the iframe
 * and assigns the opaque URL to `src` last.
 */
export function createApprovalIframe(doc: Document): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.title = "Payment approval";
  iframe.referrerPolicy = "no-referrer";
  iframe.style.border = "0";
  iframe.style.width = "100%";
  return iframe;
}
