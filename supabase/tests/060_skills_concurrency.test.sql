begin;
-- P4a: two devices complete the same daily quest at the same moment. Exactly one completion lands, the skill earns once
-- (20, never 40), and the loser is refused. Independent connections only: dbname=postgres user=supabase_admin, no host,
-- so this hits whichever container runs it (the same convention as 032 and 057). The fixture is committed on the
-- independent connections and removed before the end.
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;
set local statement_timeout = '60s';
select no_plan();

select lives_ok($$select extensions.dblink_connect('skill_s','dbname=postgres user=supabase_admin application_name=skill_s options=-csearch_path=')$$, 'connects the setup connection');
select lives_ok($$select extensions.dblink_connect('skill_a','dbname=postgres user=supabase_admin application_name=skill_a options=-csearch_path=')$$, 'connects device A');
select lives_ok($$select extensions.dblink_connect('skill_b','dbname=postgres user=supabase_admin application_name=skill_b options=-csearch_path=')$$, 'connects device B');

select extensions.dblink_exec('skill_s', $sql$
  insert into auth.users (id, email, raw_user_meta_data)
  values ('d6000000-0000-4000-8000-000000000001', 'skill-race@example.invalid',
    '{"display_name":"Skill Race","time_zone":"UTC","birth_date":"2000-01-01"}'::jsonb);
  insert into public.habits(id,user_id,name,easy_version,stat,quest_type,days)
  values ('d6000000-0000-4000-9000-000000000001','d6000000-0000-4000-8000-000000000001','Race','small','STR','habit',array[0,1,2,3,4,5,6]);
  insert into public.habit_occurrences(habit_id,user_id,occurrence_date,time_zone,day_ends_at)
  select 'd6000000-0000-4000-9000-000000000001','d6000000-0000-4000-8000-000000000001',d,'UTC',(d+1)::timestamptz
  from (select (statement_timestamp() at time zone 'UTC')::date d) x;
  insert into public.skills(id,user_id,habit_id,name)
  values ('d6000000-0000-4000-a000-000000000001','d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-9000-000000000001','Race skill');
$sql$);

-- Both devices send the identical completion. A goes first and holds its transaction open.
select extensions.dblink_exec('skill_a', $sql$
  begin; set local timezone='UTC'; set local role authenticated;
  set local "request.jwt.claim.sub" = 'd6000000-0000-4000-8000-000000000001';
$sql$);
select is((select r.result->>'x' from extensions.dblink('skill_a', $sql$
  select jsonb_build_object('x','sent')::jsonb from (select public.apply_tracker_write('complete_habit',
   jsonb_build_object('p_habit_id','d6000000-0000-4000-9000-000000000001','p_completed_on',(statement_timestamp() at time zone 'UTC')::date,'p_kind','full',
    'p_expected_targets','[{"kind":"habit","id":"d6000000-0000-4000-9000-000000000001","inputKind":"custom"}]'::jsonb),
   public.get_tracker_processing_access()->'revision')) z
$sql$) as r(result jsonb)), 'sent', 'device A completes the quest and has not committed yet');

select extensions.dblink_exec('skill_b', $sql$
  begin; set local timezone='UTC'; set local role authenticated;
  set local "request.jwt.claim.sub" = 'd6000000-0000-4000-8000-000000000001';
$sql$);
select is(extensions.dblink_send_query('skill_b', $sql$
  select public.apply_tracker_write('complete_habit',
   jsonb_build_object('p_habit_id','d6000000-0000-4000-9000-000000000001','p_completed_on',(statement_timestamp() at time zone 'UTC')::date,'p_kind','full',
    'p_expected_targets','[{"kind":"habit","id":"d6000000-0000-4000-9000-000000000001","inputKind":"custom"}]'::jsonb),
   public.get_tracker_processing_access()->'revision')
$sql$), 1, 'device B sends the same completion at the same moment');
select pg_sleep(1);
select is(extensions.dblink_is_busy('skill_b'), 1, 'device B waits behind device A');
select extensions.dblink_exec('skill_a', 'commit');
select pg_sleep(1);
select is(extensions.dblink_is_busy('skill_b'), 0, 'device B is released when A commits');
select count(*) from extensions.dblink_get_result('skill_b', false) as r(result jsonb);
select ok(extensions.dblink_error_message('skill_b') ilike '%Invalid tracker input%', 'device B is refused as a repeat');
select count(*) from extensions.dblink_get_result('skill_b', false) as r(result jsonb);  -- drain the async result set
select extensions.dblink_exec('skill_b', 'rollback');

select is((select r.n from extensions.dblink('skill_s', $sql$
  select xp from public.skills where id='d6000000-0000-4000-a000-000000000001'
$sql$) as r(n integer)), 20, 'the skill earned 20, never 40');
select is((select r.n from extensions.dblink('skill_s', $sql$
  select count(*)::integer from public.skill_xp_events where skill_id='d6000000-0000-4000-a000-000000000001'
$sql$) as r(n integer)), 1, 'one ledger row');
select is((select r.n from extensions.dblink('skill_s', $sql$
  select count(*)::integer from public.habit_completions where habit_id='d6000000-0000-4000-9000-000000000001'
$sql$) as r(n integer)), 1, 'one completion');
select is((select r.n from extensions.dblink('skill_s', $sql$
  select xp from public.stats where user_id='d6000000-0000-4000-8000-000000000001' and stat='STR'
$sql$) as r(n integer)), 20, 'the attribute earned the same 20');

-- Remove the committed fixture.
select extensions.dblink_exec('skill_s', $sql$
  delete from auth.users where id = 'd6000000-0000-4000-8000-000000000001';
$sql$);
select is((select r.n from extensions.dblink('skill_s', $sql$
  select (select count(*) from auth.users where id='d6000000-0000-4000-8000-000000000001')+
         (select count(*) from public.skills where user_id='d6000000-0000-4000-8000-000000000001')+
         (select count(*) from public.skill_xp_events where user_id='d6000000-0000-4000-8000-000000000001')::integer
$sql$) as r(n integer)), 0, 'the race fixture and its skills are removed');
select extensions.dblink_disconnect('skill_a');
select extensions.dblink_disconnect('skill_b');
select extensions.dblink_disconnect('skill_s');

select * from finish();
rollback;
