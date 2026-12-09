-- Undoes ../2026-12-10-account-deletion-and-reports.sql. Run only on the owner's word, and only once Edge
-- is back on a version without `POST /account/delete` and `POST /reports` (v0.3.4 or older): it drops
-- every report and every name hold, so a deleted account's name becomes free at once. Accounts already
-- deleted stay deleted. One script, one transaction, like the migration: at the first error, nothing
-- of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

drop policy names_delete_account_edge on edge.names;
drop table edge.reports;
drop table edge.name_holds;

commit;
