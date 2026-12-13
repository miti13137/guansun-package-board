begin;

-- Apply only after inspecting the installed V2 RPC and table definitions.
do $$
begin
  if to_regprocedure('public.replace_package_snapshot_v2(jsonb)') is null then
    raise exception 'Missing V2 snapshot RPC';
  end if;
end;
$$;

create schema if not exists package_v4;
revoke all on schema package_v4 from public, anon, authenticated;

create table package_v4.devices (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  state text not null default 'active' check (state in ('active','paused','revoked')),
  last_attempt timestamptz,
  created_at timestamptz not null default now()
);

create table package_v4.settings (
  id boolean primary key default true check (id),
  live_device uuid references package_v4.devices(id)
);
insert into package_v4.settings default values;

create table package_v4.snapshots (
  device_id uuid primary key references package_v4.devices(id),
  rows jsonb not null,
  total integer not null,
  updated_at timestamptz not null
);

create table package_v4.events (
  id bigint generated always as identity primary key,
  device_id uuid not null references package_v4.devices(id),
  captured_at timestamptz not null,
  result text not null,
  live boolean not null,
  total integer,
  fingerprint bytea,
  request_id uuid,
  unique (device_id, request_id)
);
create index on package_v4.events (device_id, captured_at desc);

create function public.submit_package_snapshot_v4(
  device_token text, request_id uuid, package_rows jsonb, source_total integer
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  device package_v4.devices%rowtype;
  previous package_v4.events%rowtype;
  submitted_at timestamptz := clock_timestamp();
  is_live boolean;
  parcel_total bigint;
  household_total integer;
  prior_total integer;
  snapshot_hash bytea;
  outcome text := 'accepted';
begin
  if device_token is null or device_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('result', 'unauthorized');
  end if;

  select * into device from package_v4.devices
  where token_hash = sha256(convert_to(device_token, 'UTF8')) for update;
  if not found or device.state = 'revoked' then
    return jsonb_build_object('result', 'unauthorized');
  end if;
  if device.state = 'paused' then
    return jsonb_build_object('result', 'paused');
  end if;

  select coalesce(live_device = device.id, false) into is_live
  from package_v4.settings where id for share;
  is_live := coalesce(is_live, false);

  select * into previous from package_v4.events e
  where e.device_id = device.id and e.request_id = submit_package_snapshot_v4.request_id;
  if found then
    return jsonb_build_object('result', previous.result, 'live', previous.live);
  end if;

  if device.last_attempt > submitted_at - interval '50 seconds' then
    return jsonb_build_object('result', 'limited');
  end if;
  update package_v4.devices set last_attempt = submitted_at where id = device.id;

  if request_id is null or source_total is null or source_total not between 0 and 2000
     or jsonb_typeof(package_rows) is distinct from 'array'
     or octet_length(package_rows::text) > 60000 then
    outcome := 'invalid';
  elsif jsonb_array_length(package_rows) > 500 or exists (
    select 1 from jsonb_array_elements(package_rows) r
    where jsonb_typeof(r) is distinct from 'object'
       or (r->>'area' in ('356巷2弄', '356巷', '大樓')) is not true
       or (r->>'address_label' ~ '^[0-9]+號(之[0-9]+)?([0-9]+樓(之[0-9]+)?)?$') is not true
       or length(r->>'address_label') > 24
       or (r->>'package_count' ~ '^[1-9][0-9]{0,3}$') is not true
       or jsonb_typeof(r->'package_count') is distinct from 'number'
  ) then
    outcome := 'invalid';
  else
    select count(distinct (r->>'area', r->>'address_label')), coalesce(sum((r->>'package_count')::int), 0),
           sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(r->>'area', r->>'address_label', r->'package_count')
                     order by r->>'area', r->>'address_label')::text, '[]'), 'UTF8'))
    into household_total, parcel_total, snapshot_hash
    from jsonb_array_elements(package_rows) r;

    if household_total <> jsonb_array_length(package_rows) or parcel_total <> source_total then
      outcome := 'invalid';
    else
      if is_live then
        perform pg_advisory_xact_lock(356, 2);
        select total_packages into prior_total from public.package_sync_status where id = 1;
      else
        select total into prior_total from package_v4.snapshots where device_id = device.id;
      end if;

      -- Confirm empty and steep drops on two separately timed reads.
      if (source_total = 0 or (prior_total >= 10 and source_total * 2 < prior_total))
         and not exists (
           select 1 from (
             select result, captured_at, fingerprint from package_v4.events e
             where e.device_id = device.id and e.live = is_live
             order by e.captured_at desc, e.id desc limit 1
           ) last_event
           where last_event.result in ('confirm', 'accepted')
             and last_event.fingerprint = snapshot_hash
             and last_event.captured_at between submitted_at - interval '5 minutes'
                                             and submitted_at - interval '50 seconds'
         ) then
        outcome := 'confirm';
      else
        if is_live then
          perform public.replace_package_snapshot_v2(package_rows);
        end if;
        insert into package_v4.snapshots values (device.id, package_rows, source_total, submitted_at)
        on conflict (device_id) do update set rows = excluded.rows, total = excluded.total,
          updated_at = excluded.updated_at;
      end if;
    end if;
  end if;

  insert into package_v4.events (device_id, captured_at, result, live, total, fingerprint, request_id)
  values (device.id, submitted_at, outcome, is_live, parcel_total, snapshot_hash, request_id);

  return jsonb_build_object('result', outcome, 'live', is_live);
end;
$$;

revoke all on function public.submit_package_snapshot_v4(text, uuid, jsonb, integer) from public, authenticated;
grant execute on function public.submit_package_snapshot_v4(text, uuid, jsonb, integer) to anon;

alter table package_v4.devices enable row level security;
alter table package_v4.settings enable row level security;
alter table package_v4.snapshots enable row level security;
alter table package_v4.events enable row level security;

commit;
