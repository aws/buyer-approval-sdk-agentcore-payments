// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { captureBuyerApproval } from "../capture.js";
import { BuyerApprovalError } from "../errors.js";
import { __resetTestTrustedOrigins, __setTestTrustedOrigins } from "../internal/url.js";
import { MARKER, PROTOCOL_VERSION, READINESS_TIMEOUT_MS } from "../protocol/messages.js";

const ORIGIN = "https://localhost:4100";
const TOKEN = "t".repeat(40);
const URL_BASE = `${ORIGIN}/payments/buyer-approval/sessions/${"a".repeat(32)}?a=1&b=2`;
const URL_OK = `${URL_BASE}#token=${TOKEN}`;
const INTENT = "payment-intent-00000000000000a";

function newContainer(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

function getIframe(container: HTMLElement): HTMLIFrameElement {
  const iframe = container.querySelector("iframe");
  if (!iframe) {
    throw new Error("no iframe mounted");
  }
  return iframe as HTMLIFrameElement;
}

interface Harness {
  promise: Promise<unknown>;
  iframe: HTMLIFrameElement;
  cw: Window;
  postSpy: ReturnType<typeof vi.spyOn>;
}

/** Start a capture and spy on the iframe window so INIT can be observed. */
function start(container: HTMLElement, opts: { signal?: AbortSignal; url?: string; locale?: string } = {}): Harness {
  const promise = captureBuyerApproval({
    container,
    buyerApprovalUrl: opts.url ?? URL_OK,
    signal: opts.signal,
    ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
  });
  promise.catch(() => undefined); // avoid unhandled rejection noise
  const iframe = getIframe(container);
  const cw = iframe.contentWindow as Window;
  const postSpy = vi.spyOn(cw, "postMessage").mockImplementation(() => undefined);
  return { promise, iframe, cw, postSpy };
}

/** Fire load, returning the INIT message and the generated instance id. */
function load(h: Harness): { init: Record<string, unknown>; instanceId: string } {
  h.iframe.dispatchEvent(new Event("load"));
  const init = h.postSpy.mock.calls[0]?.[0] as Record<string, unknown>;
  return { init, instanceId: init?.instanceId as string };
}

function widgetMessage(
  h: Harness,
  instanceId: string,
  type: string,
  payload: unknown,
  over: { origin?: string; source?: unknown } = {},
): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { marker: MARKER, version: PROTOCOL_VERSION, instanceId, type, payload },
      origin: over.origin ?? ORIGIN,
      source: (over.source ?? h.cw) as MessageEventSource,
    }),
  );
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

describe("mount ordering and INIT", () => {
  test("installs listeners before navigation, assigns src before append, and keeps the token out of src", () => {
    const order: string[] = [];
    const container = newContainer();
    const realContainerAppend = container.appendChild.bind(container);
    vi.spyOn(container, "appendChild").mockImplementation(((node: Node) => {
      if ((node as HTMLElement).tagName === "IFRAME") {
        order.push("append");
      }
      return realContainerAppend(node);
    }) as typeof container.appendChild);

    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = realCreate(tag) as HTMLElement;
      if (tag === "iframe") {
        const realAdd = el.addEventListener.bind(el);
        el.addEventListener = ((t: string, cb: EventListenerOrEventListenerObject, o?: unknown) => {
          order.push(`iframe:${t}`);
          return realAdd(t, cb, o as AddEventListenerOptions);
        }) as typeof el.addEventListener;
        let srcVal = "";
        Object.defineProperty(el, "src", {
          configurable: true,
          get: () => srcVal,
          set: (v: string) => {
            order.push("src");
            srcVal = v;
          },
        });
      }
      return el;
    }) as typeof document.createElement);
    const realWinAdd = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation(((t: string, cb: unknown, o?: unknown) => {
      if (t === "message") {
        order.push("window:message");
      }
      return realWinAdd(t, cb as EventListener, o as AddEventListenerOptions);
    }) as typeof window.addEventListener);

    const promise = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK });
    promise.catch(() => undefined);

    const srcIndex = order.indexOf("src");
    const appendIndex = order.indexOf("append");
    // Navigation begins at append; every listener must be installed before it,
    // and src must be assigned while still detached (before append) to avoid the
    // initial about:blank load consuming the one-shot INIT.
    expect(order).toContain("window:message");
    expect(order).toContain("iframe:load");
    expect(order).toContain("iframe:error");
    expect(order.indexOf("window:message")).toBeLessThan(srcIndex);
    expect(order.indexOf("iframe:load")).toBeLessThan(appendIndex);
    expect(order.indexOf("iframe:error")).toBeLessThan(appendIndex);
    expect(srcIndex).toBeLessThan(appendIndex); // src assigned before insertion
    expect(appendIndex).toBe(order.length - 1); // append (navigation) is last

    const iframe = getIframe(container);
    // The original characters before the token fragment, query intact; the
    // token never lands in the DOM attribute.
    expect(iframe.src).toBe(URL_BASE);
    expect(iframe.src).not.toContain(TOKEN);
  });

  test("sends exactly one INIT to the admitted origin after the first load", () => {
    const container = newContainer();
    const h = start(container);
    const { init, instanceId } = load(h);

    expect(h.postSpy).toHaveBeenCalledTimes(1);
    expect(h.postSpy.mock.calls[0][1]).toBe(ORIGIN); // exact target origin
    expect(init).toStrictEqual({
      marker: MARKER,
      version: PROTOCOL_VERSION,
      instanceId,
      type: "INIT",
      payload: { token: TOKEN },
    });

    // Later load events do not resend INIT.
    h.iframe.dispatchEvent(new Event("load"));
    expect(h.postSpy).toHaveBeenCalledTimes(1);
  });

  test("sends the requested display locale in INIT, alongside the token", () => {
    const h = start(newContainer(), { locale: "pt-BR" });
    const { init } = load(h);
    expect(init.payload).toStrictEqual({ token: TOKEN, locale: "pt-BR" });
  });

  test("sends the locale even when the URL carried no movable token", () => {
    const h = start(newContainer(), { url: URL_BASE, locale: "de" });
    const { init } = load(h);
    expect(init.payload).toStrictEqual({ locale: "de" });
  });

  test("omits locale from INIT when the caller passes locale: undefined", () => {
    // An older widget ignores an INIT whose payload has any member besides `token`, and postMessage keeps
    // own properties whose value is undefined, so the key must be absent, not undefined.
    const container = newContainer();
    const promise = captureBuyerApproval({ container, buyerApprovalUrl: URL_OK, locale: undefined });
    promise.catch(() => undefined);
    const iframe = getIframe(container);
    const postSpy = vi.spyOn(iframe.contentWindow as Window, "postMessage").mockImplementation(() => undefined);
    iframe.dispatchEvent(new Event("load"));
    const init = postSpy.mock.calls[0]?.[0] as { payload: Record<string, unknown> };
    expect(Object.keys(init.payload)).toEqual(["token"]);
  });

  test("mounts the iframe sandboxed (no top navigation) with no referrer", () => {
    const h = start(newContainer());
    expect(h.iframe.isConnected).toBe(true);
    expect(h.iframe.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    );
    expect(h.iframe.getAttribute("sandbox")).not.toMatch(/allow-top-navigation/);
    expect(h.iframe.referrerPolicy).toBe("no-referrer");
  });

  test("decodes a percent-encoded token into INIT", () => {
    const encoded = `${"t".repeat(36)}+/=~`;
    const h = start(newContainer(), { url: `${URL_BASE}#token=${encodeURIComponent(encoded)}` });
    const { init } = load(h);
    expect(h.iframe.src).toBe(URL_BASE);
    // The DOM attribute a page script or agent would read carries no fragment.
    expect(h.iframe.getAttribute("src")).toBe(URL_BASE);
    expect(init.payload).toStrictEqual({ token: encoded });
  });

  test.each([
    ["no fragment", URL_BASE],
    ["a fragment with more than the token", `${URL_BASE}#token=${TOKEN}&x=1`],
    ["a fragment with another parameter", `${URL_BASE}#other=${TOKEN}`],
    ["a token outside the modeled length", `${URL_BASE}#token=short`],
    ["a malformed percent-encoding", `${URL_BASE}#token=${"t".repeat(40)}%E0%A4%A`],
  ])("leaves the URL whole and sends an empty INIT for %s", (_label, url) => {
    const h = start(newContainer(), { url });
    const { init } = load(h);
    expect(h.iframe.src).toBe(url);
    expect(init.payload).toStrictEqual({});
  });

  test("generates a 32-char lowercase-hex, non-repeating instance id absent from the URL", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const container = newContainer();
      const h = start(container);
      const { instanceId } = load(h);
      expect(instanceId).toMatch(/^[0-9a-f]{32}$/);
      expect(seen.has(instanceId)).toBe(false);
      seen.add(instanceId);
      expect(h.iframe.src).not.toContain(instanceId);
      // settle to release the container
      widgetMessage(h, instanceId, "ERROR", { code: "TECHNICAL", recoveryAction: "RETURN_TO_MERCHANT" });
    }
  });
});

describe("happy-path terminal results", () => {
  for (const status of ["CONFIRMED", "REJECTED", "EXPIRED"] as const) {
    test(`resolves ${status} with exactly three fields`, async () => {
      const container = newContainer();
      const h = start(container);
      const { instanceId } = load(h);
      widgetMessage(h, instanceId, "READY", {});
      widgetMessage(h, instanceId, "TERMINAL", {
        status,
        paymentIntentId: INTENT,
        paymentIntentVersion: 7,
        leaked: "nope",
      });
      const result = await h.promise;
      expect(result).toEqual({ status, paymentIntentId: INTENT, paymentIntentVersion: 7 });
      expect(JSON.stringify(result)).not.toContain(instanceId);
      // iframe removed and container released after settlement.
      expect(container.querySelector("iframe")).toBeNull();
    });
  }

  test("READY clears the readiness timer so no timeout fires", async () => {
    const container = newContainer();
    const h = start(container);
    const { instanceId } = load(h);
    widgetMessage(h, instanceId, "READY", {});
    // Advancing well past the readiness window must not reject.
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS * 2);
    widgetMessage(h, instanceId, "TERMINAL", {
      status: "CONFIRMED",
      paymentIntentId: INTENT,
      paymentIntentVersion: 1,
    });
    await expect(h.promise).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  test("applies an authenticated RESIZE after READY", () => {
    const container = newContainer();
    const h = start(container);
    const { instanceId } = load(h);
    widgetMessage(h, instanceId, "READY", {});
    widgetMessage(h, instanceId, "RESIZE", { height: 560 });
    expect(h.iframe.style.height).toBe("560px");
  });

  test("allows container reuse after settlement", async () => {
    const container = newContainer();
    const h1 = start(container);
    const l1 = load(h1);
    widgetMessage(h1, l1.instanceId, "TERMINAL", {
      status: "CONFIRMED",
      paymentIntentId: INTENT,
      paymentIntentVersion: 1,
    });
    await h1.promise;

    // Second capture on the same container must not throw CONTAINER_IN_USE.
    const h2 = start(container);
    const l2 = load(h2);
    widgetMessage(h2, l2.instanceId, "TERMINAL", {
      status: "REJECTED",
      paymentIntentId: INTENT,
      paymentIntentVersion: 2,
    });
    await expect(h2.promise).resolves.toMatchObject({ status: "REJECTED", paymentIntentVersion: 2 });
  });
});

describe("channel authentication (ignored messages keep the capture pending)", () => {
  let settled: boolean;
  let container: HTMLElement;
  let h: Harness;
  let instanceId: string;

  beforeEach(() => {
    settled = false;
    container = newContainer();
    h = start(container);
    instanceId = load(h).instanceId;
    h.promise.then(() => (settled = true), () => (settled = true));
  });

  async function assertStillPending(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
  }

  test("ignores a foreign origin", async () => {
    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 }, { origin: "https://evil.example" });
    await assertStillPending();
  });

  test("ignores a wrong source window", async () => {
    widgetMessage(h, instanceId, "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 }, { source: window });
    await assertStillPending();
  });

  test("ignores a wrong instance id", async () => {
    widgetMessage(h, "ffffffffffffffffffffffffffffffff", "TERMINAL", { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 });
    await assertStillPending();
  });

  test("ignores a wrong marker and unknown type", async () => {
    window.dispatchEvent(new MessageEvent("message", {
      data: { marker: "OTHER", version: PROTOCOL_VERSION, instanceId, type: "TERMINAL", payload: { status: "CONFIRMED", paymentIntentId: INTENT, paymentIntentVersion: 1 } },
      origin: ORIGIN,
      source: h.cw,
    }));
    widgetMessage(h, instanceId, "SURPRISE", {});
    await assertStillPending();
  });
});
