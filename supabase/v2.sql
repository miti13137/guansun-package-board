begin;

create or replace function public.replace_package_snapshot_v2(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  parcel_total integer;
  household_total integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Expected an array';
  end if;
  if exists (
    select 1
    from jsonb_populate_recordset(null::public.package_counts, p_rows) r
    where r.area is null or r.area not in ('356巷2弄', '356巷', '大樓')
       or r.address_label is null or btrim(r.address_label) = ''
       or length(r.address_label) > 24 or r.address_label like '%測試%'
       or r.package_count is null or r.package_count < 1
  ) or exists (
    select 1
    from jsonb_populate_recordset(null::public.package_counts, p_rows) r
    group by r.area, r.address_label having count(*) > 1
  ) then
    raise exception 'Invalid package snapshot';
  end if;

  perform pg_advisory_xact_lock(356, 2);
  delete from public.package_counts
  where area in ('356巷2弄', '356巷', '大樓');
  insert into public.package_counts (household_id, area, address_label, package_count)
  select jsonb_build_array(r.area, r.address_label)::text, r.area, r.address_label, r.package_count
  from jsonb_populate_recordset(null::public.package_counts, p_rows) r;
  get diagnostics household_total = row_count;

  select coalesce(sum(package_count), 0) into parcel_total
  from public.package_counts
  where area in ('356巷2弄', '356巷', '大樓');
  insert into public.package_sync_status (id, last_success_at, total_packages, total_households)
  values (1, clock_timestamp(), parcel_total, household_total)
  on conflict (id) do update set
    last_success_at = excluded.last_success_at,
    total_packages = excluded.total_packages,
    total_households = excluded.total_households;
end;
$$;

revoke all on function public.replace_package_snapshot_v2(jsonb) from public, anon, authenticated;
grant execute on function public.replace_package_snapshot_v2(jsonb) to service_role;

commit;
