-- Devices and the recovery key (src/devices.ts). Edge with `DEVICES=on` reads and writes these on every
-- route that takes a device key, on `POST /account/recovery`, `/account/restore`, `/devices/*` and
-- `/account/delete`: it goes in before that switch is turned on, after 2026-12-15-name-findable.sql. It only
-- adds: three tables, two columns of edge.name_holds, their grants and policies. Its undo is
-- rollback/2026-12-16-devices.sql.
--
-- edge.recovery_keys: one row per account that set a recovery key. `account` is the account's subject, the
-- one edge.names keeps (its first device key's); `recovery` is the subject of the recovery key's public key
-- (`r1_…`, a hash). The recovery code and the key itself never reach Edge.
-- edge.devices: one row per device key of such an account, by the key's subject, with how and when it came
-- (the first device, the move from an old code, the recovery key, a QR) and when it was revoked. A revoked
-- row stays and never changes again: a revoked key never comes back. No device names.
-- edge.device_offers: an offer for the new device of a QR, for two minutes: the text the new device is to
-- sign for the inbox, its HMAC on the QR's secret (the secret never reaches Edge) and, once it came, the new
-- device's identity signature. The text and the signature are public in the inbox's identity log anyway.
-- edge.name_holds.recovery: the recovery key's subject of a deleted account, kept with its hold, so that
-- this key alone takes the name back.
-- edge.name_holds.inbox_mark and edge.recovery_keys.inbox_mark: the mark of a deleted account's inbox, SHA-256
-- of the line "LUNKO held inbox v1", a new line and the inbox id (src/inboxes.ts, `inboxMark`); not the id
-- itself. A hold keeps it beside its recovery key; the return takes it to the account's recovery key, where it
-- stays until the inbox is bound again. While it stands, the recovery key binds that inbox and nobody else does.
--
-- Retention: a recovery key and its devices until the account is deleted (`on delete cascade` from
-- edge.recovery_keys, whose row goes with the account); an offer until it runs out (two minutes; the next
-- offer deletes the ones that ran out); a hold's recovery subject and inbox mark until the hold ends (180 days)
-- or the name goes back; the inbox mark the return took back until the inbox is bound again or the account is
-- deleted (then it goes to the new hold).
--
-- One script, one transaction: it stops at the first error or failed check below, and then nothing of it
-- stays.

begin;
-- Waits at most 5 s for its locks rather than holding up Edge's queries behind it, and ends itself when
-- its client goes quiet while it holds them.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

-- 0. The registry is as this migration expects, or nothing changes.
do $$
begin
  if to_regclass('edge.name_holds') is null then
    raise exception 'edge.name_holds is missing: apply 2026-12-10-account-deletion-and-reports.sql first';
  end if;
  if to_regclass('edge.findable') is null then
    raise exception 'edge.findable is missing: apply 2026-12-15-name-findable.sql first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'lunko_edge') then
    raise exception 'the lunko_edge role is missing';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if to_regclass('edge.recovery_keys') is not null or to_regclass('edge.devices') is not null
    or to_regclass('edge.device_offers') is not null
    or exists (
      select 1 from pg_attribute where attrelid = 'edge.name_holds'::regclass and attname = 'recovery' and not attisdropped
    ) then
    raise exception 'the device tables exist already: this migration was applied';
  end if;
end
$$;

-- 1. Recovery keys: the account, by the subject that holds its name, and its recovery key's subject.
create table edge.recovery_keys (
  account text primary key check (account ~ '^k1_[A-Za-z0-9_-]{32}$'),
  recovery text not null check (recovery ~ '^r1_[A-Za-z0-9_-]{32}$'),
  set_at timestamptz not null default now(),
  inbox_mark text check (inbox_mark ~ '^[0-9a-f]{64}$'),
  constraint recovery_keys_recovery_key unique (recovery)
);
create index recovery_keys_inbox_mark on edge.recovery_keys (inbox_mark) where inbox_mark is not null;

-- 2. Devices of those accounts.
create table edge.devices (
  subject text primary key check (subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  account text not null references edge.recovery_keys (account) on delete cascade,
  added_at timestamptz not null default now(),
  added_via text not null check (added_via in ('first', 'move', 'code', 'qr')),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= added_at)
);
create index devices_account on edge.devices (account);

-- 3. Offers for a new device of a QR.
create table edge.device_offers (
  device text primary key check (device ~ '^k1_[A-Za-z0-9_-]{32}$'),
  account text not null references edge.recovery_keys (account) on delete cascade,
  text text not null check (length(text) between 1 and 2048),
  mac text not null check (mac ~ '^[0-9a-f]{64}$'),
  identity_signature text check (identity_signature ~ '^[0-9a-f]{130}$'),
  expires_at timestamptz not null
);
create index device_offers_account on edge.device_offers (account);
create index device_offers_expires_at on edge.device_offers (expires_at);

-- 4. The recovery key a held name waits for, and the mark of the inbox it binds again; a mark only with a key.
alter table edge.name_holds add column recovery text check (recovery ~ '^r1_[A-Za-z0-9_-]{32}$');
alter table edge.name_holds add column inbox_mark text check (inbox_mark ~ '^[0-9a-f]{64}$');
alter table edge.name_holds add constraint name_holds_inbox_mark_recovery
  check (inbox_mark is null or recovery is not null);
create index name_holds_recovery on edge.name_holds (recovery) where recovery is not null;
create index name_holds_inbox_mark on edge.name_holds (inbox_mark) where inbox_mark is not null;

alter table edge.recovery_keys enable row level security;
alter table edge.devices enable row level security;
alter table edge.device_offers enable row level security;

-- Edge sets a recovery key (insert), replaces it (update; a change of an account's devices also locks this
-- row first, which takes the update right) and deletes it with the account.
grant select, insert, update, delete on edge.recovery_keys to lunko_edge;
create policy recovery_keys_select_edge on edge.recovery_keys for select to lunko_edge using (true);
create policy recovery_keys_insert_edge on edge.recovery_keys for insert to lunko_edge with check (true);
create policy recovery_keys_update_edge on edge.recovery_keys for update to lunko_edge using (true) with check (true);
create policy recovery_keys_delete_edge on edge.recovery_keys for delete to lunko_edge using (true);

-- Edge adds a device and revokes one: it may set `revoked_at` once, and nothing else. A device row goes
-- only with its account, by the cascade.
grant select, insert on edge.devices to lunko_edge;
grant update (revoked_at) on edge.devices to lunko_edge;
create policy devices_select_edge on edge.devices for select to lunko_edge using (true);
create policy devices_insert_edge on edge.devices for insert to lunko_edge with check (true);
create policy devices_update_edge on edge.devices for update to lunko_edge
  using (revoked_at is null) with check (revoked_at is not null);

-- Edge leaves an offer, takes the answer and deletes the offers that ran out.
grant select, insert, delete on edge.device_offers to lunko_edge;
grant update (text, mac, expires_at, identity_signature) on edge.device_offers to lunko_edge;
create policy device_offers_select_edge on edge.device_offers for select to lunko_edge using (true);
create policy device_offers_insert_edge on edge.device_offers for insert to lunko_edge with check (true);
create policy device_offers_update_edge on edge.device_offers for update to lunko_edge using (true) with check (true);
create policy device_offers_delete_edge on edge.device_offers for delete to lunko_edge using (true);

-- A hold that waits for a recovery key ends when that key takes the name back, before its time: Edge checks
-- the key's signature first (src/device-routes.ts). Other holds still end only once their time has passed.
create policy name_holds_delete_recovery_edge on edge.name_holds for delete to lunko_edge
  using (recovery is not null);

commit;
