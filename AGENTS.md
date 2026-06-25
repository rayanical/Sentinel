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
- grammY in `apps/api` for Telegram bot webhooks.
- Composio SDK in `apps/agent` for external app/tool integrations.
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

## Minimal End-to-End Plan

The first thin slice should prove the real product loop:

1. Supabase schema for users, Telegram links, Plaid items, accounts, transactions, memory, investigations, and audit logs.
2. Supabase SSR auth in `apps/web`.
3. Plaid Sandbox Link flow:
   - create link token in Hono
   - launch Link in TanStack Start
   - exchange public token in Hono
   - store item/access token server-side
4. Pull transactions once with Plaid `/transactions/sync`.
5. Persist normalized transactions to Supabase.
6. Telegram webhook receives a message and maps `chat_id` to a user.
7. Eve orchestrator answers a basic private-data question from Telegram using internal tools, for example: "show my latest transactions".
8. Add one simple anomaly path after the data loop works.

No subagents in the first slice. Use the main orchestrator plus direct tools only.

Avoid building the full chat experience, full fraud engine, or multi-agent investigation system before this slice works end to end.

Acceptance criteria for the first slice:

- A user can sign in locally through the web app.
- A user can connect a Plaid Sandbox account through Link.
- The API exchanges the Plaid public token and stores server-only Plaid item data.
- The API can run one `/transactions/sync` pull and persist normalized transactions.
- Telegram webhook ingestion validates the configured secret and records or resolves a Telegram chat mapping.
- The orchestrator can answer "show my latest transactions" using stored private transaction data, not mock data.
- Every server-side operation writes enough audit data to explain what happened.
- No external financial or messaging side effect occurs without explicit approval.
- `bun run typecheck`, `bun run check`, relevant web build, and relevant agent checks pass.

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
