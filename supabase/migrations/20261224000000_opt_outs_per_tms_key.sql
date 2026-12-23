-- Scope opt_outs by (phone, tms_key_hash) so STOP only blocks
-- a phone number within the same TMS API key / tenant.

alter table public.opt_outs
  add column if not exists tms_key_hash text not null default 'default';

alter table public.opt_outs
  drop constraint if exists opt_outs_phone_key;

create unique index if not exists idx_opt_outs_phone_tms_key
  on public.opt_outs (phone, tms_key_hash);
