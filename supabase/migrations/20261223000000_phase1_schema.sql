-- Phase 1 schema for Dellivery NDR Rescue Agent
-- All tables have Row Level Security (RLS) enabled with no anon/public policies;
-- server-side Next.js API routes use SUPABASE_SECRET_KEY.

create extension if not exists pgcrypto;

create table if not exists public.shipments (
  id uuid primary key default gen_random_uuid(),
  awb text not null unique,
  ndr_id text not null unique,
  brand text not null,
  reason_code text not null,
  courier_remark text,
  attempt_no integer not null default 1,
  attempted_at timestamptz not null,
  payment_mode text not null,
  cod_amount integer not null default 0,
  customer_name text not null,
  customer_phone text not null,
  preferred_language text,
  address_line1 text not null,
  city text not null,
  pincode text not null,
  items jsonb not null default '[]'::jsonb,
  status text not null default 'open',
  outcome text,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_shipments_status on public.shipments (status);
create index if not exists idx_shipments_reason_code on public.shipments (reason_code);
create index if not exists idx_shipments_customer_phone on public.shipments (customer_phone);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  awb text not null,
  language text not null,
  status text not null default 'active',
  taken_over_by text,
  reminder_sent_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_conversations_shipment_id on public.conversations (shipment_id);
create index if not exists idx_conversations_status on public.conversations (status);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender text not null check (sender in ('customer', 'agent', 'ops')),
  body text not null,
  template_id text,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation_created on public.messages (conversation_id, created_at);

create table if not exists public.timeline_events (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  awb text not null,
  event_type text not null,
  idempotency_key text,
  payload jsonb not null default '{}'::jsonb,
  tms_response jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_timeline_events_shipment_created on public.timeline_events (shipment_id, created_at);
create index if not exists idx_timeline_events_idempotency_key on public.timeline_events (idempotency_key);

create table if not exists public.opt_outs (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  awb text,
  reason text,
  tms_synced boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.sync_state (
  id text primary key,
  ndr_status text not null default 'open',
  next_page integer not null default 1,
  last_run_at timestamptz,
  total_synced integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.sync_state (id, ndr_status, next_page, total_synced)
values ('ndr_open', 'open', 1, 0)
on conflict (id) do nothing;

alter table public.shipments enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.timeline_events enable row level security;
alter table public.opt_outs enable row level security;
alter table public.sync_state enable row level security;
