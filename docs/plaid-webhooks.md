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

## Initial history and investigation recovery

Sentinel stores the initial transaction history without treating it as a batch of
new purchases. It waits for Plaid's historical-update completion signal before
releasing purchases observed during setup for investigation. The processor also
retries unfinished baselines, including when a completion webhook was missed.
Transactions with only a date near the connection time remain uncertain; an
agent should not alert solely because their timing or merchant is unfamiliar.
Late-arriving history and older pending purchases that later post stay out of the
new-purchase queue.

An authenticated user can retry an owned, failed, undecided investigation batch
with `POST /v1/plaid/proactive-batches/:batchId/retry`. Existing investigation
records are retained. For Wallet purchases, an amount and merchant match without
a precise authorization time is possible evidence, not automatic verification.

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

## Launch a transaction from the demo Site

Set `DEMO_TRANSACTIONS_ENABLED=true` and `PROACTIVE_INVESTIGATIONS_ENABLED=true`
on the API, with `PLAID_ENV=sandbox`. Link an initialized Plaid Sandbox item and
Wallet installation to the same Sentinel user. Configure the Site with that
installation's endpoint and secret, and keep the API and its public webhook URL
reachable.

A bank transaction is created with Plaid's Sandbox API, then Plaid is asked to
fire `SYNC_UPDATES_AVAILABLE`. Sentinel verifies and processes the webhook through
its normal sync and investigation queue. A Wallet event is a separate action.
Plaid's custom Sandbox transaction API accepts dates but does not let the launcher
specify authorization time or location, so a particular Wallet match or location
conflict is not guaranteed.

If the Site reports that the transaction was created but the webhook failed, do
not submit the same transaction again. Check the Plaid webhook configuration and
retry the webhook separately.
