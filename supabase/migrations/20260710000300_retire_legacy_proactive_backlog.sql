-- These jobs predate the webhook-only enqueue boundary. Preserve their history,
-- but prevent historical Sandbox imports from producing future alerts.
update public.proactive_investigation_jobs
set status = 'completed',
    delivery_status = 'suppressed',
    completed_at = coalesce(completed_at, now()),
    lease_token = null,
    lease_expires_at = null,
    failure_code = 'legacy_backlog_retired'
where status in ('queued', 'failed', 'running');
