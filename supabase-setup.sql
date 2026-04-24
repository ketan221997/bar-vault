-- ============================================================
--  BAR VAULT — Supabase Database Setup
--  Run this entire script in:
--  Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

-- 1. INVENTORY TABLE
create table if not exists inventory (
  id          bigserial primary key,
  name        text not null,
  category    text not null default 'Other',
  quantity    numeric not null default 0,
  unit        text not null default 'bottles',
  capacity    numeric not null default 1,
  min_stock   numeric,
  created_at  timestamptz default now()
);

-- 2. CONSUMPTION LOG TABLE
create table if not exists consumption_log (
  id          bigserial primary key,
  item_id     bigint references inventory(id) on delete set null,
  item_name   text not null,
  category    text,
  amount      numeric not null,
  unit        text,
  date        date not null default current_date,
  note        text,
  created_at  timestamptz default now()
);

-- 3. ENABLE ROW LEVEL SECURITY (allow public read/write for anon key)
--    For a private bar, you can add auth later. For now, open access:
alter table inventory enable row level security;
alter table consumption_log enable row level security;

create policy "Allow all operations on inventory"
  on inventory for all
  using (true)
  with check (true);

create policy "Allow all operations on consumption_log"
  on consumption_log for all
  using (true)
  with check (true);

-- 4. ENABLE REAL-TIME for live sync across devices
alter publication supabase_realtime add table inventory;
alter publication supabase_realtime add table consumption_log;

-- ============================================================
--  Done! Your database is ready.
--  Now go to src/supabase.js and fill in your URL + anon key.
-- ============================================================
