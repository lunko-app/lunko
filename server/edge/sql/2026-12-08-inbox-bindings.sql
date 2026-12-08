-- Applied to the live database on 2026-12-08, before Edge 0.3.3. The messaging inbox of an account with a @name (`POST /inbox/bind`), and the device
-- challenges such a binding spent. Edge v0.3.3 reads and writes these on `POST /inbox/bind` and
-- `POST /names/inbox`: this goes in before that version, after 2026-12-07-name-skeletons.sql;
-- it needs nothing of 2026-12-08-name-reservations.sql. It only adds: two tables, an index, grants and
-- policies. It then moves to sql/ under the date it is applied (its undo, rollback/inbox-bindings.sql,
-- takes the same name).
--
-- One binding per account, and so per @name: the key is the account's subject, the one that holds the
-- name in edge.names, and the binding goes with the name (`on delete cascade`). An inbox belongs to one
-- account at most. Edge rewrites a binding only for the account that holds the name and proves the
-- inbox's key (src/inboxes.ts); it never deletes one.
--
-- Retention (PRIVACY): a binding until the account binds another inbox (a reinstall) or its name is
-- deleted; a spent challenge until it expires (2 minutes) plus 5 minutes. Nothing here holds a name, a
-- wallet address, an identity key or a message: the inbox id is the one XMTP derives from the identity
-- key's address, and the subject is a hash of the device key.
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
  if not exists (select 1 from pg_constraint where conrelid = 'edge.names'::regclass and conname = 'names_owner_subject_key') then
    raise exception 'edge.names has no unique owner_subject: apply 2026-12-06-names-registry.sql first';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'edge.names'::regclass) then
    raise exception 'edge.names: row level security is off';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if to_regclass('edge.inboxes') is not null or to_regclass('edge.inbox_nonces') is not null then
    raise exception 'the inbox tables exist already: this migration was applied';
  end if;
end
$$;

-- 1. Bindings: the account (a device key's subject) and its inbox, each unique.
create table edge.inboxes (
  owner_subject text primary key
    check (owner_subject ~ '^k1_[A-Za-z0-9_-]{32}$')
    references edge.names (owner_subject) on delete cascade,
  inbox_id text not null unique check (inbox_id ~ '^[0-9a-f]{64}$'),
  bound_at timestamptz not null default now()
);

-- 2. Device challenges spent on a binding: `POST /auth/challenge` issues them, each binds once.
create table edge.inbox_nonces (
  nonce text primary key check (nonce ~ '^[0-9]{10}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz not null
);
create index inbox_nonces_expires_at on edge.inbox_nonces (expires_at);

alter table edge.inboxes enable row level security;
alter table edge.inbox_nonces enable row level security;

-- Edge binds and rebinds, never deletes a binding; a binding goes only with its name.
grant select, insert, update on edge.inboxes to lunko_edge;
grant select, insert, delete on edge.inbox_nonces to lunko_edge;

create policy inboxes_select_edge on edge.inboxes for select to lunko_edge using (true);
create policy inboxes_insert_edge on edge.inboxes for insert to lunko_edge with check (true);
create policy inboxes_update_edge on edge.inboxes for update to lunko_edge using (true) with check (true);
create policy inbox_nonces_select_edge on edge.inbox_nonces for select to lunko_edge using (true);
create policy inbox_nonces_insert_edge on edge.inbox_nonces for insert to lunko_edge with check (true);
create policy inbox_nonces_delete_edge on edge.inbox_nonces for delete to lunko_edge using (true);

commit;
