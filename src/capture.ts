// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Capture coordinator: the single public entry point.
 *
 * Enforces ordering, the readiness timeout, first settlement, abort, container
 * removal, and error mapping. Validates every input before claiming the
 * container or mutating the DOM, installs all listeners before navigation,
 * sends exactly one INIT after the first iframe load, and tears down every
 * SDK-owned resource exactly once on the first terminal outcome or failure.
 *
 * The SDK calls no AgentCore API. It does not rebuild the opaque approval URL;
 * it only moves the session-token fragment out of the iframe `src` and into
 * the INIT message, which is posted to the admitted widget origin only.
 */
import { BuyerApprovalError } from "./errors.js";
import { assertValidContainer, claimContainer, releaseContainer } from "./internal/container.js";
import { createApprovalIframe, generateInstanceId } from "./internal/frame.js";
import { admitApprovalUrl, separateSessionToken } from "./internal/url.js";
import { createInitMessage, isDisplayLocale, READINESS_TIMEOUT_MS } from "./protocol/messages.js";
import { parseWidgetMessage } from "./protocol/parser.js";
import type { BuyerApprovalResult, CaptureBuyerApprovalOptions } from "./types.js";

/** Build a platform-standard `AbortError`. */
function makeAbortError(signal?: AbortSignal): unknown {
  // Prefer the signal's own reason (standard DOMException AbortError).
  if (signal && signal.aborted && signal.reason !== undefined) {
    return signal.reason;
  }
  try {
    return new DOMException("The operation was aborted.", "AbortError");
  } catch {
    /* c8 ignore next 4 -- fallback for runtimes without DOMException */
    const err = new Error("The operation was aborted.");
    err.name = "AbortError";
    return err;
  }
}

function hasBrowserEnvironment(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof MutationObserver !== "undefined" &&
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  );
}

function isAbortSignalLike(v: unknown): v is AbortSignal {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as AbortSignal).aborted === "boolean" &&
    typeof (v as AbortSignal).addEventListener === "function"
  );
}

/**
 * Validate an opaque Buyer Approval URL, mount the AgentCore-hosted widget in
 * `container`, authenticate the widget's messages, and resolve with the buyer's
 * terminal approval result.
 *
 * Resolves `CONFIRMED`, `REJECTED`, and `EXPIRED`. Rejects technical failures
 * with `BuyerApprovalError`, and caller abort or container removal with a
 * platform-standard `AbortError`.
 */
export function captureBuyerApproval(
  options: CaptureBuyerApprovalOptions,
): Promise<BuyerApprovalResult> {
  return new Promise<BuyerApprovalResult>((resolve, reject) => {
    // ── 1. Browser environment. ──
    if (!hasBrowserEnvironment()) {
      reject(new BuyerApprovalError("INVALID_ARGUMENT"));
      return;
    }

    // ── 2. Options object. ──
    if (typeof options !== "object" || options === null) {
      reject(new BuyerApprovalError("INVALID_ARGUMENT"));
      return;
    }
    const { container, buyerApprovalUrl, signal, locale } = options;

    // ── 3. Signal type, and the optional display locale (a BCP 47 tag). ──
    if (signal !== undefined && !isAbortSignalLike(signal)) {
      reject(new BuyerApprovalError("INVALID_ARGUMENT"));
      return;
    }
    if (locale !== undefined && !isDisplayLocale(locale)) {
      reject(new BuyerApprovalError("INVALID_ARGUMENT"));
      return;
    }

    // ── 4. URL admission (before container claim or any DOM mutation). ──
    if (typeof buyerApprovalUrl !== "string") {
      reject(new BuyerApprovalError("INVALID_ARGUMENT"));
      return;
    }
    let admittedOrigin: string;
    try {
      admittedOrigin = admitApprovalUrl(buyerApprovalUrl).origin;
    } catch (err) {
      reject(err);
      return;
    }
    // The iframe src never carries the token; INIT delivers it to the widget.
    const { frameUrl, token: sessionToken } = separateSessionToken(buyerApprovalUrl);

    // ── 5. Container preflight. ──
    try {
      assertValidContainer(container);
    } catch (err) {
      reject(err);
      return;
    }

    // ── 6. Pre-aborted signal (before claim / iframe creation). ──
    if (signal?.aborted) {
      reject(makeAbortError(signal));
      return;
    }

    // ── 7. Claim the container. ──
    try {
      claimContainer(container);
    } catch (err) {
      reject(err);
      return;
    }

    // ── From here the capture owns resources and must settle exactly once. ──
    // `instanceId` and `iframe` are assigned inside the guarded setup region
    // below so that a synchronous failure during acquisition still runs
    // cleanup() and releases the container claim.
    let instanceId = "";
    let iframe: HTMLIFrameElement | undefined;

    let settled = false;
    let readinessTimer: ReturnType<typeof setTimeout> | undefined;
    let initSent = false;
    let observer: MutationObserver | undefined;

    const onMessage = (event: MessageEvent): void => handleMessage(event);
    const onLoad = (): void => handleLoad();
    const onLoadError = (): void => settleReject(new BuyerApprovalError("WIDGET_LOAD_FAILED"));
    const onAbort = (): void => settleReject(makeAbortError(signal));

    function cleanup(): void {
      // Each step is isolated so one failure cannot block the others, and is
      // null-safe because setup may have thrown before a resource was acquired.
      try {
        observer?.disconnect();
      } catch {
        /* ignore */
      }
      try {
        if (readinessTimer !== undefined) {
          clearTimeout(readinessTimer);
        }
      } catch {
        /* ignore */
      }
      try {
        window.removeEventListener("message", onMessage);
      } catch {
        /* ignore */
      }
      try {
        iframe?.removeEventListener("load", onLoad);
        iframe?.removeEventListener("error", onLoadError);
      } catch {
        /* ignore */
      }
      try {
        signal?.removeEventListener("abort", onAbort);
      } catch {
        /* ignore */
      }
      try {
        iframe?.remove();
      } catch {
        /* ignore */
      }
      try {
        releaseContainer(container);
      } catch {
        /* ignore */
      }
    }

    function settleResolve(result: BuyerApprovalResult): void {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    }

    function settleReject(error: unknown): void {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    }

    function handleLoad(): void {
      if (settled || initSent) {
        return;
      }
      initSent = true;
      // Post exactly one INIT to the admitted widget origin after first load.
      try {
        iframe?.contentWindow?.postMessage(createInitMessage(instanceId, sessionToken, locale), admittedOrigin);
      } catch {
        /* A failed INIT post leaves the readiness timer to reject on timeout. */
      }
    }

    function handleMessage(event: MessageEvent): void {
      if (settled) {
        return;
      }
      // Browser-channel authentication precedes any payload inspection.
      if (event.source !== iframe?.contentWindow) {
        return;
      }
      if (event.origin !== admittedOrigin) {
        return;
      }
      const parsed = parseWidgetMessage(event.data, instanceId);
      switch (parsed.kind) {
        case "ignore":
          return;
        case "protocol":
          settleReject(new BuyerApprovalError("WIDGET_PROTOCOL_ERROR"));
          return;
        case "ready":
          if (readinessTimer !== undefined) {
            clearTimeout(readinessTimer);
            readinessTimer = undefined;
          }
          return;
        case "resize":
          try {
            if (iframe) {
              iframe.style.height = `${parsed.height}px`;
            }
          } catch {
            /* ignore cosmetic failure */
          }
          return;
        case "terminal":
          settleResolve(parsed.result);
          return;
        case "error":
          settleReject(new BuyerApprovalError("WIDGET_ERROR"));
          return;
      }
    }

    // ── Guarded acquisition and setup. Any synchronous throw after the
    // container was claimed must release the claim and remove any resource
    // already installed, then reject exactly once. ──
    try {
      // 7b. Generate the private per-mount instance id and create the iframe.
      instanceId = generateInstanceId();
      iframe = createApprovalIframe(document);

      // 8. Install listeners before navigation.
      window.addEventListener("message", onMessage);
      iframe.addEventListener("load", onLoad);
      iframe.addEventListener("error", onLoadError);
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      // Observe removal of the merchant container from the document.
      observer = new MutationObserver(() => {
        if (!settled && !container.isConnected) {
          settleReject(makeAbortError(signal));
        }
      });
      const root = container.ownerDocument?.documentElement;
      if (root) {
        observer.observe(root, { childList: true, subtree: true });
      }

      // 9. Start the readiness timer.
      readinessTimer = setTimeout(() => {
        settleReject(new BuyerApprovalError("WIDGET_LOAD_FAILED"));
      }, READINESS_TIMEOUT_MS);

      // 10. Assign the token-free URL while the iframe is still detached (this does
      // not navigate), then append it. Navigation — and a single load event for
      // the widget document — begins at insertion. Assigning src before append
      // avoids the initial about:blank load that a freshly-inserted iframe
      // otherwise fires: that load's window is same-origin as the parent, and
      // consuming it would spend the one-shot INIT on the wrong document and
      // never hand off to the real widget. Listeners are already installed, so
      // the "listeners before navigation" guarantee is preserved.
      iframe.src = frameUrl;
      container.appendChild(iframe);
    } catch (err) {
      // Setup failed after the container was claimed: tear everything down and
      // release the claim so the container is not permanently bricked. A native
      // Error/DOMException thrown here is sanitized to a generic
      // BuyerApprovalError so no raw message or stack escapes to the caller
      // (preserves the BuyerApprovalError-only contract and SECURITY.md).
      settleReject(err instanceof BuyerApprovalError ? err : new BuyerApprovalError("WIDGET_LOAD_FAILED"));
    }
  });
}
