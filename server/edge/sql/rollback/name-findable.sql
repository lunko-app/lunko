-- Undoes ../pending/name-findable.sql (under its date in sql/ once applied). Run it only on purpose,
-- and only once Edge is back on a version without `POST /names/findable` (v0.3.15 or older): it drops every
-- account's «Findable by handle», so nobody can be found until they turn it on again. Nothing else changes.
-- One script, one transaction, like the migration: at the first error, nothing of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

drop table edge.findable;

commit;
