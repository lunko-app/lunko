-- Undoes ../2026-12-10-feedback-counters.sql. Run only on the owner's word, and only once Edge is back on a
-- version without `POST /feedback` (v0.3.5 or older): it drops the feedback counters, so today's limits
-- start over. No feedback is lost: Edge never kept one. One script, one transaction, like the migration: at
-- the first error, nothing of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

drop table edge.feedback_counts;

commit;
