// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Opaque Buyer Approval URL admission.
 *
 * The SDK treats `buyerApprovalUrl` as an opaque, credential-bearing value. It
 * parses the string only to validate it and derive the expected widget origin.
 * It never decodes, reorders, appends to, logs, or reconstructs the value. Apart
 * from the URL parser's own whitespace pre-processing (trimming leading and
 * trailing spaces and controls, removing tabs and newlines), the one change it
 * makes is to move a session-token fragment out of the URL (see
 * `separateSessionToken`): the iframe `src` gets the characters before the `#`,
 * and the token travels in the INIT message instead, so the merchant page's DOM
 * never holds the credential.
 *
 * A URL is trusted only when its origin is exactly the public AgentCore
 * endpoint for an AWS Region, `https://bedrock-agentcore.<region>.amazonaws.com`,
 * the origin the hosted widget is served from. Many `amazonaws.com` hostnames
 * are customer-controlled (for example API Gateway or S3 endpoints), so the
 * host is matched exactly — the fixed service label, one AWS-region-shaped
 * label, and the fixed suffix — never as a wildcard. Callers cannot add trusted
 * origins. Tests use the loopback seam below, which is not exported from the
 * package entry point.
 */
import { BuyerApprovalError } from "../errors.js";

const MIN_URL_LENGTH = 1;
const MAX_URL_LENGTH = 4096;
const REQUIRED_PATH_PREFIX = "/payments/";

/**
 * A trusted widget host is exactly `bedrock-agentcore.<region>.amazonaws.com`:
 * this prefix, one AWS-region-shaped label, then this suffix.
 */
const WIDGET_HOST_PREFIX = "bedrock-agentcore.";
const WIDGET_HOST_SUFFIX = ".amazonaws.com";

/**
 * AWS region grammar: two letters, an area word, and a 1–2 digit ordinal
 * (e.g. `us-east-1`, `eu-west-2`, `ap-southeast-3`). Admitting any region of
 * this shape avoids an SDK release per new deployed region, while still
 * restricting the label to a single region-looking token (no dots).
 */
const AWS_REGION_RE = /^[a-z]{2}-[a-z]+-\d{1,2}$/;

/** Test-only loopback origins. Never populated in production, never exported. */
let testTrustedOrigins: readonly string[] = Object.freeze([]);

/** Internal test seam: add loopback origins for cross-origin unit tests. */
export function __setTestTrustedOrigins(origins: readonly string[]): void {
  testTrustedOrigins = Object.freeze([...origins]);
}

/** Internal test seam: clear loopback origins. */
export function __resetTestTrustedOrigins(): void {
  testTrustedOrigins = Object.freeze([]);
}

/**
 * True when `parsed` is a trusted widget origin. A production origin must be an
 * exact `https://bedrock-agentcore.<region>.amazonaws.com` with no non-default
 * port and an AWS-region-shaped region label. An explicit `:443` is accepted
 * because WHATWG `URL` canonicalizes it to the empty (default) port. The
 * test-only loopback seam admits whole origins by exact match and is empty in
 * production.
 */
function isTrustedWidgetOrigin(parsed: URL): boolean {
  // Test-only loopback seam: exact whole-origin match (never set in prod).
  if (testTrustedOrigins.includes(parsed.origin)) {
    return true;
  }
  // Production: exact structured match on the public AgentCore endpoint.
  if (parsed.port !== "") {
    return false; // reject non-default ports (URL canonicalizes :443 to "")
  }
  const host = parsed.hostname; // URL lowercases the hostname and omits the port
  if (!host.startsWith(WIDGET_HOST_PREFIX) || !host.endsWith(WIDGET_HOST_SUFFIX)) {
    return false;
  }
  // The region label sits between the prefix and suffix; the region grammar
  // admits no dots, so no extra or injected labels survive this check.
  const region = host.slice(WIDGET_HOST_PREFIX.length, host.length - WIDGET_HOST_SUFFIX.length);
  return AWS_REGION_RE.test(region);
}

/** Fragment parameter that carries the session token. */
const TOKEN_PARAM_NAME = "token";

/** The widget's modeled session-token length bounds (BuyerApprovalToken). */
const MIN_TOKEN_LENGTH = 32;
const MAX_TOKEN_LENGTH = 512;

/** The iframe URL and, when it was moved out of the fragment, the session token. */
export interface SeparatedApprovalUrl {
  /** The original characters before the token fragment, or the whole URL. */
  readonly frameUrl: string;
  readonly token?: string;
}

/**
 * The URL parser's own input pre-processing (WHATWG URL): strip leading and
 * trailing C0 controls and spaces, and remove every tab, LF and CR. Applying it
 * first means the token is taken from the same characters `admitApprovalUrl`
 * validated, so a pasted URL with a trailing newline yields the clean token, as
 * it did when the browser parsed the fragment from the iframe `src`.
 */
function preprocessUrlInput(raw: string): string {
  // Trim with index scans rather than an end-anchored regex, which backtracks quadratically on a long run
  // of C0 controls or spaces that is not at the end of the input.
  let start = 0;
  let end = raw.length;
  while (start < end && raw.charCodeAt(start) <= 0x20) {
    start++;
  }
  while (end > start && raw.charCodeAt(end - 1) <= 0x20) {
    end--;
  }
  return raw.slice(start, end).replace(/[\t\n\r]/g, "");
}

/**
 * Move the session token out of an admitted approval URL. Only a fragment that
 * is exactly one percent-encoded token parameter within the modeled length is
 * moved; any other fragment (or none) leaves the URL whole, and the widget then
 * reads it as it did before the token moved to INIT. The returned `frameUrl` is
 * a prefix of the input after the URL parser's whitespace pre-processing, never
 * a rebuilt URL.
 */
export function separateSessionToken(raw: string): SeparatedApprovalUrl {
  const input = preprocessUrlInput(raw);
  const hashIndex = input.indexOf("#");
  if (hashIndex === -1) {
    return { frameUrl: input };
  }
  const fragment = input.slice(hashIndex + 1);
  const eqIndex = fragment.indexOf("=");
  if (eqIndex === -1 || fragment.slice(0, eqIndex) !== TOKEN_PARAM_NAME || fragment.includes("&")) {
    return { frameUrl: input };
  }
  let token: string;
  try {
    token = decodeURIComponent(fragment.slice(eqIndex + 1));
  } catch {
    return { frameUrl: input };
  }
  if (token.length < MIN_TOKEN_LENGTH || token.length > MAX_TOKEN_LENGTH) {
    return { frameUrl: input };
  }
  return { frameUrl: input.slice(0, hashIndex), token };
}

/** The admitted widget origin derived from a validated approval URL. */
export interface AdmittedUrl {
  /** The exact origin to use as the postMessage target and `event.origin`. */
  readonly origin: string;
}

function invalidUrl(): never {
  // Generic message only. The submitted URL is never included.
  throw new BuyerApprovalError("INVALID_APPROVAL_URL");
}

/**
 * Validate the opaque approval URL and derive its origin. Throws
 * `BuyerApprovalError("INVALID_APPROVAL_URL")` with sanitized text on any
 * failure. Does not mutate or reconstruct the input.
 */
export function admitApprovalUrl(raw: string): AdmittedUrl {
  if (raw.length < MIN_URL_LENGTH || raw.length > MAX_URL_LENGTH) {
    invalidUrl();
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    invalidUrl();
  }

  if (parsed.protocol !== "https:") {
    invalidUrl();
  }
  if (parsed.username !== "" || parsed.password !== "") {
    invalidUrl();
  }
  if (!isTrustedWidgetOrigin(parsed)) {
    invalidUrl();
  }
  if (!parsed.pathname.startsWith(REQUIRED_PATH_PREFIX)) {
    invalidUrl();
  }

  return { origin: parsed.origin };
}
