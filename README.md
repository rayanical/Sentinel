<div align="center">
  <img src="apps/web/public/sentinel-mark.svg" alt="Sentinel logo" width="72">

# Sentinel

**A personal financial agent that keeps an eye on your money.**

[How it works](#how-it-works) · [Get started](#get-started) · [Run the demo](#run-the-demo) · [Repository](#repository)
</div>

Sentinel is a Telegram-first financial copilot. Ask about your spending or an unfamiliar purchase, and Sentinel can combine bank transactions with receipts, calendar events, Wallet observations, and public research to help you understand what happened and what to do next.

> [!NOTE]
> Sentinel is a local prototype. Bank connectivity uses Plaid Sandbox, and the current Telegram setup is intended for a single-user demo. Multi-user security, reliable hosted operations, and production financial integrations need further work.

## What Sentinel can do

- **Answer questions about money.** Query transactions, spending, income, and cash flow in Telegram, with follow-up questions in the same conversation.
- **Investigate new activity.** Examine each Plaid sync as a batch, adaptively gather useful evidence, save findings for individual transactions, and decide whether to send a consolidated alert.
- **Use your context.** Search connected Gmail and Google Calendar, check Wallet observations, and research merchants or support channels with Tavily.
- **Help you take the next step.** Record whether a transaction is recognized, revisit an investigation, and prepare a merchant or bank message. Gmail drafts require review; sending is authorized through the Telegram Send button.
- **Remember useful context.** Eve's Supermemory integration recalls and captures user preferences, goals, and relevant personal context across conversations and investigations. Exact transactions and investigation state remain in the database.
- **Show the flow.** The web app provides account setup, connections, and a live activity view for new purchases, Wallet matches, investigations, and alerts.

## How it works

```mermaid
flowchart LR
  U[User] --> T[Telegram]
  U --> W[Web app]
  T --> E[Eve agent]
  W --> A[Hono API]
  P[Plaid webhooks] --> A
  S[Wallet Shortcut] --> A
  E -->|Authenticated tools| A
  E <--> M[Supermemory]
  A <--> D[(Supabase)]
  A --> C[Composio]
  C --> G[Gmail and Calendar]
  A --> V[Tavily]
  A -->|Investigation jobs| E
  E -->|Alerts and follow-ups| T
```

Plaid transactions are synced into Supabase. Initial history is treated as a baseline rather than a stream of new alerts. Later syncs produce batches for Eve to investigate. A trusted Wallet match can explain a purchase before an investigation; nearby Wallet location can also provide context for other purchases. Plaid remains the source for bank transaction totals.

The Hono API binds tool calls to the authenticated Sentinel user and owns provider credentials, transaction data, and investigation records. Eve handles conversation, reasoning, and tool selection. Its native Telegram channel delivers messages and proactive findings.

## Get started

### Prerequisites

- [Bun](https://bun.sh/) and a local Supabase stack, such as Supabase running with OrbStack or Docker.
- Plaid Sandbox and Telegram bot credentials.
- OpenAI and Supermemory API keys. Gmail and Calendar use Composio; public research uses Tavily.
- `cloudflared` or another HTTPS tunnel for Telegram webhooks, Plaid webhooks, and phone access.

### Configure and run

1. Install dependencies and start local Supabase:

   ```sh
   bun install
   bunx supabase start
   ```

2. Use [.env.example](.env.example) as the configuration reference. Set frontend `VITE_*` values in `apps/web/.env`, API credentials in `apps/api/.env`, and agent credentials in `apps/agent/.env`. Keep server keys out of frontend variables and version control. Both API and agent need the same `SENTINEL_AGENT_AUTH_SECRET`.

   Set `PLAID_ENV=sandbox` for the demo. Configure `SUPERMEMORY_API_KEY` in the agent environment. Enable `PROACTIVE_INVESTIGATIONS_ENABLED` for background investigations and `DEMO_TRANSACTIONS_ENABLED` for the simulator.

3. Start the services in separate terminals:

   ```sh
   bun run dev:api
   bun run dev:agent
   bun run dev:web
   ```

   The web app defaults to `http://localhost:3000`, the API to `http://localhost:8787`, and Eve to `http://localhost:2000`.

4. Create an account in the web app, connect Plaid Sandbox, Gmail, and Calendar, then generate a Telegram link code. Expose Eve over HTTPS and register its `/eve/v1/telegram` endpoint with Telegram using `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET_TOKEN`. Expose the API over HTTPS for Plaid webhooks and Wallet telemetry. See [Plaid webhook setup](docs/plaid-webhooks.md) for the sync and webhook details.

5. Open the bot in Telegram and send the link code. Try asking, “What were my recent transactions?” or “Can you investigate that charge?”

> [!IMPORTANT]
> API keys, Plaid tokens, Telegram bot credentials, and Supabase service-role credentials belong on the server. The Telegram webhook secret must match the secret registered with Telegram.

## Run the demo

The private Simulation Lab can send Wallet observations and Plaid Sandbox purchases through Sentinel's normal ingestion and investigation paths. The web app's **Activity** view shows new purchases and their progress; it omits the initial transaction history import.

The demo includes a Wallet purchase that can reconcile with a bank transaction, a purchase with a Gmail receipt, and purchases whose locations can be compared with Calendar or flight context. The agent chooses which evidence to examine and whether to notify. The simulator supplies timing and location metadata that Plaid's Sandbox transaction-creation API does not provide.

Set `WALLET_TELEMETRY_PUBLIC_URL` to the public API URL and configure `WALLET_SHORTCUT_DOWNLOAD_URL` with the published Shortcut link. The Wallet setup screen provides the installation credentials needed by the Shortcut or simulator.

**Reset simulator** removes simulator purchases and related cases, batches, and Wallet observations. It starts a fresh Eve Telegram session. Telegram's visible message history, bank connections, other transactions, Google evidence, and saved memories remain.

See [Demo transactions](docs/demo-scenarios.md) for fixture seeding, scenario details, and reset behavior.

## Repository

| Path | Purpose |
| --- | --- |
| `apps/web` | TanStack Start setup, connections, and activity UI |
| `apps/api` | Hono API, Plaid sync, webhooks, evidence integrations, and investigation persistence |
| `apps/agent` | Eve agent, native Telegram channel, memory slot, tools, and investigation skill |
| `packages` | Shared schemas, database types, configuration, and domain utilities |
| `supabase/migrations` | Database schema and migrations |
| `docs` | Demo instructions, webhook setup, investigation actions, and backlog |

## Development checks

```sh
bun run check
bun run typecheck
bun test
bun run --cwd apps/web build
bun run --cwd apps/agent info
```

For investigation actions and Gmail draft approvals, see [Investigation actions](docs/investigation-actions.md). For memory setup and limitations, see [Supermemory for Sentinel](docs/supermemory-eve-assessment.md). The current roadmap lives in [docs/backlog.md](docs/backlog.md).
