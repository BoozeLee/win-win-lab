-- Supabase migration for Ko-fi supporter tracking
-- Run this in Supabase SQL Editor

create table if not exists kofi_supporters (
  kofi_user_id text primary key,
  tier_name text not null,
  tier_monthly_price_cents int not null default 0,
  started_at timestamptz not null,
  expires_at timestamptz,
  is_active boolean generated always as (
    expires_at is null or expires_at > now()
  ) stored,
  last_sync timestamptz not null default now(),
  raw_webhook_json jsonb not null
);

create index if not exists idx_kofi_supporters_expires_at on kofi_supporters (expires_at) where expires_at is not null;
create index if not exists idx_kofi_supporters_is_active on kofi_supporters (is_active);

-- Row Level Security: service role only (frontend uses client-side check via status API)
alter table kofi_supporters enable row level security;

-- Only service role can read/write (bypasses RLS)
create policy "Service role full access" on kofi_supporters
  for all
  to service_role
  using (true)
  with check (true);

-- Public read for status API (via service role, not anon)
-- Anon role has no access by default

-- Enable realtime (optional, for future live updates)
-- alter publication supabase_realtime add table kofi_supporters;
