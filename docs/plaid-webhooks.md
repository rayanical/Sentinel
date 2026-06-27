# Plaid webhook operations

Plaid must be configured with a public HTTPS URL whose exact path is
`/webhooks/plaid`. Set the complete URL in `PLAID_WEBHOOK_URL`; Sentinel passes
it into initial Link token creation. Plaid webhook authenticity comes only from
the `Plaid-Verification` ES256 JWT and its signed raw-body hash.

Webhook requests are verified, inserted into `plaid_webhook_events`, and
acknowledged before processing. A long-running Bun API drains the inbox once per
minute in addition to starting a best-effort task for each delivery. The database
inbox remains the source of truth. Serverless deployments must schedule a request
at least once per minute:

```sh
curl -X POST \
  -H "Authorization: Bearer $PLAID_WEBHOOK_PROCESSOR_TOKEN" \
  https://api.example.com/internal/plaid/webhooks/process
```

Use a random token of at least 32 characters. This processor token protects the
internal drain endpoint; it is not a Plaid webhook shared secret. Failed and
expired processing leases are retried by later drains. An authenticated user
can also retry an owned event with
`POST /v1/plaid/webhook-events/:eventId/retry`.

## Live Sandbox harness

Apply the latest Supabase migrations and run the API at the public webhook URL.
The harness creates and removes its own Supabase Auth user unless an existing
user ID is explicitly supplied. Then run:

```sh
PLAID_SANDBOX_HARNESS=1 \
bun --cwd apps/api run harness:plaid-sandbox
```

The opt-in harness uses Plaid's `user_transactions_dynamic` account and Sandbox
APIs only. It exchanges a public token server-side, performs the initial sync,
forces a dynamic refresh, waits for a verified webhook-driven sync, verifies
the Item sync advances, observes pending reconciliation when Sandbox produces
it, replays sync to prove transaction deduplication, confirms the Telegram-facing
responder can read the data, and removes the Plaid Item plus disposable user
data. It never prints or returns an access token.
