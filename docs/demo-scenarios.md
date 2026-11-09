# Demo transactions

The private Simulation Lab can send either a Wallet observation or a Plaid Sandbox purchase. Choose a location, purchase type, and relative or exact authorization time before sending. Bank purchases go through Plaid's Sandbox webhook and normal investigation queue. Plaid Sandbox's creation API accepts dates but not an authorization timestamp, location, or payment channel. Sentinel adds those fields during sync for simulator-created purchases. The Allbirds preset supplies its public homepage so Sentinel can research official support; it does not supply a support address or an investigation outcome.

Wallet observations appear in recent-purchase answers while waiting for Plaid. When a matching bank transaction arrives, the Wallet observation is linked to it and no longer appears as a separate unmatched purchase. Bank records remain the source for spending totals. Ambiguous matches should be presented as possible duplicates.

The dedicated Google account gets scenario evidence from `bun --env-file=.env scripts/seed-demo-context.ts` in `apps/api`. It adds receipts for Harbor Market and Allbirds, an order number for each receipt, a United flight arrival, and an all-day Chicago team offsite for today's date. The script inserts messages into the mailbox and does not send email or invite attendees. Use `--refresh` to update the receipt timestamps, flight arrival, and all-day event date before a later demo.

The Site's **Reset simulator** control clears purchases created by the simulator, their Wallet observations, and their investigation cases and batches. It also ends the current Telegram agent session, so the next message starts a fresh conversation. Telegram messages remain visible in the chat. The Plaid connection, historical transactions, Gmail and Calendar context, and saved memory remain. If an investigation batch is still running or includes unrelated transactions, reset refuses until it is safe to proceed.

Open **Activity** on the Sentinel home page to follow new purchases, Wallet matches, investigation progress, recorded evidence checks, and alert delivery. It refreshes every few seconds and excludes transactions imported during the initial bank sync. During the initial sync, transactions whose timing is uncertain are omitted. A late historical transaction without a timing marker can still appear as a new arrival.

Example flows:

- Send a Wallet purchase, then ask Sentinel for recent purchases. Send the same merchant and amount as a bank purchase to exercise reconciliation.
- Send the Harbor Market bank purchase to let the agent find the matching receipt and order number in Gmail.
- Send the Allbirds bank purchase from Boston during the all-day Chicago offsite. Sentinel can compare its authorization time and in-person location with the calendar and travel evidence, then ask whether it was you. The Allbirds receipt includes an order number the agent can cite if you ask for a merchant draft.
- Send the flight-conflict purchase to compare a Boston authorization with the Chicago arrival email. The preset's relative time is intended for use soon after refreshing the seeded context.
- Say the Allbirds charge is unrecognized and ask Sentinel to research the merchant's official contact route and prepare a draft. Review the recipient and text in Telegram. Only the Send button can authorize sending. Ask for changes or say no to retire that button. Changes made directly in Gmail invalidate the old button.

The Gmail send check uses the saved draft's message ID to detect edits before sending. It does not prevent an edit in Gmail in the narrow interval between checking the draft and Gmail processing the send. The local quick tunnel and time-sensitive demo evidence are temporary development setup, not production deployment.
