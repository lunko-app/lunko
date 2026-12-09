-- Applied to the live database on 2026-12-10 (migration version 20261209221345, UTC), before Edge 0.3.5.
-- Account deletion and reports (T-190). Edge v0.3.5 reads and writes these on
-- `POST /account/delete`, `POST /reports`, `POST /admin/reports` and `/cron/sweep`, and every claim and
-- reservation of a @name reads `edge.name_holds`: this goes in before that version, after
-- 2026-12-08-inbox-bindings.sql. It only adds: two tables, indexes, grants and policies, and one more
-- delete policy on edge.names. Its undo is rollback/2026-12-10-account-deletion-and-reports.sql.
--
-- Holds. Deleting an account deletes its app name (owned by a device key, `k1_`) and keeps only the
-- name's folded form (`skeleton`) until the hold ends (PRIVACY «Строки зберігання», row «Блокування
-- старого імені після зміни або видалення»), so nobody takes the name, or a look-alike of it, and passes
-- for the person who left. The policies hold Edge to that: it deletes an app name only while a hold of
-- its form exists, and ends a hold only once the hold's time has passed, by the database's clock.
--
-- Reports. What the person who reported chose to send from their own phone (src/reports.ts): the reason
-- and the messages they marked, with each message's id, time and author; the reporter's account (a
-- device key's subject) and the reported inbox; and the @name and account that held that inbox when the
-- report came, which Edge reads itself. Kept 30 days (PRIVACY «Строки зберігання», row «Скарги»;
-- REPORT_KEEP_MS in src/reports.ts), also when either account is deleted sooner, then deleted by the
-- sweep. Edge counts its limits from this table (src/reports.ts): reports_received_at serves them. The
-- operator panel reads the reports and never changes one.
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
  if to_regclass('edge.inboxes') is null then
    raise exception 'edge.inboxes is missing: apply 2026-12-08-inbox-bindings.sql first';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'edge.names'::regclass) then
    raise exception 'edge.names: row level security is off';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if to_regclass('edge.name_holds') is not null or to_regclass('edge.reports') is not null then
    raise exception 'the hold and report tables exist already: this migration was applied';
  end if;
end
$$;

-- 1. Holds: the folded form of a deleted account's name, and when its hold ends.
create table edge.name_holds (
  skeleton text primary key check (skeleton ~ '^[a-z0-9]{1,20}$'),
  held_until timestamptz not null
);
create index name_holds_held_until on edge.name_holds (held_until);

alter table edge.name_holds enable row level security;
grant select, insert, delete on edge.name_holds to lunko_edge;
create policy name_holds_select_edge on edge.name_holds for select to lunko_edge using (true);
create policy name_holds_insert_edge on edge.name_holds for insert to lunko_edge with check (true);
-- A hold ends only once its time has passed.
create policy name_holds_delete_edge on edge.name_holds for delete to lunko_edge using (held_until < now());

-- An app name is deleted only with its account, and only while a hold of its form exists. The policy of
-- 2026-12-08-name-reservations.sql (a reserved name, owned by a Name Key) stays as it is.
create policy names_delete_account_edge on edge.names for delete to lunko_edge
  using (
    owner_subject ~ '^k1_'
    and exists (select 1 from edge.name_holds h where h.skeleton = edge.names.skeleton and h.held_until > now())
  );

-- 2. Reports.
create table edge.reports (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  reporter_subject text not null check (reporter_subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  reported_inbox text not null check (reported_inbox ~ '^[0-9a-f]{64}$'),
  -- The account and the @name that held the reported inbox when the report came; null when none did.
  reported_subject text check (reported_subject is null or reported_subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  reported_handle text check (reported_handle is null or reported_handle ~ '^[a-z0-9_]{4,20}$'),
  reason text not null check (reason in ('spam', 'scam', 'abuse', 'other')),
  conversation_id text not null check (conversation_id ~ '^[0-9a-f]{16,128}$'),
  -- [{ id, sentAt, author: 'reported' | 'reporter', text }], at most 20 (src/reports.ts).
  messages jsonb not null check (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) <= 20)
);
create index reports_received_at on edge.reports (received_at);
create index reports_reported on edge.reports ((coalesce(reported_subject, reported_inbox)), received_at);

alter table edge.reports enable row level security;
grant select, insert, delete on edge.reports to lunko_edge;
create policy reports_select_edge on edge.reports for select to lunko_edge using (true);
create policy reports_insert_edge on edge.reports for insert to lunko_edge with check (true);
-- The sweep deletes a report once its keeping period is over; nothing else deletes one.
create policy reports_delete_edge on edge.reports for delete to lunko_edge using (true);

commit;
