# Sentinel

Sentinel is a personal financial bodyguard and copilot: conversational, context-aware, proactive, and careful with sensitive money actions.

## Apps

- `apps/web`: TanStack Start product UI.
- `apps/api`: Hono API boundary for webhooks, ingestion, risk, and agent tools.
- `apps/agent`: Eve agent authored using the current `agent/` filesystem layout.

## Packages

- `packages/schemas`: Shared Zod 4 contracts.
- `packages/db`: Supabase client helpers and generated database types home.
- `packages/core`: Domain logic for risk, merchants, transactions, memory, and audit.
- `packages/config`: Environment validation.

## Agent integrations

- External app/tool integrations use Composio SDK sessions rather than Vercel Connect.
- Composio is configured through `COMPOSIO_API_KEY` and the OpenAI Responses provider.
- Live web research uses Tavily via `TAVILY_API_KEY` for auditable source discovery, extraction, and cited research.
- Native OpenAI Responses web search remains a later fallback option for model-internal browsing, not the default evidence pipeline.
- Telegram bot delivery uses grammY on the Hono API boundary.
- Plaid bank connectivity uses the official Plaid SDK in `apps/api` and `react-plaid-link` in `apps/web`.
- Supabase browser/server auth flows use `@supabase/ssr`.
