-- Plaid creates a separate posted transaction and links it to its pending
-- predecessor. Keep the predecessor for history, but hide it from active
-- transaction queries and aggregates as soon as the posted replacement exists.
update public.transactions as pending_transaction
set removed_at = now()
from public.transactions as posted_transaction
where pending_transaction.user_id = posted_transaction.user_id
  and pending_transaction.plaid_item_id = posted_transaction.plaid_item_id
  and pending_transaction.plaid_transaction_id = nullif(
    posted_transaction.metadata->>'pendingTransactionId',
    ''
  )
  and pending_transaction.pending is true
  and pending_transaction.removed_at is null
  and posted_transaction.pending is not true
  and posted_transaction.removed_at is null;
