# Supermemory for Sentinel

Sentinel uses `@supermemory/eve@0.2.0-rc.1` with Eve `1.0.0-rc.6`.
Set `SUPERMEMORY_API_KEY` in the agent's server-side environment. The key is
read at runtime and must not be committed or exposed to the web app.

The `supermemory` slot uses a stable namespace and resolves its scope from the
authenticated Sentinel user ID. Telegram and proactive sessions for the same
user share memory. Unauthenticated sessions have no memory scope. Changing the
namespace changes the memory partition.

The provider recalls relevant memory before each turn and captures completed
turns automatically. It sends the full user and assistant turn text to
Supermemory. The extraction instructions favor durable preferences, goals,
life context, corrections, and investigation outcomes over individual
financial records. Those instructions do not redact the source conversation.
Sentinel's database remains authoritative for transactions and investigations.

The provider's forget tools remove derived memories but retain source
conversation documents. A request to forget a fact therefore does not provide
full deletion of the underlying conversation. Do not describe it as complete
erasure. Source-aware deletion, memory-write audit records, and verified
callback ownership remain necessary before production use.

References: [Supermemory's Eve provider](https://github.com/supermemoryai/eve-supermemory)
and [Eve memory documentation](https://github.com/vercel/eve/blob/main/docs/memory/index.mdx).
