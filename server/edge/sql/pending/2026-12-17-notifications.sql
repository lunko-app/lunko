-- Only the device can register its wake route. Neither table holds an inbox,
-- a topic, a message, an account name or a webhook body.
begin;
set local lock_timeout = '5s';
create table edge.wake_devices (
  subject text primary key references edge.devices(subject) on delete cascade,
  route text not null unique check (route ~ '^[0-9a-f]{64}$'),
  verification_key bytea not null check (octet_length(verification_key) = 32),
  installation text not null unique check (char_length(installation) between 32 and 4096),
  renewed_at timestamptz not null default now()
);
create table edge.wake_seen (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  route text not null references edge.wake_devices(route) on delete cascade on update cascade,
  expires_at timestamptz not null
);
create index wake_seen_expiry on edge.wake_seen(expires_at);
create index wake_seen_route on edge.wake_seen(route);
create index wake_expiry on edge.wake_devices(renewed_at);
alter table edge.wake_devices enable row level security;
alter table edge.wake_seen enable row level security;
revoke all on edge.wake_devices, edge.wake_seen from public;
grant select, insert, update, delete on edge.wake_devices to lunko_edge;
grant select, insert, delete on edge.wake_seen to lunko_edge;
create policy wake_registry on edge.wake_devices for all to lunko_edge using (true) with check (
  exists (select 1 from edge.devices d where d.subject = wake_devices.subject and d.revoked_at is null)
);
create policy wake_replays on edge.wake_seen for all to lunko_edge using (true) with check (true);
-- Deletion cascades through edge.devices. Revocation and leaving keep that row.
create function edge.remove_revoked_wake() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  delete from edge.wake_devices where subject = new.subject;
  return new;
end
$$;
revoke all on function edge.remove_revoked_wake() from public;
create trigger remove_revoked_wake after update of revoked_at on edge.devices
for each row when (new.revoked_at is not null) execute function edge.remove_revoked_wake();
commit;
