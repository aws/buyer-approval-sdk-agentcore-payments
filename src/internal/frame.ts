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
 * The approval iframe's `sandbox` tokens: exactly what the AWS-hosted widget needs.
 *
 * - `allow-scripts`: the widget is a script application (it also runs the AWS WAF challenge).
 * - `allow-same-origin`: the widget keeps its own origin, so its same-origin API calls work and the SDK can
 *   authenticate its messages by `event.origin`. Safe together with `allow-scripts` here because the SDK
 *   only frames `https://bedrock-agentcore.<region>.amazonaws.com`, which is never the merchant page's
 *   origin, so the framed document cannot reach the parent to lift its own sandbox.
 * - `allow-popups`, `allow-popups-to-escape-sandbox`: the service terms link opens in a new tab
 *   (`rel="noopener noreferrer"`); without escaping, that AWS page would inherit this sandbox.
 *
 * Not granted: top-level navigation (the frame cannot replace the merchant's page), forms, modals,
 * downloads, pointer lock, presentation, orientation lock, and storage access.
 */
export const APPROVAL_IFRAME_SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";

/**
 * Create the approval iframe without a `src`. Sets an accessible title, a
 * no-referrer policy and the sandbox. The caller installs listeners, assigns
 * the opaque URL to `src`, and appends the iframe last, so the sandbox is in
 * place before the first navigation.
 */
export function createApprovalIframe(doc: Document): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.setAttribute("sandbox", APPROVAL_IFRAME_SANDBOX);
  iframe.title = "Payment approval";
  iframe.referrerPolicy = "no-referrer";
  iframe.style.border = "0";
  iframe.style.width = "100%";
  return iframe;
}
