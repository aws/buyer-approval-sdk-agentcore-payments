# Buyer Approval SDK for Amazon Bedrock AgentCore Payments

`@aws/buyer-approval-sdk-agentcore-payments`

A small, framework-neutral TypeScript library for merchant web pages. It
validates an opaque AgentCore Buyer Approval URL, mounts the AgentCore-hosted
approval widget in a merchant-provided element, authenticates the widget's
browser messages, and resolves with the buyer's terminal approval result.

The SDK has **no runtime dependencies** and is safe to import in
server-rendered applications.

## Ownership boundaries

| Responsibility | Owner |
|---|---|
| Create the approval URL (`CreateBuyerApprovalUrl`) | Merchant backend |
| Mount the widget and return the result (`captureBuyerApproval`) | **This SDK, in the browser** |
| Render approval UI and call the private Start / Accept / Cancel operations | Hosted widget |

The parent SDK **never** calls an AgentCore API, creates or validates a browser
session binding, selects a payment connector, launches a PSP experience, or
decides payment success. It only validates the URL, mounts the iframe,
authenticates messages, and returns the terminal result.

## Install

```sh
npm install --save-exact @aws/buyer-approval-sdk-agentcore-payments
```

Pin an exact version (`--save-exact`, or no `^`/`~` in `package.json`) and keep your lockfile committed. The SDK runs
in your checkout page with your page's origin, so upgrade deliberately: read the [changelog](CHANGELOG.md), then
change the pinned version. Each release is published to npm only by this project's release workflow, with an npm
provenance attestation you can check with `npm audit signatures`.

## API

```ts
function captureBuyerApproval(options: {
  container: HTMLElement;      // connected element to mount into
  buyerApprovalUrl: string;    // opaque, AgentCore-hosted, /payments/ URL
  signal?: AbortSignal;        // optional caller abort
  locale?: string;             // optional display language (BCP 47, e.g. "de", "pt-BR")
}): Promise<BuyerApprovalResult>;

type BuyerApprovalResult = {
  status: "CONFIRMED" | "REJECTED" | "EXPIRED";
  paymentIntentId: string;
  paymentIntentVersion: number;
};

class BuyerApprovalError extends Error {
  readonly code:
    | "INVALID_ARGUMENT"
    | "INVALID_APPROVAL_URL"
    | "CONTAINER_IN_USE"
    | "WIDGET_LOAD_FAILED"
    | "WIDGET_PROTOCOL_ERROR"
    | "WIDGET_ERROR";
}
```

### Outcomes

- **Resolves** `CONFIRMED`, `REJECTED`, and `EXPIRED`. These are normal buyer
  outcomes, not errors. `CONFIRMED` means AgentCore recorded buyer approval; it
  does **not** mean the payment succeeded. The merchant backend still drives the
  PaymentIntent to completion.
- **Rejects with `BuyerApprovalError`** for technical failures (see the code
  table below). Error messages are generic and never contain the approval URL,
  its query or fragment, PaymentIntent data, a widget payload, or private
  service details.
- **Rejects with a platform-standard `AbortError`** (`error.name === "AbortError"`)
  when the caller aborts via `signal` or removes the container from the
  document. An abort is never reported as a `REJECTED` buyer outcome.
  **An `AbortError` means the SDK obtained no decision. It does not mean the
  buyer made none:** a decision AgentCore recorded an instant before your
  teardown is not delivered. Treat the approval as not granted (don't fulfil,
  and don't show the approval again) until your backend has read the
  PaymentIntent's authoritative `buyerApprovalStatus` with `GetPaymentIntent`.
- **Never settles in a browser controlled by automation software**
  (`navigator.webdriver`, as set by WebDriver, Playwright or Puppeteer). The widget
  refuses to start the approval there and tells the buyer to use their own
  browser; the approval stays unused, so you can show the same approval URL in
  the buyer's own browser. If your page must stop waiting, pass a `signal` and
  call `controller.abort()` from your own timer (the capture then rejects with
  `AbortError`, as above). If an agent drives the browser, hand approval off to
  the buyer's own browser.

### Error codes

| Code | Meaning |
|---|---|
| `INVALID_ARGUMENT` | Bad options, container, signal, or non-browser invocation |
| `INVALID_APPROVAL_URL` | URL is not an approved HTTPS AgentCore `/payments/` URL |
| `CONTAINER_IN_USE` | The container already has an active capture |
| `WIDGET_LOAD_FAILED` | Iframe load error, or no authenticated `READY` within 30s |
| `WIDGET_PROTOCOL_ERROR` | An authenticated message was malformed/oversized |
| `WIDGET_ERROR` | The widget reported a technical error |

## Lifecycle and the INIT handshake

1. The SDK validates all inputs, then claims the container.
2. It generates a private 128-bit per-mount `instanceId` (never in the URL or
   the public API).
3. It creates an iframe (no `src`), sets `title="Payment approval"`,
   `referrerPolicy="no-referrer"` and a `sandbox` (see below), installs all
   listeners, starts a **30-second readiness timer**, assigns the URL to `src` while the iframe is still
   detached, then appends it. The session-token fragment is removed from the
   `src`, so the token never appears in the page's DOM. The `src` is the URL up
   to the `#` after the browser URL parser's whitespace pre-processing (leading
   and trailing C0 controls and spaces trimmed, tabs and newlines removed), so
   it loads exactly what the browser would load for the original URL. Navigation (and a single load for the widget
   document) begins at insertion — assigning `src` before append avoids the
   initial `about:blank` load that would otherwise consume the one-shot INIT.
4. On the first iframe `load`, the SDK posts exactly one `INIT` message to the
   admitted widget origin, carrying the session token as `payload.token` and,
   when you pass `locale`, your requested display language as `payload.locale`.
   The widget starts private work only after a valid `INIT`.
5. The SDK accepts a widget message only when `event.origin`, `event.source`,
   and the returned `instanceId` all match. The widget's `READY` clears the
   readiness timer; `RESIZE` sizes the iframe (bounded 1–4096px); `TERMINAL`
   resolves; `ERROR` rejects with `WIDGET_ERROR`.
6. On the first settlement the SDK removes every listener, timer, observer, the
   iframe, and the container claim. The container can be reused immediately.

The iframe is sandboxed with exactly
`sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"`:
the approval cannot navigate or replace your page, submit forms, open dialogs, or
start downloads. The attribute is owned by the SDK; don't change it. See
[SECURITY.md](./SECURITY.md#sandboxed-approval-iframe) for why each token is needed.

The SDK trusts only the public AgentCore endpoint,
`https://bedrock-agentcore.<region>.amazonaws.com` (an AWS-region-shaped
region), with a path that begins with `/payments/`. Callers cannot add trusted
origins. See [SECURITY.md](./SECURITY.md).

## Display language

The approval shows in the language you pass as `locale`, typically the language
your page is in. If the widget isn't translated into it, it uses the closest
translated language from the buyer's browser settings, and otherwise English.
Omit `locale` (rather than passing `""`) to use the buyer's browser language.
The tag is a 2-3 letter language followed by at most three script, region or
variant subtags (for example `"de"`, `"pt-BR"`, `"zh-Hant-TW"`), at most 35
characters, without `-u-`/`-x-` extensions; anything else rejects with
`INVALID_ARGUMENT`. Merchant names, websites and amounts are never translated;
amounts are formatted for the displayed language without rounding.

## Sizing and layout

You size the approval through the `container`; the SDK owns the iframe.

- **Width.** The iframe fills the container's width (`width: 100%`), so give the
  container the width you want, for example `max-width: 480px`. The approval is
  laid out for 320 to 640 CSS px and centers itself in anything wider; below
  320px the amount's text shrinks to fit.
- **Height.** The height follows the content: the widget reports its height
  whenever it changes (the visibility hint, the expiry notice, a status message)
  and the SDK sets the iframe's height to match, from 1 to 4096px. Until the
  first report the iframe has the browser's default height (150px); a
  `min-height` on the container avoids the jump. Don't set the iframe's height
  yourself: the SDK overwrites it, and a fixed height can clip the Approve
  button.
- **Limited space** (a modal, drawer or bottom sheet). Put the container in a
  box that scrolls, and the approval scrolls within it:

  ```html
  <div style="max-height: 480px; overflow-y: auto">
    <div id="approval"></div>
  </div>
  ```

Approve stays disabled until the buyer has seen each payment detail and the
Approve button has been fully visible on screen for a second. Scrolling and
clipping by your page's own boxes are taken into account, so a cramped,
scrolled-away or hidden approval cannot be approved by accident: the buyer
scrolls it into view first. Cancel is always available. Transforms, filters
and partial opacity on your page (common in modal animations) don't block
Approve.

## Usage

Create exactly one capture per user action and abort it during teardown. The
examples never print a real approval URL — obtain it from your backend.

Two rules every integration follows:

- **Don't restart a live capture.** Start it once per approval URL, and don't let
  a re-render, a new callback, or a changed prop abort it and start another.
- **An abort is "no decision yet", not "no approval".** When a capture rejects
  with `AbortError`, ask your backend for the PaymentIntent's `buyerApprovalStatus`
  (`GetPaymentIntent`) before you show the buyer a result or a new approval. Only
  `BUYER_APPROVAL_CONFIRMED` from your backend lets the order proceed.

### Plain JavaScript

```js
import { captureBuyerApproval } from "@aws/buyer-approval-sdk-agentcore-payments";

const controller = new AbortController();
try {
  const result = await captureBuyerApproval({
    container: document.getElementById("approval")!,
    buyerApprovalUrl,
    signal: controller.signal,
  });
  // result.status is CONFIRMED | REJECTED | EXPIRED (your backend still checks the intent)
} catch (err) {
  if (err?.name === "AbortError") {
    // No decision was delivered, but AgentCore may already hold one. Don't
    // fulfil or re-prompt: ask your backend for the PaymentIntent's
    // buyerApprovalStatus first.
  } else {
    // err instanceof BuyerApprovalError; inspect err.code
  }
}
// on teardown: controller.abort();
```

### React

```tsx
import { useEffect, useRef } from "react";
import { captureBuyerApproval } from "@aws/buyer-approval-sdk-agentcore-payments";

function Approval({ buyerApprovalUrl, onResult }) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the latest callback without restarting the capture: a parent that
  // passes an inline onResult gives it a new identity on every render.
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    const controller = new AbortController();
    captureBuyerApproval({ container: ref.current!, buyerApprovalUrl, signal: controller.signal })
      .then((result) => onResultRef.current(result))
      .catch((err) => {
        if (err?.name === "AbortError") {
          // No decision was delivered; AgentCore may already hold one. Read the
          // PaymentIntent's buyerApprovalStatus from your backend before showing
          // the buyer a result or a new approval.
          onResultRef.current({ indeterminate: true });
          return;
        }
        onResultRef.current({ error: err });
      });
    return () => controller.abort();
  }, [buyerApprovalUrl]); // only a new approval URL starts a new capture
  return <div ref={ref} />;
}
```

### Vue

```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { captureBuyerApproval } from "@aws/buyer-approval-sdk-agentcore-payments";

const props = defineProps<{ buyerApprovalUrl: string }>();
const el = ref<HTMLElement | null>(null);
let controller: AbortController | undefined;

onMounted(() => {
  controller = new AbortController();
  captureBuyerApproval({ container: el.value!, buyerApprovalUrl: props.buyerApprovalUrl, signal: controller.signal })
    .then((result) => { /* handle result */ })
    .catch((err) => {
      if (err?.name === "AbortError") {
        /* no decision delivered: ask your backend for buyerApprovalStatus before re-prompting */
      } else {
        /* handle BuyerApprovalError */
      }
    });
});
onBeforeUnmount(() => controller?.abort());
</script>

<template><div ref="el" /></template>
```

The capture runs once per mount; to start a new approval, give the component a
new approval URL and a new mount (for example `:key="buyerApprovalUrl"`). Inside
`<KeepAlive>`, deactivation detaches the container, which aborts the capture:
check `buyerApprovalStatus` on your backend in `onActivated` before starting a
new capture.

### Angular

```ts
import { AfterViewInit, Component, ElementRef, Input, OnDestroy, ViewChild } from "@angular/core";
import { captureBuyerApproval } from "@aws/buyer-approval-sdk-agentcore-payments";

@Component({ selector: "app-approval", template: `<div #host></div>` })
export class ApprovalComponent implements AfterViewInit, OnDestroy {
  @ViewChild("host", { static: true }) host!: ElementRef<HTMLElement>;
  /** The approval URL your backend returned from CreateBuyerApprovalUrl. */
  @Input({ required: true }) buyerApprovalUrl!: string;
  private readonly controller = new AbortController();

  async ngAfterViewInit(): Promise<void> {
    try {
      const result = await captureBuyerApproval({
        container: this.host.nativeElement,
        buyerApprovalUrl: this.buyerApprovalUrl,
        signal: this.controller.signal,
      });
      // handle result
    } catch (err: any) {
      if (err?.name === "AbortError") {
        // no decision delivered: ask your backend for buyerApprovalStatus before re-prompting
      } else {
        // handle BuyerApprovalError
      }
    }
  }

  ngOnDestroy(): void {
    this.controller.abort();
  }
}
```

## Scope

P0 does not include `onEvent`, color scheme, custom styling, a public
instance id, recovery-action metadata, mandates, session identifiers,
connectors, payment methods, PSP adapters, or Buyer Authorization compatibility
aliases. Native iOS, Android, and embedded web views are out of scope.
