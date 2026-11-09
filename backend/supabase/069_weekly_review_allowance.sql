-- 069: the weekly review is limited to 2 generations per account-local Monday-to-Sunday week, counted on the server.
--   * The first generation counts. A failed one is given back (initial and regeneration alike).
--   * The count is one row in private.ai_user_daily_usage per person per week: action 'weekly-review-week', and
--     usage_date holds the account-local MONDAY of the week (not a day). The table keeps its old name.
--   * The week is Monday to Sunday in the account's saved time zone at the time of the request. A zone change moves
--     later requests to the new zone's week; the old week keeps its count. (Owner decision 2026-11-09: no extra guard.)
--   * The daily 'weekly-summary-initial' bucket, the daily regeneration cap on weekly_summaries
--     (regenerate_count / last_regenerated_date) and the reservation ticket are no longer used for this feature.
--     The old columns and the ticket table stay so the owner export and its contract do not change.
--   * public.reserve_weekly_summary_regen is dropped. A 1.3.0 client that still calls it fails at Regenerate until it is
--     updated; there is no overlap period (the owner is the only user and everything switches at release R).
--   * public.get_weekly_review_allowance() reads the count: {limit, used, remaining, weekStart, resetsOn}.
--   * private.backfill_weekly_review_allowance(): at the cutover a review already saved for the CURRENT local week counts
--     as 1 of 2. Older weeks are not counted. Safe to run again.
--
-- The weekly limit is its own fixed 2 (private.weekly_review_limit()), not the shared max_user_requests_per_action that
-- the daily buckets read. The weekly cap constraint below stores it a second time as a backstop: raising the limit later
-- means changing the function and that constraint together.
--
-- Rollout: apply after 068. Either deploy order with the ai-proxy is safe for the proxy (it only reads the result of
-- ai_begin_request); clients must be the P3a versions. Rollback: restore 045's ai_begin_request body into
-- private.ai_begin_request_before_age and 046's ai_release_request, recreate reserve_weekly_summary_regen from 050,
-- then drop get_weekly_review_allowance, backfill_weekly_review_allowance, weekly_review_limit and the
-- ai_user_daily_usage_weekly_cap constraint, and restore the action check without 'weekly-review-week'.
begin;

alter table private.ai_user_daily_usage drop constraint ai_user_daily_usage_action_check;
alter table private.ai_user_daily_usage add constraint ai_user_daily_usage_action_check
  check (action in ('easy-versions', 'stage-breakdown', 'weekly-summary-initial', 'weekly-review-week'));
-- The backstop: even if the code were wrong, a third generation in a week cannot be stored.
alter table private.ai_user_daily_usage add constraint ai_user_daily_usage_weekly_cap
  check (action <> 'weekly-review-week' or request_count <= 2);

create function private.weekly_review_limit() returns integer
language sql immutable set search_path = '' as $$ select 2 $$;
revoke all on function private.weekly_review_limit() from public, anon, authenticated, service_role;

-- The body under the 047-051 wrappers (it was 045's). Only the weekly branch changes: one weekly bucket, dated at the
-- week start, no ticket; the lock is per person and week so two requests that straddle local midnight still serialize.
create or replace function private.ai_begin_request_before_age(
  p_user_id uuid,
  p_action text,
  p_request_id uuid,
  p_week_start date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_time_zone text;
  v_today date;
  v_week_start date;
  v_request private.ai_logical_requests%rowtype;
  v_class text;
  v_bucket text;
  v_bucket_date date;
  v_user_count integer;
  v_project_limit integer;
  v_project_count integer;
  v_user_cap integer;
  v_lock_day date;
  v_utc_date date := (pg_catalog.statement_timestamp() at time zone 'UTC')::date;
begin
  v_role := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  if v_role is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_request_id is null then
    raise exception 'user and request identifiers are required' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('easy-versions', 'stage-breakdown', 'weekly-summary') then
    raise exception 'unsupported AI action' using errcode = '22023';
  end if;

  select * into v_request from private.ai_logical_requests r where r.request_id = p_request_id;
  if found then
    if v_request.user_id <> p_user_id or v_request.action <> p_action then
      raise exception 'request identifier is already bound to a different request' using errcode = '23505';
    end if;
    return pg_catalog.jsonb_build_object(
      'allowed', true, 'requestClass', v_request.request_class,
      'attemptNumber', 1, 'weekStart', v_request.week_start,
      'exhaustedProviders', private.ai_exhausted_providers()
    );
  end if;

  select coalesce(nullif(p.time_zone, ''), 'UTC')
    into v_time_zone from public.profiles p where p.user_id = p_user_id;
  if not found then raise exception 'profile not found for AI caller'; end if;
  v_today := (pg_catalog.statement_timestamp() at time zone v_time_zone)::date;
  v_week_start := v_today - (extract(isodow from v_today)::integer - 1);

  if p_action = 'weekly-summary' then
    if p_week_start is distinct from v_week_start then
      raise exception 'requested week is not the current account week' using errcode = 'P0001';
    end if;
    v_class := case when exists (select 1 from public.weekly_summaries s
      where s.user_id = p_user_id and s.week_start = v_week_start) then 'regeneration' else 'initial' end;
    v_bucket := 'weekly-review-week';
    v_bucket_date := v_week_start;
    v_user_cap := private.weekly_review_limit();
    v_lock_day := v_week_start;
  else
    v_class := 'suggestion';
    v_bucket := p_action;
    v_bucket_date := v_today;
    select c.max_user_requests_per_action into v_user_cap
    from private.ai_quota_config c where c.singleton;
    v_user_cap := coalesce(v_user_cap, 2);
    v_lock_day := v_today;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || '|' || v_lock_day::text || '|' || p_action, 0)
  );

  -- A same-ID request can arrive while the first reservation transaction is
  -- holding the user lock. Recheck after that lock before charging either
  -- ledger so request reservation stays idempotent under that race.
  select * into v_request from private.ai_logical_requests r where r.request_id = p_request_id;
  if found then
    if v_request.user_id <> p_user_id or v_request.action <> p_action then
      raise exception 'request identifier is already bound to a different request' using errcode = '23505';
    end if;
    return pg_catalog.jsonb_build_object(
      'allowed', true, 'requestClass', v_request.request_class,
      'attemptNumber', 1, 'weekStart', v_request.week_start,
      'exhaustedProviders', private.ai_exhausted_providers()
    );
  end if;

  select u.request_count into v_user_count
  from private.ai_user_daily_usage u
  where u.user_id = p_user_id and u.usage_date = v_bucket_date and u.action = v_bucket;
  if coalesce(v_user_count, 0) >= v_user_cap then
    return pg_catalog.jsonb_build_object(
      'allowed', false, 'requestClass', v_class, 'reason', 'user_limit', 'attemptNumber', 0
    );
  end if;

  select c.max_provider_attempts into v_project_limit
  from private.ai_quota_config c where c.singleton for update;
  select u.attempt_count into v_project_count
  from private.ai_provider_daily_usage u where u.usage_date = v_utc_date;
  if coalesce(v_project_count, 0) >= v_project_limit then
    return pg_catalog.jsonb_build_object(
      'allowed', false, 'requestClass', v_class, 'reason', 'project_limit', 'attemptNumber', 0
    );
  end if;

  delete from private.ai_pending_weekly_regenerations r
  where r.expires_at <= pg_catalog.statement_timestamp();
  delete from private.ai_logical_requests r
  where r.created_at < pg_catalog.statement_timestamp() - interval '8 days';
  delete from private.ai_user_daily_usage u where u.usage_date < v_utc_date - 35;
  delete from private.ai_provider_daily_usage u where u.usage_date < v_utc_date - 35;

  insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
  values (p_user_id, v_bucket_date, v_bucket, 1)
  on conflict (user_id, usage_date, action)
  do update set request_count = private.ai_user_daily_usage.request_count + 1;

  insert into private.ai_logical_requests(
    request_id, user_id, action, request_class, account_date, week_start, attempt_count
  ) values (
    p_request_id, p_user_id, p_action, v_class, v_today,
    case when p_action = 'weekly-summary' then v_week_start else null end, 1
  );
  insert into private.ai_provider_daily_usage(usage_date, attempt_count)
  values (v_utc_date, 1)
  on conflict (usage_date)
  do update set attempt_count = private.ai_provider_daily_usage.attempt_count + 1;
  insert into private.ai_provider_attempts(request_id, attempt_number, usage_date)
  values (p_request_id, 1, v_utc_date);

  return pg_catalog.jsonb_build_object(
    'allowed', true, 'requestClass', v_class, 'attemptNumber', 1,
    'weekStart', case when p_action = 'weekly-summary' then v_week_start else null end,
    'exhaustedProviders', private.ai_exhausted_providers()
  );
end;
$function$;

-- A failed request gives its per-user attempt back. A weekly request goes back to the week it was charged in (the stored
-- week_start), never to "today", so a request refunded after the clock passes a Monday still frees the right week.
create or replace function public.ai_release_request(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_request private.ai_logical_requests%rowtype;
  v_bucket text;
  v_date date;
begin
  v_role := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  if v_role is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_request_id is null then
    return false;
  end if;

  -- The row lock makes two concurrent refunds of one request serialize.
  select * into v_request
  from private.ai_logical_requests r
  where r.request_id = p_request_id
  for update;
  if not found or v_request.refunded_at is not null then
    return false;
  end if;

  if v_request.action = 'weekly-summary' and v_request.week_start is not null then
    v_bucket := 'weekly-review-week';
    v_date := v_request.week_start;
  elsif v_request.request_class = 'suggestion' then
    v_bucket := v_request.action;
    v_date := v_request.account_date;
  else
    return false;
  end if;

  update private.ai_logical_requests r
  set refunded_at = pg_catalog.statement_timestamp()
  where r.request_id = p_request_id;
  update private.ai_user_daily_usage u
  set request_count = greatest(0, u.request_count - 1)
  where u.user_id = v_request.user_id
    and u.usage_date = v_date
    and u.action = v_bucket;
  return true;
end;
$function$;
revoke all on function public.ai_release_request(uuid) from public, anon, authenticated;
grant execute on function public.ai_release_request(uuid) to service_role;

create function public.get_weekly_review_allowance()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_time_zone text;
  v_today date;
  v_week_start date;
  v_used integer;
  v_limit integer := private.weekly_review_limit();
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select coalesce(nullif(p.time_zone, ''), 'UTC') into v_time_zone
  from public.profiles p where p.user_id = v_user_id;
  if not found then raise exception 'profile not found for calling user'; end if;
  v_today := (pg_catalog.statement_timestamp() at time zone v_time_zone)::date;
  v_week_start := v_today - (extract(isodow from v_today)::integer - 1);
  select coalesce(max(u.request_count), 0) into v_used
  from private.ai_user_daily_usage u
  where u.user_id = v_user_id and u.action = 'weekly-review-week' and u.usage_date = v_week_start;
  return pg_catalog.jsonb_build_object(
    'limit', v_limit, 'used', v_used, 'remaining', greatest(0, v_limit - v_used),
    'weekStart', v_week_start, 'resetsOn', v_week_start + 7
  );
end;
$function$;
revoke all on function public.get_weekly_review_allowance() from public, anon;
grant execute on function public.get_weekly_review_allowance() to authenticated;

create function private.backfill_weekly_review_allowance() returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_rows integer;
begin
  insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
  select s.user_id, s.week_start, 'weekly-review-week', 1
  from public.weekly_summaries s
  join public.profiles p on p.user_id = s.user_id
  cross join lateral (
    select (pg_catalog.statement_timestamp() at time zone coalesce(nullif(p.time_zone, ''), 'UTC'))::date as d
  ) l
  where s.week_start = l.d - (extract(isodow from l.d)::integer - 1)
  on conflict (user_id, usage_date, action)
  do update set request_count = greatest(private.ai_user_daily_usage.request_count, 1);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$function$;
revoke all on function private.backfill_weekly_review_allowance() from public, anon, authenticated, service_role;

select private.backfill_weekly_review_allowance();

drop function public.reserve_weekly_summary_regen(date);

commit;
