-- Base of the files that follow: applied to the live database on 2026-12-06 as migration
-- 20261206093620 `edge_names_registry`, and kept here exactly as applied (below this header).

-- Lunko Edge: the @name registry. Lives in its own schema, which the data API does not expose.
-- Stores the name, the device key's subject and the time of the claim: nothing else.
create schema if not exists edge;
revoke all on schema edge from public;

create table edge.names (
  handle text primary key
    constraint names_handle_format check (handle ~ '^[a-z0-9_]{4,20}$'),
  owner_subject text not null
    constraint names_owner_subject_key unique
    constraint names_owner_subject_format check (owner_subject ~ '^k1_[A-Za-z0-9_-]{32}$'),
  created_at timestamptz not null default now()
);

alter table edge.names enable row level security;
revoke all on table edge.names from public, anon, authenticated, service_role;

-- The role Lunko Edge connects as (through the transaction pooler). Its password is set
-- separately as a SCRAM verifier, so no secret lives in the migration history.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'lunko_edge') then
    create role lunko_edge login noinherit;
  end if;
end
$$;

alter role lunko_edge set statement_timeout = '5s';
alter role lunko_edge set idle_in_transaction_session_timeout = '10s';

grant usage on schema edge to lunko_edge;
grant select, insert on table edge.names to lunko_edge;

-- Names are never updated or deleted by Edge: first come, first served, never reassigned.
create policy names_select_edge on edge.names for select to lunko_edge using (true);
create policy names_insert_edge on edge.names for insert to lunko_edge with check (true);
