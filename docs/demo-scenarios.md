# Demo transactions

The private Simulation Lab can send either a Wallet observation or a Plaid Sandbox purchase. Choose a location, purchase type, and relative or exact authorization time before sending. Bank purchases go through Plaid's Sandbox webhook and normal investigation queue. Plaid Sandbox's creation API accepts dates but not an authorization timestamp, location, or payment channel. For this demo only, Sentinel adds those fields during sync and labels their source as simulated in investigation data.

Wallet observations appear in recent-purchase answers while waiting for Plaid. When a matching bank transaction arrives, the Wallet observation is linked to it and no longer appears as a separate unmatched purchase. Bank records remain the source for spending totals. Ambiguous matches should be presented as possible duplicates.

The dedicated demo Google account contains synthetic evidence created by `bun --env-file=.env scripts/seed-demo-context.ts` from `apps/api`. The script adds a Harbor Market receipt for $24.60, a Chicago arrival, and a Chicago meeting spanning approximately 30 minutes before to 90 minutes after seeding. It does not send emails or invite attendees. The records identify themselves as synthetic. If testing later, the meeting may no longer overlap the simulated authorization time; use the exact-time selector to place the purchase inside the meeting, or run the script with `--refresh` to add a fresh set of evidence.

Example flows:

- Send a Wallet purchase, then ask Sentinel for recent purchases. Send the same merchant and amount as a bank purchase to exercise reconciliation.
- Send the Harbor Market bank purchase to let the agent find the receipt in Gmail.
- Send the Boston Blue Bottle bank purchase while the Chicago meeting is in progress. Sentinel can compare its simulated time and in-person location with the calendar and travel evidence, then ask whether it was you. A calendar event or itinerary is evidence, not proof of your actual whereabouts.
- Say the Blue Bottle charge is unrecognized and ask Sentinel to research the merchant's official contact route and prepare a draft. Review the recipient and text in Telegram. Only the Send button can authorize sending. Ask for changes or say no to retire that button. Changes made directly in Gmail invalidate the old button.

The Gmail send check uses the saved draft's message ID to detect edits before sending. It does not prevent an edit in Gmail in the narrow interval between checking the draft and Gmail processing the send. The local quick tunnel and time-sensitive demo evidence are temporary development setup, not production deployment.
