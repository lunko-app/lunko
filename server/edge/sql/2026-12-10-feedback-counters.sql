-- In-app feedback (DECISIONS P-24). Edge v0.3.6 reads and writes this on `POST /feedback` and `/cron/sweep`:
-- it goes in before that version, after 2026-12-10-account-deletion-and-reports.sql. It only adds: one
-- table, its grants and policies. Its undo is rollback/2026-12-10-feedback-counters.sql.
--
-- Edge keeps no feedback: it forwards each one to the owner's Telegram bot (src/feedback.ts). It keeps only
-- counters, for its limits: per UTC day, how many feedbacks one account sent and everyone together, and
-- their bytes. An account is counted under a keyed hash of its key subject (`f1_…`, the key is Edge's
-- AUTH_CHALLENGE_SECRET), so this table does not say who wrote. The sweep deletes a day's counters once
-- the next day is over (PRIVACY «Строки зберігання»).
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
  if to_regclass('edge.reports') is null then
    raise exception 'edge.reports is missing: apply 2026-12-10-account-deletion-and-reports.sql first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'lunko_edge') then
    raise exception 'the lunko_edge role is missing';
  end if;
  if exists (select 1 from pg_roles where rolname = 'lunko_edge' and (rolbypassrls or rolsuper)) then
    raise exception 'lunko_edge passes row level security';
  end if;
  if to_regclass('edge.feedback_counts') is not null then
    raise exception 'edge.feedback_counts exists already: this migration was applied';
  end if;
end
$$;

-- 1. The counters of a day: one row per account that sent feedback, one row `all` for everyone together.
create table edge.feedback_counts (
  day date not null,
  counter text not null check (counter = 'all' or counter ~ '^f1_[A-Za-z0-9_-]{43}$'),
  sends integer not null check (sends >= 0),
  bytes bigint not null check (bytes >= 0),
  primary key (day, counter)
);

alter table edge.feedback_counts enable row level security;
grant select, insert, update, delete on edge.feedback_counts to lunko_edge;
create policy feedback_counts_select_edge on edge.feedback_counts for select to lunko_edge using (true);
create policy feedback_counts_insert_edge on edge.feedback_counts for insert to lunko_edge with check (true);
create policy feedback_counts_update_edge on edge.feedback_counts for update to lunko_edge using (true) with check (true);
-- The sweep deletes the counters of the days that are over; nothing else deletes one.
create policy feedback_counts_delete_edge on edge.feedback_counts for delete to lunko_edge using (day < current_date);

commit;
