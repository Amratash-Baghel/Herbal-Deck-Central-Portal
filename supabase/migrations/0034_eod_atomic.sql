-- Apply after every earlier migration.
-- Existing clients can still upsert. Enable EOD_ATOMIC_SAVE only after verification.
begin;
set local lock_timeout = '3s';

-- Canonicalize both direct authenticated writes and the RPC. Keep the existing
-- summary semantics and count only dated unfinished work for the saved snapshot.
create or replace function public.prepare_my_eod_v1()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  emp uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  summary jsonb;
  pending_count bigint;
begin
  if emp is null or new.employee_id is distinct from emp
     or new.report_date is distinct from today
     or not exists (select 1 from public.profiles p where p.id = emp
                    and p.deactivated_at is null and p.role <> 'admin') then
    raise exception 'Active employee and current report date required' using errcode = '42501';
  end if;
  if char_length(new.manual_note) > 10000 then
    raise exception 'Note too long' using errcode = '22001';
  end if;
  if tg_op = 'UPDATE' then
    if old.employee_id <> emp or old.report_date <> today then
      raise exception 'Report identity is immutable' using errcode = '42501';
    end if;
    new.id := old.id;
    new.created_at := old.created_at;
  else
    new.created_at := statement_timestamp();
  end if;
  new.updated_at := statement_timestamp();
  new.manual_note := nullif(btrim(new.manual_note), '');
  select public.eod_summary(emp, today), count(*) into summary, pending_count
    from public.tasks t where t.assigned_to = emp and t.status <> 'done'
    and not t.archived and t.deadline is not null;
  if summary is null or not (summary ?& array['created','in_progress','completed']) then
    raise exception 'Summary unavailable';
  end if;
  new.auto_summary := summary || jsonb_build_object('pending', pending_count);
  return new;
end;
$$;
revoke execute on function public.prepare_my_eod_v1() from public, anon, authenticated;
drop trigger if exists eod_prepare_v1 on public.eod_reports;
create trigger eod_prepare_v1 before insert or update on public.eod_reports
  for each row execute function public.prepare_my_eod_v1();

create or replace function public.save_my_eod_v1(note text, expected_date date)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.eod_reports (employee_id, report_date, manual_note)
    values (auth.uid(), expected_date, note)
    on conflict (employee_id, report_date) do update
      set manual_note = excluded.manual_note
      where public.eod_reports.manual_note is distinct from excluded.manual_note
         or public.eod_reports.auto_summary is distinct from excluded.auto_summary;
  -- A retry with unchanged note and counts already has a committed report.
  return true;
end;
$$;
revoke execute on function public.save_my_eod_v1(text,date) from public, anon;
grant execute on function public.save_my_eod_v1(text,date) to authenticated;

-- Preserve the existing 0009 trigger's elevated attendance write only.
-- Both cron-first and submission-first must leave a submitted day complete.
create or replace function public.eod_mark_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.activity_logs
    (employee_id, date, first_seen_at, last_seen_at, eod_submitted_at, actions_count, incomplete)
  values (new.employee_id, new.report_date, now(), now(), now(), 0, false)
  on conflict (employee_id, date) do update set
    eod_submitted_at = now(), incomplete = false,
    last_seen_at = greatest(activity_logs.last_seen_at, now());
  return new;
end;
$$;
revoke execute on function public.eod_mark_activity() from public, anon, authenticated;
commit;
