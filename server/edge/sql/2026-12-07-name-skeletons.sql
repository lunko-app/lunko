-- Look-alike names (0 and o; 1, l and i; `_`) are kept apart in the database itself: each name has a
-- folded form, unique across the registry. Nothing new is stored: the form is computed from the
-- name. Edge v0.2 reads it (src/names.ts), so this goes in before that version, after
-- 2026-12-06-names-registry.sql and 2026-12-06-wallet-bindings.sql. Edge v0.1 keeps working on it:
-- its claim skips any unique clash, so a look-alike gets `409 taken`. The reservation tables are a
-- separate change, not applied yet (pending/name-reservations.sql).
--
-- One script, one transaction: it stops at the first error or failed check below, and then nothing
-- of it stays. Undo: rollback/2026-12-07-name-skeletons.sql.

begin;
-- Waits at most 5 s for its locks rather than holding up Edge's queries behind it, and ends itself
-- when its client goes quiet while it holds them.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

-- 0. No two names fold to one form, or nothing changes. The names themselves are not printed.
do $$
declare
  groups bigint;
begin
  select count(*) into groups from (
    select 1 from edge.names
    group by replace(translate(handle, '01i', 'oll'), '_', '')
    having count(*) > 1
  ) as alike;
  if groups > 0 then
    raise exception 'edge.names: % look-alike group(s) fold to one form', groups;
  end if;
end
$$;

-- 1. The folded form, computed by the database, and one name per form.
alter table edge.names add column skeleton text
  generated always as (replace(translate(handle, '01i', 'oll'), '_', '')) stored;
create unique index names_skeleton_key on edge.names (skeleton);

commit;
