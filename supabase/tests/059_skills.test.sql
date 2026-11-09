begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
set local timezone='UTC';
set local statement_timeout='60s';
select no_plan();
-- P4a: skills. A daily quest can be tracked as one skill; a skill earns the same XP as the attribute from the SAME
-- completion insert; undo takes it back; nothing is awarded twice. Synthetic users; rolled back.
-- Writes go through public.apply_tracker_write, the one door the apps use (complete_habit and undo are revoked from clients).
create function pg_temp.u(n integer) returns uuid language sql immutable as $$
 select ('d5900000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.h(n integer) returns uuid language sql immutable as $$
 select ('d5900000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid;
$$;
-- The targets the server expects for an existing quest (a client reads these before it writes).
create function pg_temp.targets(hid uuid) returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('kind','habit','id',hid,'inputKind',coalesce(p.input_kind,'custom'))),'[]'::jsonb)
 from private.tracker_input_provenance p where p.object_kind='habit' and p.object_id=hid
$$;
create function pg_temp.cmd(op text,args jsonb,hid uuid default null) returns jsonb language sql security invoker set search_path='' as $$
 select public.apply_tracker_write(op,args||jsonb_build_object('p_expected_targets',case when hid is null then '[]'::jsonb else pg_temp.targets(hid) end),
  public.get_tracker_processing_access()->'revision')
$$;
create function pg_temp.base(nm text) returns jsonb language sql immutable as $$
 select jsonb_build_object('name',nm,'easyVersion','small','questType','habit','stat','STR','difficulty','Easy','time','08:00',
  'days','[0,1,2,3,4,5,6]'::jsonb)
$$;
create function pg_temp.save(hid uuid,is_create boolean,mode text,input jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select pg_temp.cmd('habit-save',jsonb_build_object('p_id',hid,'p_create',is_create,'p_mode',mode,'p_input',input),case when is_create then null else hid end)
$$;
create function pg_temp.done(hid uuid,kind text default 'full') returns jsonb language sql security invoker set search_path='' as $$
 select pg_temp.cmd('complete_habit',jsonb_build_object('p_habit_id',hid,'p_completed_on',current_date,'p_kind',kind),hid)
$$;
create function pg_temp.undo(hid uuid) returns jsonb language sql security invoker set search_path='' as $$
 select pg_temp.cmd('undo_habit_completion',jsonb_build_object('p_habit_id',hid,'p_completed_on',current_date),hid)
$$;
create function pg_temp.sxp(hid uuid) returns integer language sql security definer set search_path='' as $$
 select xp from public.skills where habit_id=hid $$;
create function pg_temp.ledger(hid uuid) returns integer language sql security definer set search_path='' as $$
 select count(*)::integer from public.skill_xp_events e join public.skills s on s.id=e.skill_id where s.habit_id=hid $$;
create function pg_temp.str(u uuid) returns integer language sql security definer set search_path='' as $$
 select xp from public.stats where user_id=u and stat='STR' $$;
grant execute on function pg_temp.u(integer),pg_temp.h(integer),pg_temp.targets(uuid),pg_temp.cmd(text,jsonb,uuid),pg_temp.base(text),
 pg_temp.save(uuid,boolean,text,jsonb),pg_temp.done(uuid,text),pg_temp.undo(uuid),pg_temp.sxp(uuid),pg_temp.ledger(uuid),pg_temp.str(uuid) to authenticated;

insert into auth.users(id,email,raw_user_meta_data) select pg_temp.u(n),'p4a-'||n||'@example.invalid','{}' from generate_series(1,3) n;

-- ===== Shape and access =====
select has_table('public','skills','the skills table exists');
select has_table('public','skill_xp_events','the XP ledger table exists');
select is((select relrowsecurity from pg_class where oid='public.skills'::regclass),true,'skills has row level security');
select is((select relrowsecurity from pg_class where oid='public.skill_xp_events'::regclass),true,'the ledger has row level security');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.u(1)::text,true);
select public.initialize_account_time_zone('UTC');

-- ===== Creating a skill with a quest =====
select lives_ok($$select pg_temp.save(pg_temp.h(1),true,'custom',pg_temp.base('Run')||'{"trackAsSkill":true,"skillName":"Running"}')$$,'a daily quest can be saved as a skill with its own name');
select is((select name from public.skills where habit_id=pg_temp.h(1)),'Running','the skill takes the name given');
select is(pg_temp.sxp(pg_temp.h(1)),0,'a new skill starts at 0 XP');
select is((select tracking from public.skills where habit_id=pg_temp.h(1)),true,'a new skill earns');
select lives_ok($$select pg_temp.save(pg_temp.h(2),true,'custom',pg_temp.base('Read')||'{"trackAsSkill":true}')$$,'a skill can be made without a name');
select is((select name from public.skills where habit_id=pg_temp.h(2)),'Read','the skill name defaults to the quest name');
select lives_ok($$select pg_temp.save(pg_temp.h(3),true,'basic','{"questType":"habit","stat":"STR","difficulty":"Easy","time":"08:00","days":[0,1,2,3,4,5,6],"trackAsSkill":true}')$$,'a quick (basic) quest can be a skill');
select is((select name from public.skills where habit_id=pg_temp.h(3)),(select name from public.habits where id=pg_temp.h(3)),'the quick quest skill uses the neutral quest name');
select throws_ok($$select pg_temp.save(pg_temp.h(4),true,'basic','{"questType":"habit","stat":"STR","difficulty":"Easy","time":"08:00","days":[1],"trackAsSkill":true,"skillName":"Free text"}')$$,'22023',null,'free text cannot enter the quick factory through the skill name');
select lives_ok($$select pg_temp.save(pg_temp.h(5),true,'custom',pg_temp.base('No skill'))$$,'a quest without the choice makes no skill');
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(5)),0,'no skill without the choice');
select lives_ok($$select pg_temp.save(pg_temp.h(5),false,'custom',pg_temp.base('No skill')||'{"trackAsSkill":false}')$$,'saying no to a quest that has no skill is fine');
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(5)),0,'still no skill (off does not create one)');

-- Controls: the same quests WITHOUT the skill keys are valid, so each refusal below is about the skill and nothing else.
select lives_ok($$select pg_temp.save(pg_temp.h(16),true,'custom',pg_temp.base('Once')||'{"questType":"one_time","scheduledDate":null}')$$,'control: the one-time quest alone is valid');
select lives_ok($$select pg_temp.save(pg_temp.h(17),true,'custom',pg_temp.base('Later')||'{"questType":"backlog"}')$$,'control: the backlog quest alone is valid');
select lives_ok($$select pg_temp.save(pg_temp.h(18),true,'custom',pg_temp.base('Named'))$$,'control: the plain quest is valid');
select lives_ok($$select pg_temp.save(pg_temp.h(19),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":true,"skillName":"Fine name"}')$$,'control: a valid skill name is accepted');

-- Refusals: nothing is created.
select throws_ok($$select pg_temp.save(pg_temp.h(6),true,'custom',pg_temp.base('Once')||'{"questType":"one_time","scheduledDate":null,"trackAsSkill":true}')$$,'22023',null,'a one-time quest cannot be a skill');
select throws_ok($$select pg_temp.save(pg_temp.h(7),true,'custom',pg_temp.base('Later')||'{"questType":"backlog","trackAsSkill":true}')$$,'22023',null,'a backlog quest cannot be a skill');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"skillName":"Orphan name"}')$$,'22023',null,'a skill name without the choice is refused');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":false,"skillName":"Orphan name"}')$$,'22023',null,'a skill name with the choice off is refused');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":true,"skillName":"   "}')$$,'22023',null,'a blank skill name is refused');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||jsonb_build_object('trackAsSkill',true,'skillName',repeat('x',81)))$$,'22023',null,'a skill name over 80 characters is refused');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":"yes"}')$$,'22023',null,'the choice must be a true or false');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":true,"skillName":7}')$$,'22023',null,'the skill name must be text');
select throws_ok($$select pg_temp.save(pg_temp.h(8),true,'custom',pg_temp.base('Named')||'{"trackAsSkill":true,"skillXp":999}')$$,'22023',null,'an unknown skill field (such as XP) is refused');
select is((select count(*)::integer from public.habits where id=pg_temp.h(8)),0,'a refused save leaves no quest behind');

-- A retry of the same creation changes nothing; a retry with a different skill name is refused.
select lives_ok($$select pg_temp.save(pg_temp.h(1),true,'custom',pg_temp.base('Run')||'{"trackAsSkill":true,"skillName":"Running"}')$$,'an identical creation retry is accepted');
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(1)),1,'a creation retry does not duplicate the skill');
select throws_ok($$select pg_temp.save(pg_temp.h(1),true,'custom',pg_temp.base('Run')||'{"trackAsSkill":true,"skillName":"Sprinting"}')$$,'22023',null,'a creation retry with a different skill name is refused');
select is((select name from public.skills where habit_id=pg_temp.h(1)),'Running','the refused retry left the name alone');

-- ===== Earning: the same event as the attribute =====
select is(pg_temp.str(pg_temp.u(1)),0,'the STR attribute starts at 0');
select lives_ok($$select pg_temp.done(pg_temp.h(1),'full')$$,'a full completion');
select is(pg_temp.sxp(pg_temp.h(1)),20,'a full completion earns 20 skill XP');
select is(pg_temp.str(pg_temp.u(1)),20,'and the attribute earns the same 20');
select is(pg_temp.ledger(pg_temp.h(1)),1,'one ledger row records the award');
select lives_ok($$select pg_temp.done(pg_temp.h(2),'easy')$$,'an easy completion');
select is(pg_temp.sxp(pg_temp.h(2)),4,'an easy completion earns 4 skill XP');
select is(pg_temp.str(pg_temp.u(1)),24,'the attribute earned 4 more');

-- Retry or replay of the same completion: refused, nothing added.
select throws_ok($$select pg_temp.done(pg_temp.h(1),'full')$$,'22023',null,'the same completion again is refused (retry or replay)');
select throws_ok($$select pg_temp.done(pg_temp.h(1),'easy')$$,'22023',null,'the same day again as easy is refused too');
select is(pg_temp.sxp(pg_temp.h(1)),20,'a retry did not double the skill XP');
select is(pg_temp.str(pg_temp.u(1)),24,'a retry did not double the attribute XP');
select is(pg_temp.ledger(pg_temp.h(1)),1,'a retry added no ledger row');

-- Undo reverses exactly what was awarded, and undoing twice is harmless.
select lives_ok($$select pg_temp.undo(pg_temp.h(1))$$,'undo');
select is(pg_temp.sxp(pg_temp.h(1)),0,'undo takes the skill XP back');
select is(pg_temp.ledger(pg_temp.h(1)),0,'undo removes the ledger row');
select is(pg_temp.str(pg_temp.u(1)),4,'undo takes the attribute XP back too');
select lives_ok($$select pg_temp.undo(pg_temp.h(1))$$,'undo again (a retry) is harmless');
select is(pg_temp.sxp(pg_temp.h(1)),0,'a second undo does not push the skill below 0');
select lives_ok($$select pg_temp.done(pg_temp.h(1),'full')$$,'completing again after an undo');
select is(pg_temp.sxp(pg_temp.h(1)),20,'earns again after an undo');

-- Only future completions earn: done BEFORE the skill existed, then the skill is switched on, then undone.
select lives_ok($$select pg_temp.done(pg_temp.h(5),'full')$$,'a quest with no skill is completed');
select lives_ok($$select pg_temp.save(pg_temp.h(5),false,'custom',pg_temp.base('No skill')||'{"trackAsSkill":true}')$$,'the skill is switched on afterwards');
select is(pg_temp.sxp(pg_temp.h(5)),0,'the earlier completion earns the new skill nothing');
select is(pg_temp.ledger(pg_temp.h(5)),0,'and no ledger row appears for it');
select lives_ok($$select pg_temp.undo(pg_temp.h(5))$$,'undoing that earlier completion');
select is(pg_temp.sxp(pg_temp.h(5)),0,'does not take anything from the skill (it never earned it)');
select is(pg_temp.str(pg_temp.u(1)),24,'the attribute did reverse its own 20 (44 down to 24)');
select lives_ok($$select pg_temp.done(pg_temp.h(5),'full')$$,'and the next completion');
select is(pg_temp.sxp(pg_temp.h(5)),20,'earns the skill XP from then on');

-- ===== Switching it off and on =====
select lives_ok($$select pg_temp.save(pg_temp.h(2),false,'custom',pg_temp.base('Read')||'{"trackAsSkill":false}')$$,'switching the choice off');
select is((select tracking from public.skills where habit_id=pg_temp.h(2)),false,'the skill stops earning');
select is(pg_temp.sxp(pg_temp.h(2)),4,'but keeps its XP');
select lives_ok($$select pg_temp.save(pg_temp.h(1),false,'custom',pg_temp.base('Run'))$$,'a save that does not mention the choice (an older app)');
select is((select tracking from public.skills where habit_id=pg_temp.h(1)),true,'leaves the choice as it was');
select lives_ok($$select pg_temp.undo(pg_temp.h(2))$$,'undoing a completion that earned while the choice was on');
select is(pg_temp.sxp(pg_temp.h(2)),0,'still reverses it after the choice went off');
select lives_ok($$select pg_temp.done(pg_temp.h(2),'full')$$,'completing while the choice is off');
select is(pg_temp.sxp(pg_temp.h(2)),0,'earns nothing for the skill');
select is(pg_temp.ledger(pg_temp.h(2)),0,'and writes no ledger row');
select is(pg_temp.str(pg_temp.u(1)),60,'the attribute still earns the full 20 (40 after the undo, then 60)');
select lives_ok($$select pg_temp.undo(pg_temp.h(2))$$,'undo of the unearned completion');
select is(pg_temp.sxp(pg_temp.h(2)),0,'takes nothing from the skill');
select lives_ok($$select pg_temp.save(pg_temp.h(2),false,'custom',pg_temp.base('Read')||'{"trackAsSkill":true}')$$,'switching the choice on again');
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(2)),1,'it is the same skill, not a second one');
select lives_ok($$select pg_temp.done(pg_temp.h(2),'full')$$,'completing');
select is(pg_temp.sxp(pg_temp.h(2)),20,'earns again');
select lives_ok($$select pg_temp.save(pg_temp.h(2),false,'custom',pg_temp.base('Read')||'{"trackAsSkill":true,"skillName":"Reading"}')$$,'renaming the skill');
select is((select name from public.skills where habit_id=pg_temp.h(2)),'Reading','the name changed');
select is(pg_temp.sxp(pg_temp.h(2)),20,'the XP did not');
select lives_ok($$select pg_temp.save(pg_temp.h(2),false,'custom',pg_temp.base('Read more')||'{"trackAsSkill":true}')$$,'renaming the quest');
select is((select name from public.skills where habit_id=pg_temp.h(2)),'Reading','does not rename a skill that was named by hand');

-- ===== Changing the kind of quest =====
select lives_ok($$select pg_temp.save(pg_temp.h(1),false,'custom',pg_temp.base('Run')||'{"questType":"one_time","scheduledDate":null,"trackAsSkill":false}')$$,'a tracked daily quest becomes a one-time quest');
select is((select tracking from public.skills where habit_id=pg_temp.h(1)),false,'its skill stops earning');
select is(pg_temp.sxp(pg_temp.h(1)),20,'and keeps its XP');
select throws_ok($$select pg_temp.save(pg_temp.h(1),false,'custom',pg_temp.base('Run')||'{"questType":"one_time","scheduledDate":null,"trackAsSkill":true}')$$,'22023',null,'it cannot be switched on while the quest is one-time');

-- ===== Archived, deleted =====
reset role;
-- A completion row that appears on an archived quest earns the skill nothing (and the attribute path is not touched here).
update public.habits set archived=true where id=pg_temp.h(5);
delete from public.habit_completions where habit_id=pg_temp.h(5) and completed_on=current_date;
select is(pg_temp.sxp(pg_temp.h(5)),0,'removing the completion (direct, as the cascade does) is exactly the undo');
insert into public.habit_completions(user_id,habit_id,completed_on,kind,xp_awarded) values(pg_temp.u(1),pg_temp.h(5),current_date,'full',20);
select is(pg_temp.sxp(pg_temp.h(5)),0,'a completion on an archived quest earns the skill nothing');
select is(pg_temp.ledger(pg_temp.h(5)),0,'and writes no ledger row');
update public.habits set archived=false where id=pg_temp.h(5);
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(5)),1,'an archived quest keeps its skill');
delete from public.habit_completions where habit_id=pg_temp.h(5) and completed_on=current_date;
insert into public.habit_completions(user_id,habit_id,completed_on,kind,xp_awarded) values(pg_temp.u(1),pg_temp.h(5),current_date,'full',20);
select is(pg_temp.sxp(pg_temp.h(5)),20,'restored, the next completion earns again');

-- Recovery writes a completion dated on the missed day, after the skill existed: it earns what the attribute earns (4).
insert into public.habit_completions(user_id,habit_id,completed_on,kind,xp_awarded) values(pg_temp.u(1),pg_temp.h(2),current_date-1,'easy',4);
select is(pg_temp.sxp(pg_temp.h(2)),24,'a recovery completion (past date, easy, 4 XP) earns the skill 4');

-- Ledger integrity.
select throws_ok($$insert into public.skill_xp_events(completion_id,skill_id,user_id,xp)
  select c.id,s.id,s.user_id,20 from public.habit_completions c join public.skills s on s.habit_id=c.habit_id where c.habit_id=pg_temp.h(5)$$,'23505',null,'a completion can be awarded to a skill only once');
select is((select count(*)::integer from public.skills s where s.xp<>coalesce((select sum(e.xp) from public.skill_xp_events e where e.skill_id=s.id),0)),0,'every skill''s XP equals the sum of its ledger');
select throws_ok($$update public.skills set xp=-1 where habit_id=pg_temp.h(5)$$,'23514',null,'skill XP cannot go negative');
select throws_ok($$insert into public.skills(user_id,habit_id,name) values(pg_temp.u(1),pg_temp.h(5),'Second')$$,'23505',null,'a quest has one skill only');
select throws_ok($$insert into public.skills(user_id,habit_id,name) values(pg_temp.u(1),pg_temp.h(5),'   ')$$,'23514',null,'a blank skill name is refused by the table');

-- A deleted quest takes its skill and its ledger with it; the attribute keeps its XP.
create temp table before_delete as select pg_temp.str(pg_temp.u(1)) as str_xp;
select lives_ok($$select public.delete_habit(pg_temp.h(5))$$,'deleting a quest that has a skill');
select is((select count(*)::integer from public.skills where habit_id=pg_temp.h(5)),0,'its skill is deleted with it');
select is((select count(*)::integer from public.skill_xp_events e where not exists(select 1 from public.skills s where s.id=e.skill_id)),0,'no orphan ledger rows remain');
select is(pg_temp.str(pg_temp.u(1)),(select str_xp from before_delete),'the attribute keeps its XP');

-- ===== Access =====
select set_config('request.jwt.claim.sub',pg_temp.u(2)::text,true);
set local role authenticated;
select public.initialize_account_time_zone('UTC');
select is((select count(*)::integer from public.skills),0,'another account sees none of the first account''s skills');
select is((select count(*)::integer from public.skill_xp_events),0,'nor their ledger');
select throws_ok($$insert into public.skills(user_id,habit_id,name) values(auth.uid(),pg_temp.h(1),'Mine')$$,'42501',null,'a client cannot write skills directly');
select throws_ok($$update public.skills set xp=9999$$,'42501',null,'a client cannot set skill XP');
select throws_ok($$delete from public.skills$$,'42501',null,'a client cannot delete skills directly');
select throws_ok($$insert into public.skill_xp_events(completion_id,skill_id,user_id,xp) values(gen_random_uuid(),gen_random_uuid(),auth.uid(),20)$$,'42501',null,'a client cannot write the ledger');
select throws_ok($$delete from public.skill_xp_events$$,'42501',null,'a client cannot erase ledger rows');
select throws_ok($$select pg_temp.save(pg_temp.h(1),false,'custom',pg_temp.base('Run')||'{"trackAsSkill":true}')$$,'42501',null,'another account cannot change the first account''s quest or skill');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.u(1)::text,true);
set local role authenticated;
select cmp_ok((select count(*)::integer from public.skills),'>=',3,'the owner sees their own skills');
reset role;

-- ===== Export and deleting the account =====
select ok((select count(*)=1 from jsonb_array_elements(private.owner_export_manifest()->'tables') e where e->>'table'='public.skills' and e->>'scope'='owner'),'the owner export lists the skills table');
select ok((select count(*)=1 from jsonb_array_elements(private.owner_export_manifest()->'tables') e where e->>'table'='public.skill_xp_events' and e->>'scope'='owner'),'the owner export lists the ledger table');
select is((select e->'export' from jsonb_array_elements(private.owner_export_manifest()->'tables') e where e->>'table'='public.skills'),
  '["id","user_id","habit_id","name","tracking","xp","created_at","updated_at"]'::jsonb,'the skills export columns are exactly these');
select is((select e->'export' from jsonb_array_elements(private.owner_export_manifest()->'tables') e where e->>'table'='public.skill_xp_events'),
  '["completion_id","skill_id","user_id","xp","created_at"]'::jsonb,'the ledger export columns are exactly these');
select is((select count(*)::integer from jsonb_array_elements(private.owner_export_manifest()->'foreignKeys') f
  where f->>'source' in ('public.skills','public.skill_xp_events')),5,'the five foreign keys are in the export manifest');

select set_config('request.jwt.claim.sub',pg_temp.u(3)::text,true);
insert into public.habits(id,user_id,name,easy_version,stat,quest_type,days) values(pg_temp.h(30),pg_temp.u(3),'Gone','x','STR','habit',array[1]);
insert into public.skills(id,user_id,habit_id,name) values('d5900000-0000-4000-a000-000000000030',pg_temp.u(3),pg_temp.h(30),'Gone skill');
insert into public.habit_completions(user_id,habit_id,completed_on,kind,xp_awarded) values(pg_temp.u(3),pg_temp.h(30),current_date,'full',20);
select is((select xp from public.skills where id='d5900000-0000-4000-a000-000000000030'),20,'a completion through a direct insert awards by the trigger (account 3)');
delete from auth.users where id=pg_temp.u(3);
select is((select count(*)::integer from public.skills where user_id=pg_temp.u(3)),0,'deleting the account removes its skills');
select is((select count(*)::integer from public.skill_xp_events where user_id=pg_temp.u(3)),0,'and its ledger');

select * from finish();
rollback;
