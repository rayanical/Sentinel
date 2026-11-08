# Sentinel

### Your personal financial bodyguard.

Sentinel is a Telegram-first financial copilot that watches your money, understands your context, and investigates unusual activity with your permission.

> "Hey, this Blue Bottle charge in Boston looks weird because you told me you're in Chicago today. Was this you?"

Sentinel is designed to feel like texting a sharp friend who knows your finances: conversational when things are normal, curious when something is unclear, and calm when something looks risky.

## Why Sentinel

Most finance products show you data after the fact. Sentinel connects the data, context, and conversation:

- Ask natural questions about transactions, spending, income, and cash flow.
- Follow up without repeating the whole question.
- Investigate a charge using transaction history, Gmail receipts, Calendar context, and current public research.
- Receive proactive investigation results when new bank activity needs your attention.
- Add immediate Apple Wallet observations as supporting evidence while Plaid catches up.
- Keep identity, private data, provider credentials, and side effects behind a secure API boundary.

This repository contains a working prototype and local demo. Plaid is currently configured for Sandbox, and financial or external actions are intentionally not enabled.

## The Demo

The product surface is Telegram. The web app is the setup and control panel, not a second chat experience.

Try questions like:

```text
What's my most recent transaction?
How much did I spend this week versus get paid?
Compare my Amazon spending with a public benchmark.
Do I have anything on my calendar today?
Search my email for receipts from Amazon.
Investigate my latest transaction.
```

The most compelling flow is a user asking about an unfamiliar charge and Sentinel combining private financial records with relevant Gmail, Calendar, and public evidence before explaining what it found.

## Architecture

![Sentinel architecture](docs/sentinel-architecture.png)

Sentinel uses a deliberately narrow trust boundary:

```mermaid
flowchart LR
    U[User] --> T[Telegram]
    U --> W[Web setup]
    P[Plaid] -->|verified webhooks| H[Hono API]
    T --> H
    W --> H
    S[Apple Wallet Shortcut] -->|authenticated observation| H
    H --> DB[(Supabase Postgres)]
    H --> E[Eve orchestrator]
    E -->|signed tool calls| H
    H --> C[Composio]
    H --> V[Tavily]
    C --> G[Gmail + Google Calendar]
    V --> R[Public research]
```

### The layers

| Layer | Responsibility |
| --- | --- |
| TanStack Start | Authentication, onboarding, Plaid Link, integrations, timezone, Wallet telemetry, and future review surfaces. |
| Hono | The secure API boundary for auth, ownership, webhooks, ingestion, provider access, investigations, and audit logging. |
| Eve | The user-facing conversational orchestrator. It chooses supported tools, adapts its investigation, and writes the final response. |
| Supabase | Postgres, Auth, RLS, normalized transactions, conversation history, investigations, jobs, Wallet observations, and audit records. |
| Shared packages | Zod contracts, database types, auth utilities, and reusable domain logic shared across the apps. |

Eve's Telegram channel resolves linked users through Supabase. Financial and evidence tools call typed Hono endpoints. Hono derives identity from trusted credentials, enforces user ownership, controls secrets, validates inputs, sanitizes outputs, and records safe audit metadata.

## Core Flows

### Conversational finance

1. Telegram delivers a private message to Hono.
2. Hono maps the Telegram chat to an authenticated Sentinel user and persists the message.
3. Eve continues the user's conversation session.
4. Eve either responds directly or calls a typed tool such as `query_transactions`.
5. Hono performs the scoped database operation and returns exact, bounded results.
6. Eve explains the result and Hono persists and sends the reply.

Conversation state is retained for follow-ups, while raw messages remain queryable in Supabase.

### Plaid ingestion

1. The user connects a bank through Plaid Link in the web app.
2. Hono exchanges the public token and stores the access token server-side.
3. The initial sync normalizes transactions into stable inflow/outflow data.
4. Later Plaid webhooks notify Hono that the account changed.
5. Hono verifies the webhook, fetches the changes, applies added/modified/removed records, and advances the sync cursor only after persistence.
6. New eligible activity can enter the proactive investigation queue.

Historical initial-sync data does not generate proactive alerts.

### Adaptive investigation

When a user asks about a charge, Eve can combine several evidence sources instead of following a fixed fraud checklist:

1. Resolve the exact transaction.
2. Check transaction history and duplicate or pending activity.
3. Search Gmail for receipts, orders, and payment notices.
4. Check Calendar when timing, travel, or location context could matter.
5. Use Tavily only for public merchant or benchmark research.
6. Replan after each result and stop when more evidence is unlikely to change the conclusion.
7. Return facts, uncertainty, contradictions, confidence, and a recommended next step.

The first version uses one Eve orchestrator with direct tool calls. Specialist subagents, durable memory, and external financial actions remain future work.

### Apple Wallet telemetry

The API accepts opt-in observations from an Apple Shortcut, but this repository does not include a prebuilt Shortcut. Hono authenticates the installation, validates the timestamp, deduplicates retries, and stores each observation. If enabled, reverse geocoding can resolve a place label.

Sentinel then attempts to reconcile the observation with Plaid:

- `provisional`: matched to a pending Plaid authorization.
- `matched`: matched to a posted Plaid transaction.
- `ambiguous`: multiple plausible transactions; Sentinel refuses to guess.
- `unmatched`: no safe match yet.

The Wallet event is supporting evidence; Plaid remains the ledger source of truth. Pending-to-posted replacements preserve lineage when holds or tips change the final amount. Investigations receive nearby observations within 12 hours of the transaction, including coarse city, region, and country when available. Nearby observations are context, not proof of a match.

A queued proactive batch item with a trusted Wallet match is recorded as likely explained without an alert. Trust requires one qualifying candidate, an exact amount and currency, a strong merchant match, and a Plaid authorization time within 15 minutes of the observation. Sentinel rejects a notification decision containing a trusted match at batch completion. Before delivery, it rechecks cases, excludes late matches, and preserves other eligible cases in a mixed alert. A match can still arrive after the final check but before Telegram delivery; those operations are not atomic.

To try the phone flow:

1. Set `WALLET_TELEMETRY_PUBLIC_URL` to an HTTPS API address reachable from the iPhone. Set `WALLET_SHORTCUT_DOWNLOAD_URL` only if you have published a real Shortcut.
2. In setup, create Wallet telemetry credentials. Save the POST URL and bearer secret; the secret is shown once, and rotation invalidates the previous secret.
3. On the iPhone, create a Wallet transaction automation and a Shortcut that sends a JSON POST to that URL with the `Authorization: Bearer <secret>` header. Include `amount` and an ISO 8601 `timestamp`. Include `merchant` and `currency` when available; both are needed for a trusted match. `card` and `eventId` are optional. Use a stable `eventId` for retries of the same event.
4. Run a test, then refresh setup to check receipt. Verify the automation with a real eligible Wallet transaction on the device. Availability and the fields exposed by the Wallet trigger depend on the device and iOS version.

To provide location context, add a Get Current Location action to the Shortcut and include its latitude and longitude in the JSON. Set `WALLET_GEOCODING_PROVIDER=nominatim` to resolve them to a coarse place for investigations. The location is sampled when the Shortcut runs, so delays and location accuracy can affect the result.

Send only intended fields. The API stores precise `latitude` and `longitude`, `ip`, `ssid`, and `isLocked` when supplied. With `WALLET_GEOCODING_PROVIDER=nominatim`, coordinates are also sent to OpenStreetMap's Nominatim service. Omit these fields if they are not needed. Credential rotation is available; a device disable or removal control is not yet implemented.

## Features In The Prototype

- Telegram conversation with retained follow-up context.
- Exact server-side transaction queries, cash-flow totals, time rates, and calculator-backed arithmetic.
- Plaid Sandbox Link, cursor sync, normalized transaction semantics, and verified webhooks.
- Gmail and Google Calendar evidence through Composio.
- Auditable current public research through Tavily.
- Manual and proactive investigation lifecycle plumbing.
- Apple Wallet telemetry ingestion, reverse geocoding, and Plaid reconciliation.
- Supabase Auth, RLS, user-scoped service operations, and sanitized audit logs.
- TanStack Start setup UI for connections, timezone, Telegram, Plaid, and Wallet telemetry.

## Security Principles

- The model cannot choose the authenticated user, account owner, raw table, or provider credential.
- Every private query is scoped by trusted user identity in Hono.
- Plaid access tokens, service-role keys, provider keys, and bot tokens remain server-side.
- Gmail, Calendar, and transaction evidence cannot be forwarded into public research queries.
- Telegram finance responses are restricted to private linked chats.
- Financial actions, external messages, account changes, and memory writes are approval-gated.
- Audit logs record operational metadata without duplicating sensitive financial or message content.

## Repository Layout

```text
apps/
  web/       TanStack Start setup and control panel
  api/       Hono API, webhooks, ingestion, provider boundaries
  agent/     Eve orchestrator, tools, and investigation skill
packages/
  schemas/   Shared Zod contracts
  db/        Supabase client and database types
  core/      Shared auth and domain utilities
  config/    Environment validation
supabase/
  migrations/ Database schema, RLS, RPCs, and job state
  seed.sql    Local development data
docs/
  backlog.md Product and engineering roadmap
```

## Local Development

Prerequisites:

- Bun
- Local Supabase, such as the existing OrbStack stack
- Plaid Sandbox credentials
- Telegram bot credentials
- OpenAI, Eve, Composio, and Tavily credentials for their respective features
- `cloudflared` for phone and webhook testing

Install dependencies:

```sh
bun install
```

Use `.env.example` as a template. Put only `VITE_*` values in `apps/web/.env`; keep provider keys and server credentials in `apps/api/.env` and `apps/agent/.env`. Never commit local `.env` files.

Start the local services in separate terminals:

```sh
bun run dev:api
bun run dev:agent
bun run dev:web
```

Default local endpoints:

- Web: `http://localhost:3000`
- Hono: `http://localhost:8787`
- Eve: `http://localhost:2000`

For Plaid and phone testing, expose Hono through a temporary tunnel:

```sh
bun run tunnel:api
```

For Telegram, expose Eve on port 2000 through a separate HTTPS tunnel. Set
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET_TOKEN` in the agent's
environment, then register the tunnel's `/eve/v1/telegram` URL with Telegram
using that secret. The secret must be nonempty and match Telegram's webhook
`secret_token`. Generate a link code in Sentinel setup and send it to the bot.
The Eve and Hono processes both need the same `SENTINEL_AGENT_AUTH_SECRET`.

```sh
cloudflared tunnel --url http://localhost:2000
curl -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H 'Content-Type: application/json' \
  -d "{\"url\":\"https://YOUR_AGENT_TUNNEL/eve/v1/telegram\",\"secret_token\":\"${TELEGRAM_WEBHOOK_SECRET_TOKEN}\",\"allowed_updates\":[\"message\",\"callback_query\"]}"
```

The Telegram channel is currently intended for a single-user demo. Concurrent
relinking, in-flight responses during relinking, and callback ownership changes
need additional safeguards before multi-tenant use. Do not use this setup for
real users until those protections are implemented and verified.

Intermediate research and investigation progress messages are currently
disabled. Final proactive investigation alerts are delivered through Eve.

## Verification

```sh
bun run check
bun test
bun run typecheck
bun run --cwd apps/web --bun build
```

The API also includes local harnesses for Plaid Sandbox, proactive investigations, and Wallet-to-Plaid reconciliation.

## Roadmap

The current prototype proves the core plumbing. The next product work is focused on trust and investigation quality:

1. Make manual investigation target resolution and interrupted-run recovery completely reliable.
2. Verify the Wallet automation on a real device and improve evidence privacy and delivery race handling.
3. Add evals for grounding, privacy leakage, confidence calibration, and false-positive alerts.
4. Design durable conversation concurrency, user-visible memory, and approval workflows.
5. Add subscriptions, recurring bills, budgeting, merchant legitimacy, and richer alert review.
6. Replace local quick tunnels and provider-managed consent with production deployment and branded OAuth.

For deeper engineering guidance, see [`AGENTS.md`](AGENTS.md) and the living backlog in [`docs/backlog.md`](docs/backlog.md).
