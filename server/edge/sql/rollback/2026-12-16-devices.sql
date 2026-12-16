-- Undoes ../pending/2026-12-16-devices.sql (in ../ once applied). Run it only on purpose, and only while
-- nobody has used it yet: no account has a recovery key and no hold waits for one. It drops every recovery
-- key, every device and every offer, and the recovery key of every hold, so once anyone set a recovery key,
-- going back would revive the keys it revoked (the old code's key after a move, a stolen phone), leave the
-- keys it added holding nothing, and keep a held @name and its inbox from its recovery key: then go forward,
-- never back.
-- To stop the device routes, turn `DEVICES` off instead: what is listed keeps holding (src/devices.ts).
-- One script, one transaction, like the migration: at the first error, nothing of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

do $$
begin
  if exists (select 1 from edge.recovery_keys) then
    raise exception 'an account has a recovery key: going back would revive the keys it revoked; go forward';
  end if;
  if exists (select 1 from edge.name_holds where recovery is not null) then
    raise exception 'a held name waits for its recovery key: going back would lose it; go forward';
  end if;
end
$$;

drop policy name_holds_delete_recovery_edge on edge.name_holds;
drop index edge.name_holds_inbox_mark;
alter table edge.name_holds drop constraint name_holds_inbox_mark_recovery;
alter table edge.name_holds drop column inbox_mark;
drop index edge.name_holds_recovery;
alter table edge.name_holds drop column recovery;
drop table edge.device_offers;
drop table edge.devices;
drop table edge.recovery_keys;

commit;
