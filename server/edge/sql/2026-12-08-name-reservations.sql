-- Applied to the live database on 2026-12-08, before Edge 0.3.3. Site reservations of @names with a Name Key (a secret key or a passkey), one-time
-- codes, spent single-use proofs, the daily reservation limits, the chats waiting for the one
-- Telegram message, the spent Genesis Tokens and when each wave opened. It only adds: a column to edge.names, new tables, a sequence, policies. Edge
-- touches these only on its reservation routes, which stay off until `RESERVATIONS=on`: this goes in
-- before that switch,
-- after 2026-12-07-name-skeletons.sql, and then moves to sql/ under the date it is applied (its
-- undo, rollback/name-reservations.sql, takes the same name).
--
-- The registry stays one table: a reserved name is a row of edge.names owned by the Name Key's
-- subject (`n1_…` secret key, `p1_…` passkey) until it moves to a device key (`k1_…`), so the app
-- can never hand it to someone else.
--
-- Retention (PRIVACY): a reservation until it moves to the app, is deleted by its Name Key, or lapses
-- 30 days after its wave opened for it (the sweep, src/sweep.ts); its Seeker check, backup key and
-- Telegram chat go with it. A Telegram chat until its one message goes out, `/stop`, or the
-- reservation goes. Codes 10 minutes after they expire; spent proofs 5 minutes after they expire;
-- client hashes 7 days. A spent Genesis Token's keyed hash, and a reservation's keyed network hash,
-- until 30 days after the last wave opened (the sweep). A name that moved to the app keeps its member
-- number (its founder number) as long as the name exists. Nothing here holds an e-mail, a phone number,
-- a wallet address, an X account, an IP address or a secret key.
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
  if exists (
    select 1 from pg_attribute where attrelid = 'edge.names'::regclass and attname = 'member_no' and not attisdropped
  ) then
    raise exception 'edge.names.member_no exists already: this migration was applied';
  end if;
  if to_regclass('edge.reservations') is not null or to_regclass('edge.telegram_waits') is not null
    or to_regclass('edge.genesis_tokens') is not null or to_regclass('edge.waves') is not null then
    raise exception 'the reservation tables exist already: this migration was applied';
  end if;
end
$$;

-- 1. The registry accepts Name Key subjects. Edge may move a reserved name to a device key, and free
-- a reserved name. A name in the app (owned by a device key) is never moved or deleted through these
-- grants. A name keeps its reservation's member number when it moves: its founder number from then on.
alter table edge.names drop constraint names_owner_subject_format;
alter table edge.names add constraint names_owner_subject_format
  check (owner_subject ~ '^(k1|n1|p1)_[A-Za-z0-9_-]{32}$');
alter table edge.names add column member_no bigint unique check (member_no is null or member_no > 0);
grant update (owner_subject, member_no), delete on edge.names to lunko_edge;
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
  -- The card whose invite brought this reservation: its count goes down if this one is deleted or lapses.
  referrer_card text check (referrer_card is null or referrer_card ~ '^[A-Za-z0-9]{8}$'),
  -- When Edge first saw this reservation's wave open; the reservation lapses 30 days later.
  wave_opened_at timestamptz,
  -- When a Genesis Token gave this reservation wave 1 (the token itself: edge.genesis_tokens).
  seeker_verified_at timestamptz,
  -- A keyed hash of the network it came from (an IPv4 /24, an IPv6 /48), the same every day: an
  -- invite from the referrer's own network does not count. Never the address. Null after the term.
  network_hash text check (network_hash is null or network_hash ~ '^[0-9a-f]{64}$'),
  -- A passkey reservation's backup Name Key: the subject of one Ed25519 public key (`n1_…`, a hash of
  -- it), which then answers for this reservation as the passkey does. Set, replaced or removed only
  -- with a fresh passkey proof. Neither the key nor the public key itself is kept: each signature
  -- brings its public key, whose hash must match. One key backs up one reservation at most, and never
  -- one while it holds a name itself (Edge checks that under a lock).
  backup_subject text unique check (backup_subject is null or backup_subject ~ '^n1_[A-Za-z0-9_-]{32}$'),
  created_at timestamptz not null default now(),
  -- A secret Name Key keeps neither passkey column; a passkey keeps both.
  constraint reservations_passkey_columns check (
    (key_kind = 'key' and passkey_id is null and passkey_public_key is null)
    or (key_kind = 'passkey' and passkey_id is not null and passkey_public_key is not null)
  ),
  constraint reservations_backup_passkey check (backup_subject is null or key_kind = 'passkey')
);
alter sequence edge.member_numbers owned by edge.reservations.member_no;
create index reservations_wave_opened_at on edge.reservations (wave_opened_at);

-- 3. One-time codes: moving a name with a QR, the Seeker check from a computer, and the Telegram start
-- link. Only a hash of the code is kept; `watch` lets the page that shows it learn what became of it.
create table edge.reservation_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  watch text not null unique check (watch ~ '^[A-Za-z0-9_-]{16}$'),
  kind text not null check (kind in ('transfer', 'seeker', 'telegram')),
  -- Null once the code moved its name to the app.
  handle text,
  -- The Name Key that asked for the code. The code works only while that key holds the name, so
  -- a code that outlives its reservation never moves a later reservation of the same name.
  key_subject text not null check (key_subject ~ '^(n1|p1)_[A-Za-z0-9_-]{32}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- A transfer code that a phone scanned: its device key, waiting until the page with the Name Key
  -- confirms or declines the move.
  device_subject text check (device_subject is null or device_subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  device_tag text check (device_tag is null or device_tag ~ '^[0-9a-f]{8}$'),
  declined_at timestamptz,
  -- A Telegram code: the language of the one message.
  locale text check (locale is null or locale in ('uk', 'en')),
  check ((device_subject is null) = (device_tag is null))
);
create index reservation_codes_handle on edge.reservation_codes (handle);
create index reservation_codes_expires_at on edge.reservation_codes (expires_at);

-- 4. Spent single-use proofs (device challenges, passkey challenges, proofs of work), by hash.
create table edge.spent_proofs (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create index spent_proofs_expires_at on edge.spent_proofs (expires_at);

-- 5. Reservations a day per network bucket (one address, an IPv4 /24, an IPv6 /56 and /48) and the
-- day's total, each under a keyed hash that changes every day. A reservation that was not made after
-- all gives its counts back, so a count may fall to 0.
create table edge.reservation_limits (
  client_hash text not null check (client_hash ~ '^[0-9a-f]{64}$'),
  day date not null,
  count integer not null check (count >= 0),
  primary key (client_hash, day)
);
-- The cleanup of old days (`delete … where day < …`) on every reservation, without a full scan.
create index reservation_limits_day on edge.reservation_limits (day);

-- 6. Chats waiting for the one Telegram message about their wave. Deleted once it goes out, at `/stop`,
-- or with the reservation.
create table edge.telegram_waits (
  key_subject text primary key references edge.reservations (key_subject) on delete cascade,
  -- A private chat: the person's Telegram id.
  chat_id bigint not null check (chat_id > 0),
  locale text not null check (locale in ('uk', 'en')),
  -- What the person agreed to by pressing Start (TELEGRAM_CONSENT in src/telegram.ts), and when.
  consent text not null check (consent ~ '^[a-z0-9-]{1,40}$'),
  consented_at timestamptz not null,
  -- Claimed by a sweep that is sending it; a claim never marked sent is forgotten unsent.
  claimed_at timestamptz,
  attempts smallint not null default 0 check (attempts >= 0)
);
create index telegram_waits_chat_id on edge.telegram_waits (chat_id);

-- 7. Spent Genesis Tokens, by a keyed hash of the mint (never the mint, never a wallet address): one
-- token gives wave 1 to one reservation, ever. The row outlives the reservation (it moved to the app,
-- was deleted or lapsed): the token stays spent. All rows go 30 days after the last wave opened.
create table edge.genesis_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  key_subject text unique references edge.reservations (key_subject) on delete set null,
  verified_at timestamptz not null default now()
);

-- 8. When each wave first opened: 30 days after the last one, the token and network hashes go.
create table edge.waves (
  wave smallint primary key check (wave between 1 and 3),
  opened_at timestamptz not null
);

alter table edge.reservations enable row level security;
alter table edge.reservation_codes enable row level security;
alter table edge.spent_proofs enable row level security;
alter table edge.reservation_limits enable row level security;
alter table edge.telegram_waits enable row level security;
alter table edge.genesis_tokens enable row level security;
alter table edge.waves enable row level security;

grant usage on sequence edge.member_numbers to lunko_edge;
grant select, insert, update, delete on edge.reservations to lunko_edge;
grant select, insert, update, delete on edge.reservation_codes to lunko_edge;
grant select, insert, delete on edge.spent_proofs to lunko_edge;
grant select, insert, update, delete on edge.reservation_limits to lunko_edge;
grant select, insert, update, delete on edge.telegram_waits to lunko_edge;
grant select, insert, update, delete on edge.genesis_tokens to lunko_edge;
grant select, insert on edge.waves to lunko_edge;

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
create policy telegram_waits_select_edge on edge.telegram_waits for select to lunko_edge using (true);
create policy telegram_waits_insert_edge on edge.telegram_waits for insert to lunko_edge with check (true);
create policy telegram_waits_update_edge on edge.telegram_waits for update to lunko_edge using (true) with check (true);
create policy telegram_waits_delete_edge on edge.telegram_waits for delete to lunko_edge using (true);
create policy genesis_tokens_select_edge on edge.genesis_tokens for select to lunko_edge using (true);
create policy genesis_tokens_insert_edge on edge.genesis_tokens for insert to lunko_edge with check (true);
create policy genesis_tokens_update_edge on edge.genesis_tokens for update to lunko_edge using (true) with check (true);
create policy genesis_tokens_delete_edge on edge.genesis_tokens for delete to lunko_edge using (true);
create policy waves_select_edge on edge.waves for select to lunko_edge using (true);
create policy waves_insert_edge on edge.waves for insert to lunko_edge with check (true);

commit;
