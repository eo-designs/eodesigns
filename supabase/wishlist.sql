-- Family wish list table. Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create table if not exists wishlist_items (
  id uuid primary key default gen_random_uuid(),
  group_key text not null,
  person text not null,
  url text,
  title text not null,
  image text,
  price text,
  store text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists wishlist_items_group_idx on wishlist_items (group_key);

-- Lock the table from the public key; the site's server uses the service role key.
alter table wishlist_items enable row level security;

grant select, insert, update, delete on public.wishlist_items to service_role;
