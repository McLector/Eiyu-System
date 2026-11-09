-- 070 (P3b): the weekly review input knows each habit's schedule, and there is one new AI notice and one new Terms version.
--
--   * public.ai_tracker_week_input (056) now also says, for each habit, what type it is, how many days it was scheduled this
--     week so far, how many of those were done, how many completions were extra (on a day it was not scheduled), which
--     weekdays it was scheduled and which scheduled days before today were not done. A day a habit was not scheduled is
--     never a miss, and neither is a due day that is today and still open. The top level gains daysSoFar (1 to 7,
--     today included). The old four fields and the stat totals mean what they meant before.
--   * Due days come from the occurrence rows the app already writes (habit_occurrences, written lazily up to today by
--     ensure_habit_occurrences). A day with no row yet is simply not counted as due, so a gap in the rows can hide a
--     scheduled day but can never invent a miss. The apps call ensure_habit_occurrences before asking for a review.
--   * The AI agreement now needs notice 2026-11-09-ai-notice-v3 (it also covers stage suggestions, worded for habits, their
--     schedules, completions and progress). An agreement given to 2026-11-08-weekly-debrief-v2 stops counting: one re-tick
--     for everyone. The adult box (2026-11-08-adult-v1) is unchanged and is not asked again.
--   * The Terms version is 2026-11-09-terms-v3 (the Terms text was a three-sentence stub). Accounts that accepted an earlier
--     version keep their record; the app asks for acceptance only when an account has none.
--
-- Deploy order: this migration and the ai-proxy go out together at release R. The new proxy requires the new input shape and
-- the old proxy refuses it. Old app builds cannot tick the AI box any more (they send the old notice version).
begin;

-- 1. The access rule and the permission call: the 066 bodies with the new AI notice version.
create or replace function private.processing_access(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c private.processing_consent%rowtype; m_version integer; adult boolean; ai_grant boolean; read_allowed boolean;
begin
 if p_user_id is null or not exists(select 1 from auth.users where id=p_user_id) then
  raise exception 'authentication required' using errcode='42501';
 end if;
 select * into c from private.processing_consent where user_id=p_user_id;
 select version into m_version from private.mailbox_state where user_id=p_user_id;
 adult:=coalesce(c.age_granted and c.age_notice='2026-11-08-adult-v1',false);
 ai_grant:=coalesce(c.ai_granted and c.ai_notice='2026-11-09-ai-notice-v3',false);
 read_allowed:=adult and private.mailbox_verified(p_user_id);
 return jsonb_build_object('contractVersion',1,'userId',p_user_id,
  'ageVersion',1,'consentVersion',coalesce(c.version,0),
  'authorityVersion',0,'mailboxVersion',coalesce(m_version,0),
  'ageEligible',adult,'ageConsent',adult,'aiConsent',ai_grant,
  'authorityState','not-required','canReadDebrief',read_allowed,'canGenerateDebrief',read_allowed and ai_grant);
end;$$;

create or replace function public.set_processing_consent(p_purpose text,p_granted boolean,p_notice_version text,
 p_expected_user_id uuid,p_expected_age_version integer,p_expected_consent_version integer,
 p_expected_authority_version integer,p_expected_mailbox_version integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s jsonb; c private.processing_consent%rowtype;
 expected_notice text; changed boolean;
begin
 if uid is null or uid is distinct from p_expected_user_id then
  raise exception 'account changed' using errcode='42501';
 end if;
 expected_notice:=case p_purpose when 'age-screening' then '2026-11-08-adult-v1'
  when 'weekly-debrief' then '2026-11-09-ai-notice-v3' end;
 if expected_notice is null or p_notice_version is distinct from expected_notice or p_granted is null then
  raise exception 'Review the current notice before changing this permission.' using errcode='22023';
 end if;
 perform 1 from auth.users where id=uid for update;
 s:=private.processing_access(uid);
 if (s->>'ageVersion')::integer is distinct from p_expected_age_version
  or (s->>'consentVersion')::integer is distinct from p_expected_consent_version
  or (s->>'authorityVersion')::integer is distinct from p_expected_authority_version
  or (s->>'mailboxVersion')::integer is distinct from p_expected_mailbox_version then
  raise exception 'Processing access changed. Refresh your choices.' using errcode='EP002';
 end if;
 if p_purpose='weekly-debrief' and p_granted and not (s->>'ageConsent')::boolean then
  raise exception 'Confirm you are 18 or older before turning on the AI weekly review.' using errcode='EP001';
 end if;
 select * into c from private.processing_consent where user_id=uid;
 changed:=case p_purpose when 'age-screening' then
  c.age_granted is distinct from p_granted or c.age_notice is distinct from expected_notice
  else c.ai_granted is distinct from p_granted or c.ai_notice is distinct from expected_notice end;
 if changed then
  insert into private.processing_consent(user_id,age_granted,age_notice,ai_granted,ai_notice,version)
   values(uid,case when p_purpose='age-screening' then p_granted else coalesce(c.age_granted,false) end,
    case when p_purpose='age-screening' then expected_notice else c.age_notice end,
    case when p_purpose='weekly-debrief' then p_granted else coalesce(c.ai_granted,false) end,
    case when p_purpose='weekly-debrief' then expected_notice else c.ai_notice end,coalesce(c.version,0)+1)
   on conflict(user_id) do update set age_granted=excluded.age_granted,age_notice=excluded.age_notice,
    ai_granted=excluded.ai_granted,ai_notice=excluded.ai_notice,version=excluded.version,changed_at=statement_timestamp();
  insert into private.processing_consent_events(user_id,purpose,granted,notice_version,version)
   values(uid,p_purpose,p_granted,expected_notice,coalesce(c.version,0)+1);
 end if;
 return private.processing_access(uid);
end;$$;

-- 2. Terms.
create or replace function public.accept_terms(p_version text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid();
begin
 if v_id is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_version is distinct from '2026-11-09-terms-v3' then
  raise exception 'Review the current Terms before accepting them.' using errcode='22023';
 end if;
 perform 1 from auth.users where id=v_id;
 if not found then raise exception 'authentication required' using errcode='42501'; end if;
 insert into private.terms_acceptance(user_id,version) values(v_id,p_version)
  on conflict (user_id) do update set version=excluded.version,accepted_at=excluded.accepted_at
  where private.terms_acceptance.version is distinct from excluded.version;
 return pg_catalog.jsonb_build_object('userId',v_id,'accepted',true,'version',p_version);
end;$$;

create or replace function private.capture_initial_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare t jsonb:=new.raw_user_meta_data->'terms';
begin
 if pg_catalog.jsonb_typeof(t)='object' and pg_catalog.jsonb_typeof(t->'version')='string'
  and t->>'version'='2026-11-09-terms-v3' then
  insert into private.terms_acceptance(user_id,version) values(new.id,'2026-11-09-terms-v3')
   on conflict (user_id) do nothing;
 end if;
 return new;
exception when others then
 -- A Terms record must never block a sign-up; the person is asked on the next screen instead.
 return new;
end;$$;

-- 3. The weekly input (056 body, extended). The checks stay in the public function; the counting is a separate function that
--    takes today as an argument, so a week in progress can be tested on any weekday.
create or replace function public.ai_tracker_week_input(p_user_id uuid,p_week_start date,p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tz text; today date; a jsonb;
begin
 perform private.require_processing_service();
 if p_user_id is null or p_week_start is null then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
 perform private.tracker_object_keys(p_expected,array['userId','ageVersion','mailboxVersion','consentVersion','authorityVersion']);
 perform private.tracker_argument_types(p_expected,'userId:uuid,ageVersion:integer,mailboxVersion:integer,consentVersion:integer,authorityVersion:integer');
 if (p_expected->>'userId')::uuid<>p_user_id then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
 perform 1 from auth.users where id=p_user_id for update;
 if not found then raise exception 'Account unavailable.' using errcode='42501'; end if;
 select coalesce(time_zone,'UTC') into tz from public.profiles where user_id=p_user_id;
 if tz is null then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
 today:=(statement_timestamp() at time zone tz)::date;
 if p_week_start<>today-(extract(isodow from today)::integer-1) then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
 a:=private.processing_access(p_user_id);
 if a->'ageVersion' is distinct from p_expected->'ageVersion' or a->'mailboxVersion' is distinct from p_expected->'mailboxVersion'
  or a->'consentVersion' is distinct from p_expected->'consentVersion' or a->'authorityVersion' is distinct from p_expected->'authorityVersion' then
  raise exception 'Processing access changed.' using errcode='EP002';
 end if;
 perform private.require_debrief_generation(p_user_id);
 return private.weekly_input_core(p_user_id,p_week_start,today);
end;$$;

create or replace function private.weekly_input_core(p_user_id uuid,p_week_start date,today date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare snap jsonb; habits jsonb; totals jsonb; protected boolean; n integer;
 names text[]:=array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
begin
 snap:=private.tracker_history_snapshot(p_user_id,p_week_start,p_week_start+7);
 with live as (
  select (h->>'id')::uuid id,h->>'name' name,h->>'stat' stat,t.ord from jsonb_array_elements(snap->'habits') with ordinality t(h,ord)
 ),allrows as (
  select (r->>'source_habit_id')::uuid id,r->>'habit_name' name,r->>'stat' stat,r->>'completion_kind' kind,r->>'quest_type' qtype,
   (r->>'historical_date')::date d,coalesce((r->>'scheduled')::boolean,false) sched,t.ord
  from jsonb_array_elements(snap->'rows') with ordinality t(r,ord)
 ),rws as (
  select * from allrows where kind is not null
 ),extra as (
  select distinct on (id) id,name,stat,ord from allrows where id not in(select id from live) order by id,ord
 ),roots as (
  select id,name,stat,0 grp,ord from live union all select id,name,stat,1,ord from extra
 ),agg as (
  select r.id,r.name,r.stat,r.grp,r.ord,
   coalesce((select ar.qtype from allrows ar where ar.id=r.id and ar.qtype is not null order by ar.ord limit 1),
    (select hq.quest_type from public.habits hq where hq.id=r.id and hq.user_id=p_user_id),'habit') qtype,
   (select count(*) from rws w where w.id=r.id and w.kind='full') full_count,
   (select count(*) from rws w where w.id=r.id and w.kind<>'full') easy_count,
   (select count(distinct ar.d) from allrows ar where ar.id=r.id and ar.sched) due_days,
   (select count(*) from rws w where w.id=r.id and w.sched) done_due,
   (select count(*) from rws w where w.id=r.id and not w.sched) done_off,
   coalesce((select jsonb_agg(names[extract(isodow from x.d)::integer] order by x.d)
     from (select distinct ar.d from allrows ar where ar.id=r.id and ar.sched) x),'[]'::jsonb) due_on,
   coalesce((select jsonb_agg(names[extract(isodow from x.d)::integer] order by x.d)
     from (select distinct ar.d from allrows ar where ar.id=r.id and ar.sched and ar.d<today
       and not exists(select 1 from rws w where w.id=r.id and w.d=ar.d and w.sched)) x),'[]'::jsonb) missed_on
  from roots r
 )
 select coalesce(jsonb_agg(jsonb_build_object('name',name,'stat',stat,'fullCount',full_count,'easyCount',easy_count,'type',qtype,
   'dueDays',due_days,'doneOnDue',done_due,'doneOffDue',done_off,'dueOn',due_on,'missedOn',missed_on) order by grp,ord),'[]'::jsonb),
  exists(select 1 from agg g where not exists(select 1 from private.tracker_input_provenance p
   where p.object_kind='habit' and p.object_id=g.id and p.user_id=p_user_id and p.input_kind='basic')),
  count(*)::integer,
  jsonb_build_object('STR',coalesce(sum(full_count+easy_count) filter (where stat='STR'),0),'INT',coalesce(sum(full_count+easy_count) filter (where stat='INT'),0),
   'DEX',coalesce(sum(full_count+easy_count) filter (where stat='DEX'),0),'WIS',coalesce(sum(full_count+easy_count) filter (where stat='WIS'),0),
   'CHA',coalesce(sum(full_count+easy_count) filter (where stat='CHA'),0))
 into habits,protected,n,totals from agg;
 if protected and not (private.tracker_processing_access(p_user_id)->>'canWriteCustom')::boolean then
  raise exception 'Tracker processing permission required.' using errcode='ET002';
 end if;
 if n>100 then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
 return jsonb_build_object('habits',habits,'statTotals',totals,'daysSoFar',(today-p_week_start)+1);
end;$$;
revoke all on function private.weekly_input_core(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function private.weekly_input_core(uuid,date,date) to postgres;

commit;
