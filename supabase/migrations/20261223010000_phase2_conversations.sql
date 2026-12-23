-- Phase 2 schema additions: conversation state machine, expiring lock,
-- encrypted per-conversation TMS API key, and per-write idempotency guard.

alter table public.conversations
  add column if not exists state text not null default 'AWAITING_SLOT',
  add column if not exists pending_action text,
  add column if not exists pending_payload jsonb,
  add column if not exists tms_api_key_enc text,
  add column if not exists locked_until timestamptz,
  add column if not exists turn_count integer not null default 0,
  add column if not exists is_eval boolean not null default false;

-- Prevent duplicate TMS writes for the same shipment + idempotency_key,
-- while still allowing different later writes (different action or payload).
create unique index if not exists idx_timeline_events_unique_write
  on public.timeline_events (shipment_id, idempotency_key)
  where idempotency_key is not null;
