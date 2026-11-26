# Security

This document describes the security model of the Buyer Approval SDK
(`@aws/buyer-approval-sdk-agentcore-payments`). The SDK is the
merchant-page component that mounts the AgentCore-hosted approval widget and
returns the buyer's terminal result. It calls no AgentCore API.

## Reporting a security issue

If you discover a potential security issue in this project, we ask that you
notify AWS/Amazon Security via our
[vulnerability reporting page](https://aws.amazon.com/security/vulnerability-reporting/).
Please do **not** create a public GitHub issue.

## Opaque, credential-bearing URL handling

`buyerApprovalUrl` is treated as an opaque credential. The SDK parses it only to
validate it and derive the expected widget origin. It never logs, persists,
reorders, appends to, or reconstructs the URL's path, query, or fragment, and
changes it only by the URL parser's own whitespace pre-processing (trimming
leading and trailing spaces and controls, removing tabs and newlines).

The one exception is the session token. When the fragment is exactly one
`token` parameter, the SDK assigns the characters before the `#` (after that
whitespace pre-processing) to `iframe.src` (after all listeners are installed) and sends the decoded token in
the `INIT` message, posted only to the admitted widget origin. The token
therefore never appears in the iframe's `src` attribute, where other scripts,
browser extensions, or AI agents reading the merchant page's DOM could copy it.
Any other fragment is left in place and the whole admitted string is assigned
to `iframe.src`, as before.

## Origin and path admission

A URL is admitted only when **all** of the following hold:

- length is 1–4096 characters;
- it parses as an absolute URL;
- the scheme is `https:`;
- it contains no username or password;
- it uses no non-default port (an explicit `:443` is equivalent and accepted);
- its host is **exactly** `bedrock-agentcore.<region>.amazonaws.com`, where
  `<region>` matches the AWS region shape `^[a-z]{2}-[a-z]+-\d{1,2}$`
  (e.g. `us-east-1`, `eu-west-2`);
- its path begins with `/payments/`.

The host is validated structurally rather than against an enumerated list of
regions, so the SDK admits any region the AgentCore endpoint is deployed to
without a release per region. Because many `amazonaws.com` hostnames are
customer-controlled (for example API Gateway or S3 endpoints), the SDK never
trusts the domain as a wildcard: it requires the fixed `bedrock-agentcore.`
service label, exactly one AWS-region-shaped label, and the fixed
`.amazonaws.com` suffix, all derived from a parsed `URL`.

Hostile lookalikes (`...amazonaws.com.evil.com`), credential tricks
(`...amazonaws.com@evil.com`), other services or customer resources under
`amazonaws.com`, injected extra labels
(`bedrock-agentcore.evil.us-east-1.amazonaws.com`), non-region-shaped labels,
and unapproved ports are all rejected. Admitting any other host requires an
admission-rule update and a new SDK release.

### Why callers cannot configure trusted origins

Allowing a caller-supplied origin would let an attacker-controlled page present
itself as the trusted approval widget and read the buyer's interaction. The
allowlist therefore ships in the package. A private, non-exported seam exists
only so unit tests can admit loopback origins; it is not reachable through the
published entry point.

## Message authentication (origin + source + instance)

For every widget-to-parent message the SDK checks the browser channel **before**
reading any business payload:

1. `event.origin` exactly equals the admitted URL origin;
2. `event.source` is strictly the mounted iframe's `contentWindow`;
3. the envelope marker is `AGENTCORE_BUYER_APPROVAL`, `version` is `1.0`, and
   `instanceId` equals the active per-mount id.

Messages failing any check are ignored, so unrelated page scripts, foreign
origins, same-origin decoy frames, and stale mounts cannot settle or abort a
capture.

The per-mount `instanceId` is 128 cryptographically random bits (32 lowercase
hex chars). It isolates one capture from stale or unrelated messages. It is not
a credential, never enters the URL or public API, and is distinct from the
widget's private `browser-session binding` identifier.

## Bounded, fail-closed parsing

After channel and envelope authentication, the SDK:

- rejects any authenticated message whose JSON serialization is circular,
  unmeasurable, or larger than 16 KiB (`WIDGET_PROTOCOL_ERROR`);
- deeply validates each known payload (`READY`, `RESIZE`, `TERMINAL`, `ERROR`)
  and **reconstructs** accepted payloads field by field so extra properties
  cannot reach the public result;
- clamps/validates RESIZE height to the shared 1–4096 integer range;
- validates the terminal `paymentIntentId` (exactly 30 chars matching
  `^payment-intent-[0-9a-zA-Z-]{15}$`) and integer `paymentIntentVersion >= 1`;
- ignores unknown message types.

## Redaction

Technical errors use generic, fixed messages. They never include the approval
URL, its query or fragment, PaymentIntent data, a widget payload, an
attacker-supplied origin, or private service details. The widget's `ERROR`
`recoveryAction` and `correlationId` are validated and then discarded; they are
not part of the public error. A static scan in the test suite asserts the
runtime source contains no sample approval URLs, session ids, browser bindings,
mandates, private operation clients, or Buyer Authorization aliases.

## Sandboxed approval iframe

The SDK creates the approval iframe with exactly
`sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"`,
set before the iframe's first navigation and asserted by unit tests. Each token
is required by the AWS-hosted widget:

- `allow-scripts`: the widget is a script application, and it runs the AWS WAF
  challenge that protects Start and Accept.
- `allow-same-origin`: the widget keeps its own origin. Its API calls are
  same-origin requests to its own host, and the SDK authenticates every widget
  message by `event.origin`; an opaque origin would break both.
- `allow-popups` and `allow-popups-to-escape-sandbox`: the service terms link
  opens in a new tab with `rel="noopener noreferrer"`. Without escaping, that AWS
  page would inherit this sandbox.

Granting `allow-scripts` together with `allow-same-origin` is unsafe only when
the framed document is same-origin with the embedder, because it could then
reach the parent and remove its own sandbox. That cannot happen here: the SDK
frames only `https://bedrock-agentcore.<region>.amazonaws.com` (see Origin and
path admission), which is never the merchant page's origin.

Not granted, so the widget frame cannot do these to the merchant page:
top-level navigation (with or without user activation, including custom
protocols), form submission, `alert`/`confirm`/`prompt` dialogs, downloads,
pointer lock, presentation, orientation lock, and storage access. Powerful
features that default to `'self'` in Permissions Policy (camera, microphone,
geolocation, payment, clipboard, display capture) stay denied because the SDK
delegates none with an `allow` attribute. The attribute belongs to the SDK;
merchants don't configure it.

## An abort is not a decision

The SDK resolves only for an authenticated `TERMINAL` from the widget, so no
abort, timeout, error or container removal can ever appear as a buyer decision.
The reverse does not hold: AgentCore records the buyer's decision before the
widget posts `TERMINAL`, so a teardown that aborts the capture in that window
discards the message, and the capture rejects with `AbortError`. Treat
`AbortError` as "no decision obtained", never as "no decision made": don't
fulfil the order and don't show the buyer a new approval until your backend has
read the PaymentIntent's authoritative `buyerApprovalStatus` with
`GetPaymentIntent`. Only `BUYER_APPROVAL_CONFIRMED`, read by your backend for the
intent version you are about to use, lets the order proceed; never trust the
browser's result alone. The README's samples start one capture per approval URL
and never restart a live one.

## Iframe headers expected from the service

The hosted widget is responsible for serving the approval document with
appropriate response headers, including a `Content-Security-Policy` with a
restrictive `frame-ancestors` directive that permits only the server-bound
merchant parent origin, and `X-Content-Type-Options: nosniff`. The widget reads
its expected parent origin from a server-generated meta element, never from a
query parameter, fragment, `document.referrer`, or a parent message.

## CSP integration for the merchant page

Merchants embedding the widget should allow the AgentCore origin in their page
`Content-Security-Policy` `frame-src` (or `child-src`) directive, scoped to the
exact approved origin for their region, for example
`frame-src https://bedrock-agentcore.us-east-1.amazonaws.com`. The SDK sets
`referrerPolicy="no-referrer"` on the iframe so the opaque URL is not leaked via
the `Referer` header.

## No runtime dependencies; SSR-safe

The package has zero runtime, peer, and optional dependencies, reducing supply
chain exposure. Module evaluation reads no browser globals, so importing the
package under server-side rendering is safe; calling `captureBuyerApproval`
outside a browser rejects with `INVALID_ARGUMENT`.
