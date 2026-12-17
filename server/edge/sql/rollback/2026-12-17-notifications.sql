-- Run only after the relay and registrations have stopped. Remove before the devices tables.
begin;
set local lock_timeout = '5s';
drop trigger remove_revoked_wake on edge.devices;
drop function edge.remove_revoked_wake();
drop table edge.wake_seen;
drop table edge.wake_devices;
commit;
