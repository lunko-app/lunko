-- Undoes ../pending/inbox-bindings.sql (renamed with it when it moves to sql/). Run only on the owner's
-- word, and only once Edge is back on a version without `POST /inbox/bind` (v0.3.2 or older): it drops
-- every inbox binding and the spent challenges. Nothing else changes; the apps bind their inboxes again
-- when the tables come back.
-- One script, one transaction, like the migration: at the first error, nothing of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

drop table edge.inbox_nonces;
drop table edge.inboxes;

commit;
