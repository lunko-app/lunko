-- Search by exact @name: the switch «Findable by handle» of an account with a @name. Edge v0.3.16 reads
-- and writes this on `POST /names/findable` and `POST /names/find`: it goes in before that version, after
-- 2026-12-10-feedback-counters.sql. It only adds: one table, its grants and policies. It then moves to sql/
-- under the date it is applied (its undo, rollback/name-findable.sql, takes the same name).
--
-- One row per account that turned search on; no row means off, which is where every account starts. The
-- key is the account's subject, the one that holds the name in edge.names, not the name: the switch follows
-- the person if their @name ever changes, and goes with the name when the account is deleted (`on delete
-- cascade`). A search joins this table with edge.names and edge.inboxes in one query (src/name-lookup.ts).
--
-- Retention: a row until the person turns search off or deletes the account. Nothing here holds a name,
-- an inbox, a wallet address or who searched for whom: the subject is a hash of the device key, and the
-- searches are counted only in edge.reservation_limits under keyed hashes.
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
  if not exists (select 1 from pg_constraint where conrelid = 'edge.names'::regclass and conname = 'names_owner_subject_key') then
    raise exception 'edge.names has no unique owner_subject: apply 2026-12-06-names-registry.sql first';
  end if;
  if to_regclass('edge.inboxes') is null then
    raise exception 'edge.inboxes is missing: apply 2026-12-08-inbox-bindings.sql first';
  end if;
  if to_regclass('edge.feedback_counts') is null then
    raise exception 'edge.feedback_counts is missing: apply 2026-12-10-feedback-counters.sql first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'lunko_edge') then
    raise exception 'the lunko_edge role is missing';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if to_regclass('edge.findable') is not null then
    raise exception 'edge.findable exists already: this migration was applied';
  end if;
end
$$;

-- 1. The accounts that can be found by their exact @name, and since when.
create table edge.findable (
  owner_subject text primary key
    check (owner_subject ~ '^k1_[A-Za-z0-9_-]{32}$')
    references edge.names (owner_subject) on delete cascade,
  since timestamptz not null default now()
);

alter table edge.findable enable row level security;

-- Edge turns search on (insert) and off (delete); nothing updates a row.
grant select, insert, delete on edge.findable to lunko_edge;

create policy findable_select_edge on edge.findable for select to lunko_edge using (true);
create policy findable_insert_edge on edge.findable for insert to lunko_edge with check (true);
create policy findable_delete_edge on edge.findable for delete to lunko_edge using (true);

commit;
