-- Wallet bindings (a SIWS-verified address per account) and spent sign-in nonces.
-- Same pattern as edge.names: schema `edge` (not exposed by the data API), row level security,
-- and only the `lunko_edge` role, with the commands the Edge wallet store runs.
-- Retention: a nonce until it expires (10 minutes) or is spent; a binding until unbind or account
-- deletion; the Genesis Token mint only while the badge is shown.

create table edge.wallets (
  owner_subject text primary key check (owner_subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  bound_at timestamptz not null default now(),
  -- One Genesis Token shows a badge on one account only.
  sgt_mint text unique check (sgt_mint is null or sgt_mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')
);

create table edge.wallet_nonces (
  nonce text primary key check (nonce ~ '^[0-9]{10}[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create index wallet_nonces_expires_at on edge.wallet_nonces (expires_at);

alter table edge.wallets enable row level security;
alter table edge.wallet_nonces enable row level security;

grant select, insert, update, delete on edge.wallets to lunko_edge;
grant select, insert, delete on edge.wallet_nonces to lunko_edge;

create policy wallets_select_edge on edge.wallets for select to lunko_edge using (true);
create policy wallets_insert_edge on edge.wallets for insert to lunko_edge with check (true);
create policy wallets_update_edge on edge.wallets for update to lunko_edge using (true) with check (true);
create policy wallets_delete_edge on edge.wallets for delete to lunko_edge using (true);
create policy wallet_nonces_select_edge on edge.wallet_nonces for select to lunko_edge using (true);
create policy wallet_nonces_insert_edge on edge.wallet_nonces for insert to lunko_edge with check (true);
create policy wallet_nonces_delete_edge on edge.wallet_nonces for delete to lunko_edge using (true);
