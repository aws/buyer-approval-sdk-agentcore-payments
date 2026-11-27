// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom

/**
 * Regression guard for the approval iframe's security attributes: the sandbox token set (exact), the
 * no-referrer policy and the title. A change to any of them must be deliberate and reviewed.
 */
import { describe, expect, test } from "vitest";
import { APPROVAL_IFRAME_SANDBOX, createApprovalIframe } from "../internal/frame.js";

const EXPECTED_SANDBOX = ["allow-popups", "allow-popups-to-escape-sandbox", "allow-same-origin", "allow-scripts"];
/** The sandbox tokens as set (jsdom has no `iframe.sandbox` DOMTokenList, so read the attribute). */
const tokens = (iframe: HTMLIFrameElement): string[] => (iframe.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean);

describe("createApprovalIframe", () => {
  test("sandboxes the iframe with exactly the tokens the widget needs", () => {
    const iframe = createApprovalIframe(document);
    expect(iframe.hasAttribute("sandbox")).toBe(true);
    expect(tokens(iframe).sort()).toStrictEqual(EXPECTED_SANDBOX);
    expect(APPROVAL_IFRAME_SANDBOX.split(" ").sort()).toStrictEqual(EXPECTED_SANDBOX);
  });

  test.each([
    "allow-top-navigation",
    "allow-top-navigation-by-user-activation",
    "allow-top-navigation-to-custom-protocols",
    "allow-forms",
    "allow-modals",
    "allow-downloads",
    "allow-storage-access-by-user-activation",
  ])("does not grant %s", (token) => {
    expect(tokens(createApprovalIframe(document))).not.toContain(token);
  });

  test("keeps the no-referrer policy and the accessible title, and sets no src", () => {
    const iframe = createApprovalIframe(document);
    expect(iframe.referrerPolicy).toBe("no-referrer");
    expect(iframe.title).toBe("Payment approval");
    expect(iframe.hasAttribute("src")).toBe(false);
  });
});
