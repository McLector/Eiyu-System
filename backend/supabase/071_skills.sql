-- P4a: skills. A daily quest can be tracked as one skill (one skill per quest, an editable name that starts as the quest's
-- name). A skill earns the same XP as the attribute, from the SAME completion insert, and undo takes it back.
--
-- How the award stays single (no parallel system):
--  * public.skill_xp_events is a ledger with the completion id as its primary key, so one completion can be awarded to
--    a skill once. The ledger row is written by a trigger on the habit_completions insert, so every path that completes
--    a quest (complete_habit, complete_habit_recovery, increment_habit_progress) awards through the one event, and a
--    retry, a replay or a second device that loses the race fails on the existing unique (habit_id, completed_on)
--    before any award is written.
--  * Undo deletes the completion; the ledger row goes with it (cascade) and a trigger takes its XP off the skill.
--    A completion made before the skill existed, or while the choice was off, has no ledger row, so undoing it takes
--    nothing from the skill.
--  * Only a skill that is tracking, on a daily quest (quest_type 'habit') that is not archived, earns. A recovery
--    completion is dated on the missed day but is inserted now, so it earns the same as the attribute.
--  * public.skills.xp is a stored total kept by the ledger triggers (the same way the stats table keeps its total).
--    The level, the tier and the cap at level 60 are worked out in the apps from this one number; XP keeps counting
--    past the cap.
--  * A deleted quest takes its skill and ledger with it (foreign keys); archiving keeps the skill. Deleting the
--    account removes both tables through auth.users.
--  * The choice and the name travel on the existing 'habit-save' write (keys trackAsSkill and skillName), so they ride
--    the same revision, target and permission checks as the quest itself.

create table public.skills (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 habit_id uuid not null references public.habits(id) on delete cascade,
 name text not null check (length(name) between 1 and 80 and length(regexp_replace(name,'[[:space:]]','','g'))>0),
 tracking boolean not null default true,
 xp integer not null default 0 check (xp>=0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (habit_id)
);
create index skills_user_id_idx on public.skills(user_id);

create table public.skill_xp_events (
 completion_id uuid primary key references public.habit_completions(id) on delete cascade,
 skill_id uuid not null references public.skills(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 xp integer not null check (xp>0),
 created_at timestamptz not null default now()
);
create index skill_xp_events_skill_id_idx on public.skill_xp_events(skill_id);
create index skill_xp_events_user_id_idx on public.skill_xp_events(user_id);

alter table public.skills enable row level security;
alter table public.skill_xp_events enable row level security;
create policy skills_select_own on public.skills for select to authenticated using (auth.uid()=user_id);
create policy skill_xp_events_select_own on public.skill_xp_events for select to authenticated using (auth.uid()=user_id);
revoke all on public.skills,public.skill_xp_events from public,anon,authenticated;
grant select on public.skills,public.skill_xp_events to authenticated;

-- The award. Runs inside the completion insert, so it cannot happen without the completion or twice for it.
create function private.award_skill_xp() returns trigger
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 if new.xp_awarded<=0 then return null; end if;
 select s.id into sid from public.skills s join public.habits h on h.id=s.habit_id
  where s.habit_id=new.habit_id and s.tracking and h.quest_type='habit' and not h.archived
  for share of s;
 if sid is not null then
  insert into public.skill_xp_events(completion_id,skill_id,user_id,xp) values(new.id,sid,new.user_id,new.xp_awarded);
 end if;
 return null;
end;$$;
revoke all on function private.award_skill_xp() from public,anon,authenticated,service_role;
create trigger habit_completions_award_skill_xp after insert on public.habit_completions
 for each row execute function private.award_skill_xp();

-- The stored total follows the ledger exactly. A skill that is itself being deleted simply has no row left to change.
create function private.apply_skill_xp_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  update public.skills set xp=xp+new.xp,updated_at=pg_catalog.now() where id=new.skill_id;
  return null;
 end if;
 update public.skills set xp=greatest(0,xp-old.xp),updated_at=pg_catalog.now() where id=old.skill_id;
 return null;
end;$$;
revoke all on function private.apply_skill_xp_event() from public,anon,authenticated,service_role;
create trigger skill_xp_events_apply after insert or delete on public.skill_xp_events
 for each row execute function private.apply_skill_xp_event();

-- The choice and the name, on the existing quest save. The original function keeps all its checks (it rejects any key
-- it does not know, so the skill keys are taken off before it runs). Writes are made inside apply_tracker_write, which
-- already holds the quest row locked, so a switch cannot race a completion of the same quest.
alter function private.save_tracker_habit(uuid,boolean,text,jsonb) rename to save_tracker_habit_before_skills;
revoke all on function private.save_tracker_habit_before_skills(uuid,boolean,text,jsonb) from public,anon,authenticated,service_role;
create function private.save_tracker_habit(p_id uuid,p_create boolean,p_mode text,p_input jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare existed boolean; want boolean; sname text; h public.habits%rowtype; sk public.skills%rowtype;
 has_choice boolean; has_name boolean;
begin
 if jsonb_typeof(p_input) is distinct from 'object' then
  return private.save_tracker_habit_before_skills(p_id,p_create,p_mode,p_input);
 end if;
 has_choice:=p_input ? 'trackAsSkill' and jsonb_typeof(p_input->'trackAsSkill') is distinct from 'null';
 has_name:=p_input ? 'skillName' and jsonb_typeof(p_input->'skillName') is distinct from 'null';
 if has_choice then
  if jsonb_typeof(p_input->'trackAsSkill') is distinct from 'boolean' then raise exception 'Invalid tracker input.' using errcode='22023'; end if;
  want:=(p_input->>'trackAsSkill')::boolean;
 end if;
 if has_name then
  if jsonb_typeof(p_input->'skillName') is distinct from 'string' or want is distinct from true or p_mode is distinct from 'custom' then
   raise exception 'Invalid tracker input.' using errcode='22023';
  end if;
  sname:=public.trim_profile_text(p_input->>'skillName');
  if sname is null or length(sname) not between 1 and 80 or length(regexp_replace(sname,'[[:space:]]','','g'))=0 then
   raise exception 'Enter a valid skill name.' using errcode='22023';
  end if;
 end if;
 select exists(select 1 from public.habits where id=p_id) into existed;
 p_id:=private.save_tracker_habit_before_skills(p_id,p_create,p_mode,p_input-'trackAsSkill'-'skillName');
 select * into h from public.habits where id=p_id;
 select * into sk from public.skills where habit_id=p_id for update;
 if want and h.quest_type<>'habit' then raise exception 'Only daily quests can be skills.' using errcode='22023'; end if;
 if p_create and existed then
  -- A retry of a creation that already landed must carry the same skill choice and name.
  if want and (sk.id is null or not sk.tracking or (sname is not null and sk.name is distinct from sname))
     or not coalesce(want,false) and sk.id is not null and sk.tracking then
   raise exception 'Creation input changed.' using errcode='22023';
  end if;
  return p_id;
 end if;
 if want then
  if sk.id is null then
   insert into public.skills(user_id,habit_id,name) values(h.user_id,p_id,coalesce(sname,h.name));
  else
   update public.skills set tracking=true,name=coalesce(sname,name),updated_at=pg_catalog.now() where id=sk.id;
  end if;
 elsif sk.id is not null and sk.tracking and (want is not null or h.quest_type<>'habit') then
  update public.skills set tracking=false,updated_at=pg_catalog.now() where id=sk.id;
 end if;
 return p_id;
end;$$;
revoke all on function private.save_tracker_habit(uuid,boolean,text,jsonb) from public,anon,authenticated,service_role;

-- Export. Both tables join the owner's data (columns, plus their foreign keys in the order the snapshot compares).
alter function private.owner_export_manifest() rename to owner_export_manifest_before_skills;
create function private.owner_export_manifest() returns jsonb
language sql immutable set search_path='' as $$
 with base as (select private.owner_export_manifest_before_skills() m)
 select jsonb_build_object(
  'tables',(select jsonb_agg(e order by ord) from base,jsonb_array_elements(base.m->'tables') with ordinality t(e,ord))
   ||'[{"table":"public.skills","export":["id","user_id","habit_id","name","tracking","xp","created_at","updated_at"],"exclude":[],"scope":"owner"},
       {"table":"public.skill_xp_events","export":["completion_id","skill_id","user_id","xp","created_at"],"exclude":[],"scope":"owner"}]'::jsonb,
  'foreignKeys',(select jsonb_agg(f order by f->>'source',f->>'definition')
   from base,jsonb_array_elements(base.m->'foreignKeys'
    ||'[{"source":"public.skills","definition":"FOREIGN KEY (habit_id) REFERENCES public.habits(id) ON DELETE CASCADE"},
        {"source":"public.skills","definition":"FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE"},
        {"source":"public.skill_xp_events","definition":"FOREIGN KEY (completion_id) REFERENCES public.habit_completions(id) ON DELETE CASCADE"},
        {"source":"public.skill_xp_events","definition":"FOREIGN KEY (skill_id) REFERENCES public.skills(id) ON DELETE CASCADE"},
        {"source":"public.skill_xp_events","definition":"FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE"}]'::jsonb) f));
$$;
revoke all on function private.owner_export_manifest_before_skills(),private.owner_export_manifest() from public,anon,authenticated,service_role;
alter function private.owner_export_manifest_before_skills() owner to postgres;
alter function private.owner_export_manifest() owner to postgres;
