-- 0035 — Direct messages, scheduled alerts and billing totals.
--
-- The app works without this migration (each caller falls back), so it can be
-- applied before or after the release. Nothing existing is rewritten.
--
-- 1. start_dm(): one direct conversation per pair, also when both people press
--    "Start conversation" at the same moment.
-- 2. notifications.dedupe_key: a scheduled alert reaches a person once, however
--    often or concurrently its job runs.
-- 3. invoice_totals(): the Clearing page's counts without loading every invoice.
--
-- Rollback:
--   drop function if exists public.start_dm(uuid);
--   drop function if exists public.invoice_totals();
--   drop index if exists public.notifications_dedupe_idx;
--   alter table public.notifications drop column if exists dedupe_key;

begin;

create or replace function public.start_dm(other_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  found uuid;
begin
  if me is null or other_id is null or other_id = me then
    raise exception 'Pick someone else to message.' using errcode = '22023';
  end if;
  if (select count(*) from public.profiles p
      where p.id in (me, other_id) and p.deactivated_at is null) <> 2 then
    raise exception 'That employee is not available.' using errcode = '42501';
  end if;

  -- Everyone starting this pair's conversation queues here until commit.
  perform pg_advisory_xact_lock(
    hashtextextended('dm:' || least(me, other_id) || ':' || greatest(me, other_id), 0));

  select c.id into found
  from public.conversations c
  join public.conversation_participants a on a.conversation_id = c.id and a.profile_id = me
  join public.conversation_participants b on b.conversation_id = c.id and b.profile_id = other_id
  where c.type = 'dm'
  order by c.last_message_at desc nulls last, c.created_at, c.id
  limit 1;
  if found is not null then return found; end if;

  insert into public.conversations (type, created_by) values ('dm', me) returning id into found;
  insert into public.conversation_participants (conversation_id, profile_id)
  values (found, me), (found, other_id);
  return found;
end;
$$;
revoke all on function public.start_dm(uuid) from public, anon;
grant execute on function public.start_dm(uuid) to authenticated;

alter table public.notifications add column if not exists dedupe_key text;
-- Ordinary notifications keep a null key, and nulls never collide.
create unique index if not exists notifications_dedupe_idx
  on public.notifications (recipient_id, dedupe_key);

-- Runs with the caller's rights: RLS decides which invoices are counted.
create or replace function public.invoice_totals()
returns table (department_id uuid, status text, invoices bigint, amount numeric)
language sql stable security invoker set search_path = '' as $$
  select i.department_id, i.status::text, count(*), sum(i.amount)
  from public.invoices i group by 1, 2;
$$;
revoke all on function public.invoice_totals() from public, anon;
grant execute on function public.invoice_totals() to authenticated;

commit;
