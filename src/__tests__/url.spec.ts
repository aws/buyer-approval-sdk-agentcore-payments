// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, test } from "vitest";
import { BuyerApprovalError } from "../errors.js";
import {
  __resetTestTrustedOrigins,
  __setTestTrustedOrigins,
  admitApprovalUrl,
  separateSessionToken,
} from "../internal/url.js";

const APPROVED = "https://bedrock-agentcore.us-west-2.amazonaws.com";
const EAST = "https://bedrock-agentcore.us-east-1.amazonaws.com";
const FRANKFURT = "https://bedrock-agentcore.eu-central-1.amazonaws.com";

function expectInvalid(raw: string): void {
  let thrown: unknown;
  try {
    admitApprovalUrl(raw);
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(BuyerApprovalError);
  expect((thrown as BuyerApprovalError).code).toBe("INVALID_APPROVAL_URL");
  // The sanitized error is always the generic message.
  expect((thrown as BuyerApprovalError).message).toBe("Invalid approval URL.");
}

afterEach(() => {
  __resetTestTrustedOrigins();
});

describe("admitApprovalUrl - accepted", () => {
  test("admits each build-time approved origin under /payments/", () => {
    for (const origin of [APPROVED, EAST, FRANKFURT]) {
      const url = `${origin}/payments/buyer-approval/sessions/${"a".repeat(32)}`;
      expect(admitApprovalUrl(url).origin).toBe(origin);
    }
  });

  test("admits the public AgentCore endpoint for any AWS-region-shaped region", () => {
    for (const region of ["us-east-1", "us-west-2", "eu-west-2", "eu-central-1", "ap-southeast-3"]) {
      const origin = `https://bedrock-agentcore.${region}.amazonaws.com`;
      const url = `${origin}/payments/x`;
      expect(admitApprovalUrl(url).origin).toBe(origin);
    }
  });

  test("derives the exact origin and preserves query and fragment opaquely", () => {
    const url = `${APPROVED}/payments/x/y?b=2&a=1&dup=1&dup=2#token=${encodeURIComponent("t".repeat(40))}`;
    const admitted = admitApprovalUrl(url);
    expect(admitted.origin).toBe(APPROVED);
    // admitApprovalUrl only returns the origin; it must not surface a rebuilt URL.
    expect(Object.keys(admitted)).toEqual(["origin"]);
  });

  test("admits an explicit default :443 port (canonicalized to the default)", () => {
    const url = `https://bedrock-agentcore.us-east-1.amazonaws.com:443/payments/x`;
    expect(admitApprovalUrl(url).origin).toBe(EAST);
  });

  test("admits a loopback origin only through the private test seam", () => {
    const loopback = "https://127.0.0.1:4443";
    expectInvalid(`${loopback}/payments/x`);
    __setTestTrustedOrigins([loopback]);
    expect(admitApprovalUrl(`${loopback}/payments/x`).origin).toBe(loopback);
  });
});

describe("admitApprovalUrl - length bounds", () => {
  test("rejects length 0", () => {
    expectInvalid("");
  });

  test("admits length 1 boundary (as a parse failure path, still generic)", () => {
    // A single character is within the length window but not a valid absolute URL.
    expectInvalid("a");
  });

  test("admits a URL of exactly 4096 characters and rejects 4097", () => {
    const base = `${APPROVED}/payments/x?p=`;
    const pad4096 = "q".repeat(4096 - base.length);
    const url4096 = base + pad4096;
    expect(url4096.length).toBe(4096);
    expect(admitApprovalUrl(url4096).origin).toBe(APPROVED);

    const url4097 = base + "q".repeat(4097 - base.length);
    expect(url4097.length).toBe(4097);
    expectInvalid(url4097);
  });
});

describe("admitApprovalUrl - rejected", () => {
  test("rejects non-HTTPS schemes", () => {
    expectInvalid(`http://bedrock-agentcore.us-west-2.amazonaws.com/payments/x`);
    expectInvalid(`ftp://bedrock-agentcore.us-west-2.amazonaws.com/payments/x`);
    expectInvalid(`javascript:alert(1)//payments/x`);
  });

  test("rejects embedded credentials", () => {
    expectInvalid(`https://user:pass@bedrock-agentcore.us-west-2.amazonaws.com/payments/x`);
    expectInvalid(`https://user@bedrock-agentcore.us-west-2.amazonaws.com/payments/x`);
  });

  test("rejects unknown origins", () => {
    expectInvalid(`https://example.com/payments/x`);
    expectInvalid(`https://bedrock-agentcore.us-west-2.amazonaws.com.cn/payments/x`);
  });

  test("rejects other services and customer-controlled hosts under amazonaws.com", () => {
    for (const host of [
      "bedrock-agentcore-control.us-east-1.amazonaws.com",
      "bedrock-agentcore-fips.us-east-1.amazonaws.com",
      "bedrock-runtime.us-east-1.amazonaws.com",
      "abc123.execute-api.us-east-1.amazonaws.com",
      "my-bucket.s3.us-east-1.amazonaws.com",
      "xbedrock-agentcore.us-east-1.amazonaws.com",
    ]) {
      expectInvalid(`https://${host}/payments/x`);
    }
  });

  test("rejects region labels that are not AWS-region-shaped", () => {
    for (const region of ["us-west", "uswest-2", "us-west-2a", "us-west-", "us--2", "123", "us-gov-west-1"]) {
      expectInvalid(`https://bedrock-agentcore.${region}.amazonaws.com/payments/x`);
    }
  });

  test("rejects extra or missing labels around the region", () => {
    // No region, an injected label before the region, and an injected label after it.
    expectInvalid(`https://bedrock-agentcore.amazonaws.com/payments/x`);
    expectInvalid(`https://bedrock-agentcore.evil.us-east-1.amazonaws.com/payments/x`);
    expectInvalid(`https://bedrock-agentcore.us-east-1.evil.amazonaws.com/payments/x`);
    expectInvalid(`https://evil.bedrock-agentcore.us-east-1.amazonaws.com/payments/x`);
  });

  test("rejects custom unapproved ports on an approved host", () => {
    expectInvalid(`https://bedrock-agentcore.us-west-2.amazonaws.com:8443/payments/x`);
  });

  test("rejects hostile lookalike hosts", () => {
    expectInvalid(`https://bedrock-agentcore.us-west-2.amazonaws.com.evil.com/payments/x`);
    expectInvalid(`https://evil.com/bedrock-agentcore.us-west-2.amazonaws.com/payments/x`);
    expectInvalid(`https://bedrock-agentcore.us-west-2.amazonaws.com@evil.com/payments/x`);
  });

  test("rejects paths outside /payments/", () => {
    expectInvalid(`${APPROVED}/other/x`);
    expectInvalid(`${APPROVED}/paymentsX`);
    expectInvalid(`${APPROVED}/`);
    expectInvalid(`${APPROVED}`);
  });

  test("rejects malformed URLs", () => {
    expectInvalid("not a url");
    expectInvalid("/payments/relative");
    expectInvalid("://missing-scheme/payments/x");
  });

  test("rejection never echoes the submitted URL, its query, or its fragment", () => {
    const hostile =
      "https://evil.example/payments/x?token=SUPERSECRETTOKEN0000#frag=ANOTHERSECRET1111";
    let thrown: unknown;
    try {
      admitApprovalUrl(hostile);
    } catch (e) {
      thrown = e;
    }
    const err = thrown as BuyerApprovalError;
    const haystack = `${err.name} ${err.message} ${err.stack ?? ""}`;
    expect(haystack).not.toContain("SUPERSECRETTOKEN0000");
    expect(haystack).not.toContain("ANOTHERSECRET1111");
    expect(haystack).not.toContain("evil.example");
  });
});

describe("separateSessionToken", () => {
  const BASE = `${APPROVED}/payments/buyer-approval/sessions/${"a".repeat(32)}?q=1`;
  const TOKEN = "t".repeat(40);

  test("moves a single token fragment out and keeps the original prefix", () => {
    expect(separateSessionToken(`${BASE}#token=${TOKEN}`)).toEqual({ frameUrl: BASE, token: TOKEN });
  });

  test("percent-decodes the token", () => {
    const raw = `${"t".repeat(36)}+/=~`;
    expect(separateSessionToken(`${BASE}#token=${encodeURIComponent(raw)}`)).toEqual({ frameUrl: BASE, token: raw });
  });

  test.each([
    ["a trailing newline", `${BASE}#token=${TOKEN}\n`],
    ["a trailing space", `${BASE}#token=${TOKEN} `],
    ["a trailing CRLF", `${BASE}#token=${TOKEN}\r\n`],
    ["leading whitespace", ` \t${BASE}#token=${TOKEN}`],
    ["an embedded tab", `${BASE}#token=${TOKEN.slice(0, 20)}\t${TOKEN.slice(20)}`],
  ])("takes the clean token from a URL with %s, as the URL parser does", (_label, raw) => {
    expect(separateSessionToken(raw)).toEqual({ frameUrl: BASE, token: TOKEN });
  });

  test("trims every C0 control and space at both ends, as the URL parser does", () => {
    for (let code = 0; code <= 0x20; code++) {
      const c = String.fromCharCode(code);
      expect(separateSessionToken(`${c}${c}${BASE}#token=${TOKEN}${c}${c}`)).toEqual({ frameUrl: BASE, token: TOKEN });
    }
    // U+0021 and above are not trimmed.
    expect(separateSessionToken(`${BASE}!`).frameUrl).toBe(`${BASE}!`);
  });

  test("trims a long run of controls in linear time", () => {
    const run = "\u0000".repeat(200_000);
    const started = performance.now();
    expect(separateSessionToken(`${run}x${run}`).frameUrl).toBe("x");
    expect(separateSessionToken(`x${run}y`).frameUrl).toBe(`x${run}y`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("accepts the modeled length bounds exactly", () => {
    expect(separateSessionToken(`${BASE}#token=${"t".repeat(32)}`).token).toBe("t".repeat(32));
    expect(separateSessionToken(`${BASE}#token=${"t".repeat(512)}`).token).toBe("t".repeat(512));
  });

  test.each([
    ["no fragment", BASE],
    ["an empty fragment", `${BASE}#`],
    ["a fragment without a value", `${BASE}#token`],
    ["another parameter", `${BASE}#session=${TOKEN}`],
    ["extra parameters", `${BASE}#token=${TOKEN}&next=1`],
    ["a too-short token", `${BASE}#token=${"t".repeat(31)}`],
    ["a too-long token", `${BASE}#token=${"t".repeat(513)}`],
    ["malformed percent-encoding", `${BASE}#token=${TOKEN}%E0%A4%A`],
  ])("leaves the URL whole for %s", (_label, raw) => {
    expect(separateSessionToken(raw)).toEqual({ frameUrl: raw });
  });
});
