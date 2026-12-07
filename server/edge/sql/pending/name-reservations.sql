-- Not applied yet. Site reservations of @names with a Name Key (a secret key or a passkey), one-time
-- codes, spent single-use proofs and the daily reservation limit. Edge touches these tables only on
-- its reservation routes, which stay off until `RESERVATIONS=on`: this goes in before that switch,
-- after 2026-12-07-name-skeletons.sql, and then moves to sql/ under the date it is applied (its
-- undo, rollback/name-reservations.sql, takes the same name).
--
-- The registry stays one table: a reserved name is a row of edge.names owned by the Name Key's
-- subject (`n1_…` secret key, `p1_…` passkey) until it moves to a device key (`k1_…`), so the app
-- can never hand it to someone else.
--
-- Retention: a reservation until it moves to the app or is deleted by its Name Key (the 30-day
-- expiry after its wave opens is a later job); its Seeker check goes with it; codes 10 minutes
-- after they expire; spent proofs until they expire; client hashes 7 days. Nothing here holds an
-- e-mail, a phone number, a wallet address, an X account or a secret key.
--
-- One script, one transaction: it stops at the first error or failed check below, and then nothing
-- of it stays.

begin;
-- Waits at most 5 s for its locks rather than holding up Edge's queries behind it, and ends itself
-- when its client goes quiet while it holds them.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

-- 0. The registry is as this migration expects, or nothing changes.
do $$
begin
  if not exists (
    select 1 from pg_attribute where attrelid = 'edge.names'::regclass and attname = 'skeleton' and not attisdropped
  ) then
    raise exception 'edge.names has no look-alike form: apply 2026-12-07-name-skeletons.sql first';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'edge.names'::regclass) then
    raise exception 'edge.names: row level security is off';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if exists (select 1 from pg_class where oid = 'edge.names'::regclass and relowner = 'lunko_edge'::regrole) then
    raise exception 'lunko_edge owns edge.names, so its policies would not hold it';
  end if;
end
$$;

-- 1. The registry accepts Name Key subjects. Edge may move a reserved name to a device key, and free
-- a reserved name. A name in the app (owned by a device key) is never moved or deleted through these
-- grants.
alter table edge.names drop constraint names_owner_subject_format;
alter table edge.names add constraint names_owner_subject_format
  check (owner_subject ~ '^(k1|n1|p1)_[A-Za-z0-9_-]{32}$');
grant update (owner_subject), delete on edge.names to lunko_edge;
create policy names_update_edge on edge.names for update to lunko_edge
  using (owner_subject ~ '^(n1|p1)_') with check (owner_subject ~ '^k1_');
create policy names_delete_edge on edge.names for delete to lunko_edge
  using (owner_subject ~ '^(n1|p1)_');

-- 2. Reservations. Member numbers come from a sequence and are never reused.
create sequence edge.member_numbers as bigint;

create table edge.reservations (
  handle text primary key references edge.names (handle) on delete cascade,
  key_subject text not null unique check (key_subject ~ '^(n1|p1)_[A-Za-z0-9_-]{32}$'),
  key_kind text not null check (key_kind in ('key', 'passkey')),
  -- Postgres caps a regex repetition count at 255, so the length is checked on its own.
  passkey_id text unique check (
    passkey_id is null or (passkey_id ~ '^[A-Za-z0-9_-]+$' and length(passkey_id) between 16 and 1366)
  ),
  passkey_public_key bytea check (passkey_public_key is null or octet_length(passkey_public_key) <= 4096),
  passkey_counter bigint not null default 0 check (passkey_counter >= 0),
  member_no bigint not null unique default nextval('edge.member_numbers'),
  -- A card colour by name. Which names a card may take is decided in one place, COLORS in
  -- src/reservations.ts (brand accents from the token file); here only the form, so a new colour
  -- needs no migration.
  color text not null check (color ~ '^[a-z]{2,16}$'),
  card text not null unique check (card ~ '^[A-Za-z0-9]{8}$'),
  invites integer not null default 0 check (invites >= 0),
  seeker_verified_at timestamptz,
  -- A keyed hash of the Genesis Token: one token verifies one reservation; the mint is not kept.
  token_hash text unique check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  -- A secret Name Key keeps neither passkey column; a passkey keeps both.
  constraint reservations_passkey_columns check (
    (key_kind = 'key' and passkey_id is null and passkey_public_key is null)
    or (key_kind = 'passkey' and passkey_id is not null and passkey_public_key is not null)
  ),
  check ((token_hash is null) = (seeker_verified_at is null))
);
alter sequence edge.member_numbers owned by edge.reservations.member_no;

-- 3. One-time codes: moving a name with a QR, and the Seeker check from a computer. Only a hash
-- of the code is kept; `watch` lets the page that shows the QR learn when it was used.
create table edge.reservation_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  watch text not null unique check (watch ~ '^[A-Za-z0-9_-]{16}$'),
  kind text not null check (kind in ('transfer', 'seeker')),
  -- Null once the code moved its name to the app.
  handle text,
  -- The Name Key that asked for the code. The code works only while that key holds the name, so
  -- a code that outlives its reservation never moves a later reservation of the same name.
  key_subject text not null check (key_subject ~ '^(n1|p1)_[A-Za-z0-9_-]{32}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  device_tag text check (device_tag is null or device_tag ~ '^[0-9a-f]{8}$')
);
create index reservation_codes_handle on edge.reservation_codes (handle);
create index reservation_codes_expires_at on edge.reservation_codes (expires_at);

-- 4. Spent single-use proofs (device challenges, passkey challenges, proofs of work), by hash.
create table edge.spent_proofs (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create index spent_proofs_expires_at on edge.spent_proofs (expires_at);

-- 5. Reservations per client a day, under a keyed hash of the address that changes every day.
create table edge.reservation_limits (
  client_hash text not null check (client_hash ~ '^[0-9a-f]{64}$'),
  day date not null,
  count integer not null check (count > 0),
  primary key (client_hash, day)
);

alter table edge.reservations enable row level security;
alter table edge.reservation_codes enable row level security;
alter table edge.spent_proofs enable row level security;
alter table edge.reservation_limits enable row level security;

grant usage on sequence edge.member_numbers to lunko_edge;
grant select, insert, update, delete on edge.reservations to lunko_edge;
grant select, insert, update, delete on edge.reservation_codes to lunko_edge;
grant select, insert, delete on edge.spent_proofs to lunko_edge;
grant select, insert, update, delete on edge.reservation_limits to lunko_edge;

create policy reservations_select_edge on edge.reservations for select to lunko_edge using (true);
create policy reservations_insert_edge on edge.reservations for insert to lunko_edge with check (true);
create policy reservations_update_edge on edge.reservations for update to lunko_edge using (true) with check (true);
create policy reservations_delete_edge on edge.reservations for delete to lunko_edge using (true);
create policy reservation_codes_select_edge on edge.reservation_codes for select to lunko_edge using (true);
create policy reservation_codes_insert_edge on edge.reservation_codes for insert to lunko_edge with check (true);
create policy reservation_codes_update_edge on edge.reservation_codes for update to lunko_edge using (true) with check (true);
create policy reservation_codes_delete_edge on edge.reservation_codes for delete to lunko_edge using (true);
create policy spent_proofs_select_edge on edge.spent_proofs for select to lunko_edge using (true);
create policy spent_proofs_insert_edge on edge.spent_proofs for insert to lunko_edge with check (true);
create policy spent_proofs_delete_edge on edge.spent_proofs for delete to lunko_edge using (true);
create policy reservation_limits_select_edge on edge.reservation_limits for select to lunko_edge using (true);
create policy reservation_limits_insert_edge on edge.reservation_limits for insert to lunko_edge with check (true);
create policy reservation_limits_update_edge on edge.reservation_limits for update to lunko_edge using (true) with check (true);
create policy reservation_limits_delete_edge on edge.reservation_limits for delete to lunko_edge using (true);

commit;
