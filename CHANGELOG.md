# Changelog

All notable changes to this package are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0, a minor version may include
breaking changes.

## [0.3.0] - 2026-11-29

First public release on npm.

### Added

- `captureBuyerApproval(options)`: mounts the Amazon Bedrock AgentCore Payments buyer approval experience
  in a connected `container` element from an AgentCore-hosted `buyerApprovalUrl`, and resolves with the
  buyer's decision. An optional `signal` (`AbortSignal`) stops the capture.
- Buyer outcomes: the promise resolves with `status` `CONFIRMED`, `REJECTED` or `EXPIRED`, plus
  `paymentIntentId` and `paymentIntentVersion`. `CONFIRMED` means the approval was recorded, not that the
  payment succeeded.
- `BuyerApprovalError` with stable codes for technical failures: `INVALID_ARGUMENT`,
  `INVALID_APPROVAL_URL`, `CONTAINER_IN_USE`, `WIDGET_LOAD_FAILED`, `WIDGET_PROTOCOL_ERROR` and
  `WIDGET_ERROR`. A caller abort rejects with a standard `AbortError`.
- `locale` option: the display language for the approval, as a BCP 47 tag such as `"de"` or `"pt-BR"`.
  The approval shows the closest translated language, else the buyer's browser language, else English.
- Sizing and layout guidance in the README: the container sets the width, the height follows the content,
  and a scrolling container fits limited space.
- ESM and CommonJS builds with TypeScript declarations, and no runtime dependencies.

### Security

- The approval URL's whitespace pre-processing trims leading and trailing C0 controls and spaces in linear
  time (CodeQL `js/polynomial-redos`). The result is unchanged.
- The approval iframe is sandboxed with exactly
  `allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox`: the approval cannot
  navigate your page, submit forms, open dialogs or start downloads. SECURITY.md explains each token.
- An `AbortError` means the SDK obtained no decision, not that the buyer made none: read the PaymentIntent's
  `buyerApprovalStatus` on your backend before you fulfil the order or show a new approval. The README
  samples follow this and start one capture per approval URL.

### Notes

- Versions 0.1.0 and 0.2.0 were private previews and were never published to npm.

[0.3.0]: https://github.com/aws/buyer-approval-sdk-agentcore-payments/releases/tag/v0.3.0
