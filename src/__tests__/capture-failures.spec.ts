// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { captureBuyerApproval } from "../capture.js";
import { BuyerApprovalError } from "../errors.js";
import { __resetTestTrustedOrigins, __setTestTrustedOrigins } from "../internal/url.js";
import { MARKER, PROTOCOL_VERSION, READINESS_TIMEOUT_MS } from "../protocol/messages.js";

const ORIGIN = "https://localhost:4100";
const URL_OK = `${ORIGIN}/payments/approve#token=${"t".repeat(40)}`;
const INTENT = "payment-intent-00000000000000a";

function newContainer(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

interface Harness {
  promise: Promise<unknown>;
  iframe: HTMLIFrameElement;
  cw: Window;
  postSpy: ReturnType<typeof vi.spyOn>;
}

function start(container: HTMLElement, opts: { signal?: AbortSignal } = {}): Harness {
  const promise = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK, signal: opts.signal });
  promise.catch(() => undefined);
  const iframe = container.querySelector("iframe") as HTMLIFrameElement;
  const cw = iframe.contentWindow as Window;
  const postSpy = vi.spyOn(cw, "postMessage").mockImplementation(() => undefined);
  return { promise, iframe, cw, postSpy };
}

function load(h: Harness): string {
  h.iframe.dispatchEvent(new Event("load"));
  return h.postSpy.mock.calls[0]?.[0] ? (h.postSpy.mock.calls[0][0] as Record<string, unknown>).instanceId as string : "";
}

function widgetMessage(h: Harness, instanceId: string, type: string, payload: unknown): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { marker: MARKER, version: PROTOCOL_VERSION, instanceId, type, payload },
      origin: ORIGIN,
      source: h.cw,
    }),
  );
}

function isAbortError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: string }).name === "AbortError";
}

beforeEach(() => {
  __setTestTrustedOrigins([ORIGIN]);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  __resetTestTrustedOrigins();
  document.body.innerHTML = "";
});

describe("input admission failures leave the DOM unchanged", () => {
  test("rejects a non-string URL with INVALID_ARGUMENT and no iframe", async () => {
    const container = newContainer();
    const p = captureBuyerApproval({ container, buyerApprovalUrl: 123 as unknown as string });
    await expect(p).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("rejects an untrusted URL with INVALID_APPROVAL_URL and no iframe", async () => {
    const container = newContainer();
    const p = captureBuyerApproval({ container, buyerApprovalUrl: "https://evil.example/payments/x" });
    await expect(p).rejects.toMatchObject({ code: "INVALID_APPROVAL_URL" });
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("rejects a disconnected container with INVALID_ARGUMENT", async () => {
    const detached = document.createElement("div"); // not appended
    const p = captureBuyerApproval({ container: detached, buyerApprovalUrl: URL_OK });
    await expect(p).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(detached.querySelector("iframe")).toBeNull();
  });

  test("rejects an invalid signal type with INVALID_ARGUMENT", async () => {
    const container = newContainer();
    const p = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK, signal: {} as AbortSignal });
    await expect(p).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(container.querySelector("iframe")).toBeNull();
  });

  test.each(["", "deutsch", "de DE", "<script>", "x".repeat(36), 7])(
    "rejects a display locale that is not a language tag (%j) with INVALID_ARGUMENT",
    async (locale) => {
      const container = newContainer();
      const p = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK, locale: locale as string });
      await expect(p).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(container.querySelector("iframe")).toBeNull();
    },
  );

  test("rejects a null or non-element container with INVALID_ARGUMENT", async () => {
    await expect(
      captureBuyerApproval({ container: null as unknown as HTMLElement, buyerApprovalUrl: URL_OK }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(
      captureBuyerApproval({ container: { nodeType: 1 } as unknown as HTMLElement, buyerApprovalUrl: URL_OK }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  test("rejects null/undefined options with INVALID_ARGUMENT", async () => {
    await expect(
      captureBuyerApproval(null as unknown as Parameters<typeof captureBuyerApproval>[0]),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(
      captureBuyerApproval(undefined as unknown as Parameters<typeof captureBuyerApproval>[0]),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });
});

describe("widget error and protocol failures", () => {
  test("maps a structured ERROR to WIDGET_ERROR without leaking recovery metadata", async () => {
    const container = newContainer();
    const h = start(container);
    const instanceId = load(h);
    widgetMessage(h, instanceId, "ERROR", {
      code: "TECHNICAL",
      recoveryAction: "RETURN_TO_MERCHANT",
      correlationId: "corr-secret-123",
    });
    const err = (await h.promise.catch((e) => e)) as BuyerApprovalError;
    expect(err).toBeInstanceOf(BuyerApprovalError);
    expect(err.code).toBe("WIDGET_ERROR");
    const haystack = `${err.message} ${err.stack ?? ""}`;
    expect(haystack).not.toContain("corr-secret-123");
    expect(haystack).not.toContain("RETURN_TO_MERCHANT");
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("maps a malformed authenticated message to WIDGET_PROTOCOL_ERROR", async () => {
    const container = newContainer();
    const h = start(container);
    const instanceId = load(h);
    widgetMessage(h, instanceId, "TERMINAL", {
      status: "CONFIRMED",
      paymentIntentId: "payment-intent-tooshort",
      paymentIntentVersion: 1,
    });
    await expect(h.promise).rejects.toMatchObject({ code: "WIDGET_PROTOCOL_ERROR" });
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("load failure and readiness timeout", () => {
  test("maps an iframe load error to WIDGET_LOAD_FAILED", async () => {
    const container = newContainer();
    const h = start(container);
    h.iframe.dispatchEvent(new Event("error"));
    await expect(h.promise).rejects.toMatchObject({ code: "WIDGET_LOAD_FAILED" });
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("rejects WIDGET_LOAD_FAILED when READY never arrives within 30s", async () => {
    const container = newContainer();
    const h = start(container);
    load(h);
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);
    await expect(h.promise).rejects.toMatchObject({ code: "WIDGET_LOAD_FAILED" });
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("a throwing INIT post is swallowed and the readiness timeout still fires", async () => {
    const container = newContainer();
    const promise = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK });
    promise.catch(() => undefined);
    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    const cw = iframe.contentWindow as Window;
    vi.spyOn(cw, "postMessage").mockImplementation(() => {
      throw new Error("post blocked");
    });
    iframe.dispatchEvent(new Event("load")); // INIT throws internally, swallowed
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);
    await expect(promise).rejects.toMatchObject({ code: "WIDGET_LOAD_FAILED" });
  });
});

describe("abort behavior", () => {
  test("pre-aborted signal rejects AbortError before any iframe is mounted", async () => {
    const container = newContainer();
    const controller = new AbortController();
    controller.abort();
    const p = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK, signal: controller.signal });
    const err = await p.catch((e) => e);
    expect(isAbortError(err)).toBe(true);
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("mid-capture abort rejects AbortError and removes the iframe (no REJECTED result)", async () => {
    const container = newContainer();
    const controller = new AbortController();
    const h = start(container, { signal: controller.signal });
    load(h);
    controller.abort();
    const err = await h.promise.catch((e) => e);
    expect(isAbortError(err)).toBe(true);
    expect(err).not.toBeInstanceOf(BuyerApprovalError);
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("abort after settlement has no effect on the resolved result", async () => {
    const container = newContainer();
    const controller = new AbortController();
    const h = start(container, { signal: controller.signal });
    const instanceId = load(h);
    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    await expect(h.promise).resolves.toMatchObject({ status: "CONFIRMED" });
    expect(() => controller.abort()).not.toThrow();
  });
});

describe("container removal", () => {
  test("removal before READY rejects AbortError", async () => {
    const container = newContainer();
    const h = start(container);
    load(h);
    container.remove();
    const err = await h.promise.catch((e) => e);
    expect(isAbortError(err)).toBe(true);
  });

  test("removal after READY rejects AbortError, not REJECTED", async () => {
    const container = newContainer();
    const h = start(container);
    const instanceId = load(h);
    widgetMessage(h, instanceId, "READY", {});
    container.remove();
    const err = await h.promise.catch((e) => e);
    expect(isAbortError(err)).toBe(true);
    expect(err).not.toBeInstanceOf(BuyerApprovalError);
  });
});

describe("concurrent captures and races", () => {
  test("a second capture on a claimed container rejects CONTAINER_IN_USE without disturbing the first", async () => {
    const container = newContainer();
    const h1 = start(container);
    const instanceId = load(h1);

    const p2 = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK });
    await expect(p2).rejects.toMatchObject({ code: "CONTAINER_IN_USE" });

    // First capture still works to completion.
    widgetMessage(h1, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    await expect(h1.promise).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  test("only the first of terminal/error/abort wins", async () => {
    const container = newContainer();
    const controller = new AbortController();
    const h = start(container, { signal: controller.signal });
    const instanceId = load(h);
    // Terminal first, then error and abort must be ignored.
    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    widgetMessage(h, instanceId, "ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT" });
    controller.abort();
    await expect(h.promise).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  test("timeout after READY cannot fire because READY cleared it, so ERROR wins", async () => {
    const container = newContainer();
    const h = start(container);
    const instanceId = load(h);
    widgetMessage(h, instanceId, "READY", {});
    widgetMessage(h, instanceId, "ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT" });
    await expect(h.promise).rejects.toMatchObject({ code: "WIDGET_ERROR" });
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS * 2); // no further effect
  });
});

describe("setup failure after container claim", () => {
  test("a synchronous setup throw releases the claim so the container is reusable", async () => {
    const container = newContainer();
    // Force the one-time appendChild (step 10 of setup) to throw.
    let threw = false;
    const realAppend = container.appendChild.bind(container);
    vi.spyOn(container, "appendChild").mockImplementation(((node: Node) => {
      if (!threw) {
        threw = true;
        throw new Error("append blocked");
      }
      return realAppend(node);
    }) as typeof container.appendChild);

    // The capture rejects (setup threw) and must NOT leave a dangling claim.
    // The raw thrown error is sanitized to a generic BuyerApprovalError so no
    // native message/stack leaks to the caller.
    const err = (await captureBuyerApproval({ container, buyerApprovalUrl: URL_OK }).catch((e) => e)) as BuyerApprovalError;
    expect(err).toBeInstanceOf(BuyerApprovalError);
    expect(err.code).toBe("WIDGET_LOAD_FAILED");
    expect(`${err.message} ${err.stack ?? ""}`).not.toContain("append blocked");
    expect(container.querySelector("iframe")).toBeNull();

    // Restore appendChild; a fresh capture must succeed (claim was released) —
    // if the claim had leaked, this would reject with CONTAINER_IN_USE.
    vi.restoreAllMocks();
    const h = start(container);
    expect(container.querySelector("iframe")).not.toBeNull();
    const instanceId = load(h);
    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    await expect(h.promise).resolves.toMatchObject({ status: "CONFIRMED" });
  });
});

describe("cleanup is idempotent even when teardown steps throw", () => {
  test("a throwing teardown step still removes the iframe and releases the claim", async () => {
    const container = newContainer();
    const h = start(container);
    const instanceId = load(h);
    // Force one isolated teardown step to throw; cleanup must continue past it.
    let threw = false;
    const realRemoveListener = window.removeEventListener.bind(window);
    vi.spyOn(window, "removeEventListener").mockImplementation(((t: string, cb: EventListenerOrEventListenerObject, o?: unknown) => {
      if (!threw) {
        threw = true;
        throw new Error("boom");
      }
      return realRemoveListener(t, cb, o as EventListenerOptions);
    }) as typeof window.removeEventListener);

    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    await expect(h.promise).resolves.toMatchObject({ status: "CONFIRMED" });

    // Despite the thrown teardown step, the iframe was removed...
    expect(container.querySelector("iframe")).toBeNull();
    // ...and the container claim was released: a new capture succeeds.
    const h2 = start(container);
    expect(container.querySelector("iframe")).not.toBeNull();
    h2.iframe.dispatchEvent(new Event("error"));
    await expect(h2.promise).rejects.toMatchObject({ code: "WIDGET_LOAD_FAILED" });
  });
});
