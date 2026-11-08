# Sentinel Agent Guidance

## Product North Star

Sentinel is a personal financial bodyguard and copilot. It is not just a fraud detector or finance dashboard. The product should feel like texting a sharp friend who understands the user's money, context, habits, travel, subscriptions, and risk.

The core emotion is: this thing has my back.

Sentinel should proactively notice unusual financial events, investigate them using private evidence, explain findings casually and clearly, and help the user act safely. It should handle fraud, budgeting, subscriptions, recurring bills, spending breakdowns, current finance questions, merchant legitimacy, memory, travel/location context, and follow-up conversation without sounding like a rigid bot.

Example tone:

> Hey, this Blue Bottle charge in Boston looks weird because you told me you're in Chicago today. Was this you?

## Engineering Defaults

- Prefer simple, maintainable solutions over overengineering.
- Before starting a task, check whether any installed skill applies and use it when relevant.
- For large tasks, make a concise plan before editing files.
- If requirements are ambiguous or there are major tradeoffs, ask brief clarifying questions before proceeding.
- Keep changes scoped to the request and the current architecture.
- Use existing repo patterns before adding new abstractions.
- Do not add dependencies unless they solve a near-term implementation problem.
- Use structured schemas and typed boundaries for sensitive financial data.
- Treat financial actions, memory writes, external messages, and account changes as approval-gated operations.

## Codex Orchestration Model

Use the main Sentinel thread as the orchestrator for planning, architecture decisions, interface contracts, review, and integration sequencing.

Use separate Codex implementation threads for bounded slices only after the shared contract is clear. Name threads clearly, for example:

- `Sentinel Thread 1 - Supabase Schema/RLS`
- `Sentinel Thread 2 - Hono Plaid API`
- `Sentinel Thread 3 - Web Auth + Plaid Link`
- `Sentinel Thread 4 - Telegram + Agent Tool Loop`

The orchestrator should:

- create focused implementation threads with explicit scope and acceptance criteria
- avoid doing implementation work that belongs to an active implementation thread
- poll implementation threads with thread tools when active coordination is needed
- steer implementation threads when they are blocked or drifting
- review their results before starting dependent slices
- merge or ask for fixes only after verification is clear

Implementation threads should:

- work in their assigned slice only
- avoid broad architecture changes
- avoid pushing unless explicitly asked
- report commands run, files changed, verification results, and blockers

Do not parallelize too early. For the first slice, define the schema/RLS contract before spinning up API, web, Telegram, or agent-loop implementation threads.

### Subagent model limits

- Use only `gpt-6.1-terra` (maximum `medium` reasoning effort) or `gpt-6-luna` (any available reasoning effort) for spawned agents.
- Never spawn `gpt-6.1-sol` or `gpt-6-astra` agents.
- When a skill's default conflicts, override it with an allowed model or do the work without a subagent.

## Stack

Runtime and workspace:

- Bun
- TypeScript 7 native RC
- Biome
- Zod 4

Apps:

- `apps/web`: TanStack Start product UI for auth, onboarding, settings, Plaid Link, account connection status, alerts review, and approval surfaces. Do not build a separate chat UI here for the initial product.
- `apps/api`: Hono API boundary for webhooks, ingestion, Plaid, Telegram, risk APIs, user context endpoints, and agent tools.
- `apps/agent`: Eve agent app using the nested `agent/` filesystem layout.

Packages:

- `packages/schemas`: Shared Zod contracts.
- `packages/db`: Supabase client helpers and generated database types.
- `packages/core`: Domain logic for risk, merchants, transactions, memory, and audit.
- `packages/config`: Environment validation.

Core services and dependencies:

- Supabase for Postgres, auth/session data, RLS, audit logs, transaction store, and memory store.
- Plaid official SDK in `apps/api` for bank connectivity, starting with Plaid Sandbox.
- `react-plaid-link` in `apps/web` for Link.
- TanStack Query in `apps/web` for authenticated server-state caching, mutations, and targeted invalidation.
- grammY in `apps/api` for Telegram bot webhooks.
- Composio SDK in `apps/api` for authenticated external evidence integrations. Eve calls thin Hono-backed tools and never executes Composio directly.
- Tavily in `apps/agent` for auditable web research.
- Native OpenAI Responses web search is a fallback option, not the default evidence pipeline.
- Vercel Workflow and Sandbox remain available for durable/scheduled work and isolated execution.

Primary conversational UX:

- Telegram is the chat surface for the initial product.
- TanStack Start is the setup, account, review, and approval UI.
- Do not duplicate Telegram with an in-app chat screen unless the product direction explicitly changes.

## Agent Architecture

Use one user-facing Sentinel orchestrator by default. The orchestrator owns conversation state, product tone, safety policy, final synthesis, and user-facing responses.

Do not create one agent per API. Plaid, Telegram, Supabase, Tavily, and Composio are tools or service boundaries, not agents.

Use specialist subagents only for bounded reasoning jobs that benefit from separate context, parallelism, or specialized prompts:

- Merchant investigator: merchant legitimacy, web evidence, location, complaints, receipts.
- Private context investigator: calendar, email, travel, location, and user-provided context through approved tools.
- Transaction pattern analyst: historical spending, account behavior, amount/time/location anomalies.
- Subscription auditor: recurring billing, duplicate charges, cancellation/renewal clues.
- Search researcher: open-web research when a question needs current external evidence.

Recommended flow:

1. Orchestrator receives the user request or proactive alert.
2. Simple cases use direct tools only.
3. Complex or low-confidence cases enter investigation mode.
4. Investigation mode fans out to specialist subagents when useful.
5. Specialists return structured findings with evidence and confidence.
6. Orchestrator combines findings into a concise explanation and recommended next action.
7. Any sensitive action requires explicit approval and audit logging.

Use deterministic code for irreversible or security-sensitive routing:

- fraud escalation
- card/account actions
- external messages
- memory writes
- audit persistence
- token storage
- webhook verification

Agents can investigate and recommend. Code enforces policy, permissions, approvals, and auditability.

## Context Model

Keep conversation state compact. Do not pass full raw transcripts into every tool or agent path by default.

Use a small context object for agent-facing work:

- `ThreadSummary`: a rolling summary of durable facts, unresolved user intents, recent decisions, and current task state.
- `ConversationContext`: the current user id, channel, session/thread id, user-visible locale/timezone if known, relevant memory ids, recent message window, and active approval state.

Raw messages, tool traces, and audit logs should stay queryable in storage, but the orchestrator should receive concise context unless the task explicitly needs deeper history.

## Approval Policy

Separate tool actions by risk:

- Read: fetch internal records, retrieve transactions, inspect user context, search existing memory. Allowed without extra approval when the user is authenticated and authorized.
- Draft: prepare a message, recommendation, dispute text, investigation summary, or memory update proposal. Allowed without external side effects.
- Context: ask the user a clarification question or request missing connection/permission. Allowed.
- External side effect: send a Telegram message proactively, modify memory, start a dispute, contact a merchant, change account/card state, trigger a financial action, or write security-sensitive state. Requires explicit approval and audit logging.

When unsure, classify an action as an external side effect.

## Current Product Status

The minimal end-to-end product loop is complete and has been exercised through the live Telegram surface.

Completed foundation:

- Supabase auth, schema, RLS, user profiles, timezone ownership, and sanitized audit logging.
- Minimal TanStack Start setup UI for authentication, Plaid, Telegram, and profile configuration. Telegram remains the only chat surface.
- TanStack Query for user-scoped web server state, mutations, retries, and cache invalidation without putting credentials in query keys.
- Plaid Sandbox Link, public-token exchange, server-only token storage, initial transaction sync, cursor-based incremental sync, normalized inflow/outflow amounts, and verified transaction webhooks.
- Telegram one-time account linking, private-chat enforcement, authenticated webhook ingestion, and safe error handling.
- Eve conversational orchestration with retained conversation continuation and natural follow-up handling.
- A production-shaped `query_transactions` tool with trusted identity binding, structured filters, aggregates, stable pagination, timezone-aware date presets, exact rate normalization, and removed-transaction filtering.
- A bounded calculator tool for exact arithmetic that should not be delegated to model mental math.
- Tavily research with sanitized evidence and source URLs for current public information.
- Read-only Google Calendar evidence through Composio behind authenticated Hono routes, including profile-timezone date resolution.
- Read-only Gmail connection and native Gmail search through Composio behind authenticated Hono routes, including complete readable message bodies, MIME/HTML normalization, sanitized audits, and a hard result cap of 10.
- Automated tests covering private identity boundaries, transaction semantics, webhook verification, audit sanitization, Calendar and Gmail normalization, and agent-to-Hono tool boundaries.
- Live proactive investigation plumbing: incremental Plaid webhooks enqueue idempotent, leased jobs for newly posted outflows; Eve investigates in a fresh trusted session and delivers progress plus a final plain-text result to the user's private Telegram chat when the server-only local testing flag is enabled.

The system can currently connect a user to Plaid, Telegram, Calendar, and Gmail, then answer conversational questions using private transactions, private contextual evidence, exact calculations, and current public research.

## Remaining Roadmap

Use [`docs/backlog.md`](docs/backlog.md) as the prioritized living backlog for demo blockers, Wallet telemetry, investigation quality, and deferred production work.

The next priority is the first manual investigation vertical slice. Do not add more integrations before proving this loop.

### 1. Manual Investigation

Build one orchestrator-owned path:

1. The user asks Sentinel to investigate a transaction or suspicious event.
2. Eve fetches the transaction and relevant historical patterns.
3. Eve searches Gmail and Calendar when private context is useful.
4. Eve uses Tavily only when public merchant or benchmark evidence is needed.
5. Tools return structured evidence; Eve produces findings, confidence, contradictions, unanswered questions, and a recommended next action.
6. The user receives a concise, evidence-backed Telegram explanation.

Start with one orchestrator and direct tools. Do not introduce investigation subagents until the single-agent evidence workflow is proven and context pressure or parallel reasoning clearly justifies specialists.

### 2. Proactive Investigations

- Start durable investigation work from eligible Plaid transaction webhook events.
- Add idempotency, retries, deduplication, notification cooldowns, and evidence persistence.
- Let Eve decide whether evidence merits a user-facing alert; do not rebuild a rigid deterministic fraud-rules engine.
- Keep deterministic code responsible for permissions, workflow state, delivery policy, and auditability.

### 3. Decisions And Approvals

- Support user outcomes such as recognized, unrecognized, remind later, and investigate further.
- Add approval-gated drafts and later external actions such as dispute guidance or merchant outreach.
- Never perform financial, messaging, memory, or account-changing side effects without explicit approval and audit logging.

### 4. Memory And Context

- Design deliberate durable memory for travel, trusted merchants, recurring situations, preferences, and user corrections.
- Keep raw conversation history separate from extracted durable facts.
- Give users visibility and control over retained memory.

### 5. Production Operations

- Deploy web, Hono, Eve, and durable workflow infrastructure.
- Replace temporary Cloudflare quick tunnels with stable production endpoints.
- Move Plaid through Development and Production readiness.
- Replace Composio-managed Google consent with branded OAuth before production launch.
- Add monitoring, tracing, webhook recovery, secret rotation, backups, and operational runbooks.

### 6. Product Expansion

- Subscription detection and auditing.
- Budgeting, spending guidance, recurring bills, and merchant legitimacy research.
- Web alert review, settings, approval history, and connection-health surfaces.
- Add integrations only when a validated investigation or user workflow requires them.

### 7. Evals

- Build datasets for fraud and non-fraud scenarios, missing evidence, and contradictory evidence.
- Measure tool selection, privacy leakage, evidence grounding, confidence calibration, false-positive alert rate, and response usefulness.
- Run evals before enabling broad proactive notifications.

## Verification

Run relevant checks before handing back code:

- `bun run typecheck`
- `bun run check`
- `bun run --cwd apps/web build` when web code changes
- `bun run --cwd apps/agent info` when agent code changes
- `bun run --cwd apps/agent build` when agent runtime changes

## Environment

Important env vars live in `.env.example`. Keep frontend-safe values separate from server-only secrets.

Never expose these to client code:

- `SUPABASE_SERVICE_ROLE_KEY`
- `DATABASE_URL`
- `PLAID_SECRET`
- `COMPOSIO_API_KEY`
- `TAVILY_API_KEY`
- `OPENAI_API_KEY`
- `TELEGRAM_BOT_TOKEN`

Plaid starts in Sandbox:

- `PLAID_ENV=sandbox`

Telegram webhooks should validate:

- `TELEGRAM_WEBHOOK_SECRET`

## Product Voice

Sentinel should be casual, direct, and protective. It should explain reasoning without sounding like a bank support script. It should be clear about uncertainty and should distinguish facts, inferences, and recommended actions.

Good responses are:

- specific
- short enough to read in chat
- evidence-backed
- calm under risk
- explicit about what happens next

Avoid:

- generic dashboard language
- vague fraud warnings
- overconfident conclusions
- noisy financial jargon
- taking action without approval
