-- Undoes ../pending/name-reservations.sql (renamed with it when it moves to sql/). Run only on the
-- owner's word: it drops the reservation tables with everything in them (reservations with their
-- backup keys, codes, spent proofs, daily counts, Telegram chats, spent Genesis Tokens, wave times)
-- and the member numbers, and leaves
-- the look-alike form in place.
-- It refuses while a name in the app keeps a founder number from its reservation: dropping it would
-- take that number from the account.
-- One script, one transaction, like the migration: at the first error or failed check, nothing
-- of it stays.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '10s';

-- 0. Only names in the app are left: a name a Name Key still holds would break the device-key-only
-- rule below. With the reservation switch off there are none.
do $$
begin
  if exists (select 1 from edge.names where owner_subject !~ '^k1_') then
    raise exception 'edge.names: % name(s) still held by a Name Key', (
      select count(*) from edge.names where owner_subject !~ '^k1_'
    );
  end if;
  if exists (select 1 from edge.names where member_no is not null) then
    raise exception 'edge.names: % name(s) in the app keep a founder number', (
      select count(*) from edge.names where member_no is not null
    );
  end if;
end
$$;

-- 2.–8. The reservation tables with their policies, and the member numbers.
drop table edge.waves;
drop table edge.genesis_tokens;
drop table edge.telegram_waits;
drop table edge.reservation_limits;
drop table edge.spent_proofs;
drop table edge.reservation_codes;
drop table edge.reservations;
drop sequence if exists edge.member_numbers;

-- 1. The registry is back to device keys only.
drop policy names_delete_edge on edge.names;
drop policy names_update_edge on edge.names;
revoke update (owner_subject, member_no), delete on edge.names from lunko_edge;
alter table edge.names drop column member_no;
alter table edge.names drop constraint names_owner_subject_format;
alter table edge.names add constraint names_owner_subject_format
  check (owner_subject ~ '^k1_[A-Za-z0-9_-]{32}$');

commit;
