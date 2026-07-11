# Sentinel Backlog

This is the prioritized product and engineering backlog for the working demo. Keep items small, evidence-based, and ordered by their effect on user trust.

Status values:

- `next`: required before expanding the demo
- `planned`: part of the agreed demo sequence
- `later`: valuable, but not required for the first convincing demo

## Demo Sequence

1. Fix trust-breaking correctness and privacy boundaries.
2. Add the opt-in Wallet telemetry vertical slice.
3. Improve investigation quality using the richer evidence.
4. Polish and validate the complete proactive demo story.

## Next: Trust And Correctness

### Persist timezone before relative-date queries

Status: `next`

Observed problem:

- The tested Telegram user had no saved profile timezone, so Hono silently fell back to UTC.
- A request made on July 10 in Pacific time resolved through July 11 because UTC had crossed midnight.
- Eve described a Monday-starting range as starting on Sunday.

Acceptance criteria:

- The setup UI automatically proposes the browser timezone and persists it for profiles without one.
- Setup clearly shows the saved timezone and does not imply the device timezone is active until it is persisted.
- Transaction and Calendar relative-date presets use the same saved timezone.
- Tool output includes the exact resolved range, timezone, and week-start convention.
- Eve repeats the authoritative range instead of re-interpreting it.
- Tests cover the local day before UTC midnight rollover and a Monday-starting week.

### Enforce the private-to-public research boundary

Status: `next`

Observed problem:

- An investigation sent a private Amazon descriptor fragment to Tavily even though the prompt prohibited sharing private transaction details with public search.
- Prompt guidance alone is not a sufficient privacy boundary.

Acceptance criteria:

- Hono provides the active investigation's sensitive tokens to the agent boundary without exposing them as model-selectable identity.
- Public search rejects queries containing transaction IDs, account identifiers, exact amounts, exact transaction dates/times, private descriptor fragments, email content, or Calendar content from the active investigation.
- Public search may use explicitly approved public context such as a normalized merchant brand, merchant domain, broad category, and coarse public geography when relevant.
- Rejected searches return a safe error that lets Eve reformulate a public-only query.
- Audits record the rejection category without storing the query.
- Tests prove private evidence cannot cross into Tavily, including paraphrased tool flows where practical.

### Make Hono own transaction-derived arithmetic

Status: `next`

Observed problem:

- Eve used two transaction aggregates and appears to have calculated net income itself instead of calling the calculator.
- Independently rounded direction totals can differ by one cent from a total calculated from full-precision rows.

Acceptance criteria:

- A cash-flow operation can return full-precision `spent`, `received`, `net`, and `grossMovement` values from one database operation.
- The response also returns consistently rounded display values and documents that display values are rounded from full precision.
- Eve does not perform user-facing arithmetic over transaction values.
- The calculator remains available for arithmetic across unrelated tool outputs, such as private spending versus a public benchmark.
- Tests cover fractional source amounts, negative Plaid inflows, mixed directions, and one-cent rounding boundaries.

## Planned: Wallet Telemetry

### Opt-in Wallet observation ingestion

Status: `planned`

Build a device-observation source from an Apple Shortcut automation. Treat it as immediate supporting evidence, not as a bank-authoritative transaction or a replacement for Plaid.

Initial flow:

1. The settings UI creates a revocable per-device credential and provides Shortcut setup instructions.
2. The Shortcut posts a client event ID, merchant, amount, currency, card label, observed time, and explicitly enabled context to Hono.
3. Hono derives the user from the credential, validates freshness, rejects replays, and deduplicates retries.
4. Sentinel stores a provisional device purchase observation and may start a lightweight investigation.
5. A later Plaid pending or posted transaction is matched to the observation and remains the ledger source of truth.

Data boundaries:

- Never accept or store a full card number.
- Keep precise coordinates ephemeral; derive coarse place or distance context and then remove the raw coordinates.
- Prefer a per-user salted network fingerprint or `knownNetwork` signal over a raw SSID.
- Treat device unlock state as supporting evidence, never proof of authorization.
- Let users see, disable, rotate, and remove each registered device.
- Make every optional telemetry field visible during setup.

Open design decisions:

- Retention period for raw device observations and precise coordinates.
- Matching tolerances for merchant normalization, amount, card, and event time.
- Whether every observation starts an investigation or only contributes evidence until Plaid arrives.
- Notification policy for observed, matched, unmatched, and contradictory events.
- How user corrections affect future matching without prematurely building durable memory.

## Planned: Investigation Quality

### Define meaningful latest-transaction ordering

Status: `planned`

- Prefer bank-reported `datetime`, then `authorized_datetime`, then `date`.
- When only a date exists and multiple records tie, label the result as latest by bank-reported date rather than implying a precise order.
- Ensure a follow-up investigation targets the exact transaction shown to the user.

### Improve Gmail receipt retrieval and relevance

Status: `planned`

- Generate focused Gmail queries for merchant aliases, known receipt senders, amount variants, and bounded date windows.
- Rank or filter returned messages for receipt/order/payment relevance before exposing them as evidence.
- Retry with a small, bounded query ladder when the first search is noisy or empty.
- Keep no-receipt findings inconclusive unless merchant behavior and inbox coverage justify stronger evidence.
- Add eval cases for unrelated university/promotional messages, alternate sender domains, forwarded receipts, and multiple inbox assumptions.

### Improve adaptive evidence gathering

Status: `planned`

- Avoid low-value public searches for opaque private descriptors.
- Use Calendar only when timing, travel, location, or schedule context can change the conclusion.
- Allow repeated bounded Gmail and public searches when each query tests a distinct hypothesis.
- Preserve contradictions and new evidence when an investigation continues.
- Add progress audits for long-running user-initiated work without sending progress messages for proactive jobs.

### Add investigation evals

Status: `planned`

- Measure evidence grounding, privacy leakage, tool selection, confidence calibration, and false-positive alert rate.
- Include legitimate purchases with missing receipts, suspicious online purchases, travel contradictions, pending-to-posted transitions, and Wallet/Plaid matches.
- Require the final answer to distinguish facts, inferences, missing evidence, and the recommended next step.

## Planned: Demo Completion

### Complete the proactive story

Status: `planned`

- Demonstrate a new Sandbox transaction entering through a verified Plaid webhook.
- Investigate all eligible pending transactions idempotently and deduplicate their posted replacements.
- Notify only for `concerning` or `needs_user_confirmation` outcomes.
- Suppress harmless or insufficient-evidence proactive results while retaining an auditable investigation record.
- Demonstrate a Wallet observation matching a later Plaid transaction without duplicate ledger rows or alerts.

### Capture user decisions

Status: `planned`

- Support recognized, unrecognized, investigate further, and remind later outcomes.
- Persist the outcome against the exact investigation and transaction.
- Do not turn corrections into durable behavioral memory until the memory design is deliberate and user-controllable.

## Later: Product And Operations

### Trusted network context

Status: `later`

- Decide whether Wallet telemetry should collect a readable Wi-Fi name, a BSSID-derived fingerprint, both, or neither.
- Measure whether iOS returns a stable network identifier across repeated events, mesh access points, private addressing, and network changes before relying on it.
- If retained, HMAC the BSSID with a server-held key and expose only derived evidence such as `recognizedNetwork`, `timesSeen`, and an optional user-assigned label.
- Treat SSID and BSSID as supporting possession/location context, never proof that the user authorized a transaction.
- Define retention, user visibility, deletion, spoofing behavior, and how trusted home/work networks are labeled before enabling collection.

### Conversation concurrency

Status: `later`

- Research queue and interruption models for corrections, follow-ups, and concurrent long-running work.
- Avoid a simple FIFO queue that prevents a user correction from steering active work.
- Define cancellation, supersession, and merge behavior before implementation.

### Runtime reliability

Status: `later`

- Fix root Bun workspace scripts whose current `--cwd` ordering prints Bun usage instead of starting apps.
- Resolve Eve development watcher exhaustion (`EMFILE`) or provide a documented build/start fallback.
- Replace ephemeral quick tunnels with stable development and production endpoints.
- Document local startup, webhook registration, and shutdown in one command or runbook.

### Gmail and Calendar production OAuth

Status: `later`

- Replace Composio-managed consent branding with production OAuth configuration.
- Add connection health, reconnect, and revocation surfaces.

### Production controls

Status: `later`

- Add distributed rate limiting before public launch.
- Upgrade shared service authentication to short-lived asymmetric credentials when deployment boundaries justify it.
- Add tracing, alerting, webhook recovery, secret rotation, backups, and operational runbooks.

### Product expansion

Status: `later`

- Subscription detection and auditing.
- Recurring bills, budgeting, spending guidance, and merchant legitimacy workflows.
- Web alert review, settings, approval history, and connection-health surfaces.
- Durable, user-visible memory for travel, trusted merchants, preferences, and corrections.
