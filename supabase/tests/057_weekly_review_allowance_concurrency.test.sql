begin;
-- P3a: two devices ask for a weekly review at the same moment with ONE generation left in the week.
-- Exactly one is allowed, the other is refused for the limit, and the week ends at 2 (never 3).
-- Independent connections only: dbname=postgres user=supabase_admin, no host, so this hits whichever container runs it
-- (the same convention as 032). The fixture is committed on the independent connections and removed before the end;
-- the shared provider attempt count is put back to what it was.
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;
set local statement_timeout = '60s';
select no_plan();

select lives_ok($$select extensions.dblink_connect('weekly_s','dbname=postgres user=supabase_admin application_name=weekly_s options=-csearch_path=')$$, 'connects the setup connection');
select lives_ok($$select extensions.dblink_connect('weekly_a','dbname=postgres user=supabase_admin application_name=weekly_a options=-csearch_path=')$$, 'connects device A');
select lives_ok($$select extensions.dblink_connect('weekly_b','dbname=postgres user=supabase_admin application_name=weekly_b options=-csearch_path=')$$, 'connects device B');

create temp table weekly_before as
select r.n as attempts from extensions.dblink('weekly_s', $q$
  select coalesce((select attempt_count from private.ai_provider_daily_usage
    where usage_date = (statement_timestamp() at time zone 'UTC')::date), 0)::integer
$q$) as r(n integer);

-- Committed fixture: one person with one generation already used this week.
select extensions.dblink_exec('weekly_s', $sql$
  insert into auth.users (id, email, raw_user_meta_data)
  values ('d5700000-0000-4000-8000-000000000001', 'weekly-race@example.invalid',
    '{"display_name":"Weekly Race","time_zone":"UTC","birth_date":"2000-01-01"}'::jsonb);
  update private.mailbox_state set verified_version = version, verified_at = now() where user_id = 'd5700000-0000-4000-8000-000000000001';
  insert into private.processing_consent(user_id, age_granted, age_notice, ai_granted, ai_notice, version)
  values ('d5700000-0000-4000-8000-000000000001', true, '2026-11-08-adult-v1', true, '2026-11-08-weekly-debrief-v2', 2);
  insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
  select 'd5700000-0000-4000-8000-000000000001', d - (extract(isodow from d)::integer - 1), 'weekly-review-week', 1
  from (select (statement_timestamp() at time zone 'UTC')::date as d) x;
$sql$);

-- The same test-only wrapper as 026 and 032, made in each connection (the private schema is not callable directly).
select extensions.dblink_exec('weekly_a', $sql$
  create function pg_temp.ai_policy_begin(p_user_id uuid,p_action text,p_request_id uuid,p_week_start date)
  returns jsonb language sql security definer set search_path='' as $f$
    select private.ai_begin_request_before_admission(p_user_id,p_action,p_request_id,p_week_start);
  $f$;
  alter function pg_temp.ai_policy_begin(uuid,text,uuid,date) owner to postgres;
  grant execute on function pg_temp.ai_policy_begin(uuid,text,uuid,date) to service_role;
$sql$);
select extensions.dblink_exec('weekly_b', $sql$
  create function pg_temp.ai_policy_begin(p_user_id uuid,p_action text,p_request_id uuid,p_week_start date)
  returns jsonb language sql security definer set search_path='' as $f$
    select private.ai_begin_request_before_admission(p_user_id,p_action,p_request_id,p_week_start);
  $f$;
  alter function pg_temp.ai_policy_begin(uuid,text,uuid,date) owner to postgres;
  grant execute on function pg_temp.ai_policy_begin(uuid,text,uuid,date) to service_role;
$sql$);

-- Device A is admitted and holds its transaction open; device B asks while A is still open.
select extensions.dblink_exec('weekly_a', $sql$
  begin; set local role service_role;
  set local "request.jwt.claim.role" = 'service_role';
  set local "request.jwt.claims" = '{"role":"service_role"}';
$sql$);
select is((select r.result->>'allowed' from extensions.dblink('weekly_a', $sql$
  select pg_temp.ai_policy_begin('d5700000-0000-4000-8000-000000000001', 'weekly-summary',
    'd5700000-0000-4001-8000-000000000001',
    (statement_timestamp() at time zone 'UTC')::date - (extract(isodow from (statement_timestamp() at time zone 'UTC')::date)::integer - 1))
$sql$) as r(result jsonb)), 'true', 'device A takes the last generation');

select extensions.dblink_exec('weekly_b', $sql$
  begin; set local role service_role;
  set local "request.jwt.claim.role" = 'service_role';
  set local "request.jwt.claims" = '{"role":"service_role"}';
$sql$);
select is(extensions.dblink_send_query('weekly_b', $sql$
  select pg_temp.ai_policy_begin('d5700000-0000-4000-8000-000000000001', 'weekly-summary',
    'd5700000-0000-4001-8000-000000000002',
    (statement_timestamp() at time zone 'UTC')::date - (extract(isodow from (statement_timestamp() at time zone 'UTC')::date)::integer - 1))
$sql$), 1, 'device B asks at the same moment');
select pg_sleep(1);
select is(extensions.dblink_is_busy('weekly_b'), 1, 'device B waits behind device A instead of reading a stale count');
select extensions.dblink_exec('weekly_a', 'commit');
select is((select r.result->>'reason' from extensions.dblink_get_result('weekly_b') as r(result jsonb)), 'user_limit', 'device B is refused for the weekly limit');
select count(*) from extensions.dblink_get_result('weekly_b') as r(result jsonb);  -- drain the async result set
select extensions.dblink_exec('weekly_b', 'commit');

select is((select r.n from extensions.dblink('weekly_s', $sql$
  select request_count::integer from private.ai_user_daily_usage
  where user_id = 'd5700000-0000-4000-8000-000000000001' and action = 'weekly-review-week'
$sql$) as r(n integer)), 2, 'the week ends at exactly 2, never 3');
select is((select r.n from extensions.dblink('weekly_s', $sql$
  select count(*)::integer from private.ai_logical_requests where user_id = 'd5700000-0000-4000-8000-000000000001'
$sql$) as r(n integer)), 1, 'only one request record exists');

-- Clean up the committed fixture and restore the shared attempt count.
select extensions.dblink_exec('weekly_s', $sql$
  delete from auth.users where id = 'd5700000-0000-4000-8000-000000000001';
$sql$);
select extensions.dblink_exec('weekly_s', format($f$
  update private.ai_provider_daily_usage set attempt_count = %s where usage_date = (statement_timestamp() at time zone 'UTC')::date
$f$, (select attempts from weekly_before)));
select is((select r.n from extensions.dblink('weekly_s', $sql$
  select count(*)::integer from auth.users where id = 'd5700000-0000-4000-8000-000000000001'
$sql$) as r(n integer)), 0, 'the race fixture is removed');
select extensions.dblink_disconnect('weekly_a');
select extensions.dblink_disconnect('weekly_b');
select extensions.dblink_disconnect('weekly_s');

select * from finish();
rollback;
