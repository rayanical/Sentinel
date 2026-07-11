alter table public.proactive_investigation_jobs
  add column dedupe_key text,
  add column delivery_status text not null default 'pending';

update public.proactive_investigation_jobs as jobs
set dedupe_key = transactions.plaid_transaction_id
from public.transactions as transactions
where transactions.id = jobs.transaction_id;

alter table public.proactive_investigation_jobs
  alter column dedupe_key set not null,
  add constraint proactive_investigation_jobs_dedupe_key unique (dedupe_key),
  add constraint proactive_investigation_jobs_delivery_status_check
    check (delivery_status in ('pending', 'delivered', 'suppressed'));
