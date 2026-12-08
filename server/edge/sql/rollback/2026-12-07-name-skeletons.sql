-- Undoes ../2026-12-07-name-skeletons.sql. Run only on the owner's word, and only once Edge is back on
-- a version that does not read edge.names.skeleton (v0.1) and the reservation tables are not in the
-- database (rollback/2026-12-08-name-reservations.sql first, if they were applied). Nothing is lost: the folded
-- form is computed from the name.
-- One script, one transaction, like the migration: at the first error, nothing of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

-- 0. The reservation tables are gone, or nothing changes.
do $$
begin
  if to_regclass('edge.reservations') is not null then
    raise exception 'edge.reservations exists: undo the reservation tables first';
  end if;
end
$$;

drop index edge.names_skeleton_key;
alter table edge.names drop column skeleton;

commit;
