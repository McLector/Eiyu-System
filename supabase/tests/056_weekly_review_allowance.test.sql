begin;
-- P3a: the weekly review is limited to 2 generations per account-local Monday-to-Sunday week, counted on the server.
-- The first generation counts, a failed one is given back, and the count is the same on every device.
-- Test-only template, as in 026: exercises the quota beneath 051 (the same body real admission calls).
create function pg_temp.ai_policy_begin(p_user_id uuid,p_action text,p_request_id uuid,p_week_start date)
returns jsonb language sql security definer set search_path='' as $$
 select private.ai_begin_request_before_admission(p_user_id,p_action,p_request_id,p_week_start);
$$;
alter function pg_temp.ai_policy_begin(uuid,text,uuid,date) owner to postgres;
revoke all on function pg_temp.ai_policy_begin(uuid,text,uuid,date) from public,anon,authenticated;
grant execute on function pg_temp.ai_policy_begin(uuid,text,uuid,date) to service_role;

-- n-th test user and n-th test request.
create function pg_temp.u(n integer) returns uuid language sql immutable as $$
 select ('d5600000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.r(n integer) returns uuid language sql immutable as $$
 select ('d5600000-0000-4001-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
-- The Monday of today's week in a zone.
create function pg_temp.mon(tz text default 'UTC') returns date language sql stable as $$
 select d - (extract(isodow from d)::integer - 1)
 from (select (statement_timestamp() at time zone tz)::date as d) x;
$$;
grant execute on function pg_temp.u(integer), pg_temp.r(integer), pg_temp.mon(text) to service_role, authenticated, anon;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local statement_timeout = '30s';

select no_plan();

-- Users 1..12 (UTC) and 13 (Pacific/Auckland), 14 (UTC, will change zone).
insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(n), 'weekly-' || n || '@example.invalid',
  jsonb_build_object('display_name', 'Weekly ' || n,
    'time_zone', case when n = 13 then 'Pacific/Auckland' else 'UTC' end, 'birth_date', '2000-01-01')
from generate_series(1, 14) n;
update private.mailbox_state set verified_version = version, verified_at = now() where user_id::text like 'd5600000%';
insert into private.processing_consent(user_id, age_granted, age_notice, ai_granted, ai_notice, version)
select pg_temp.u(n), true, '2026-11-08-adult-v1', true, '2026-11-08-weekly-debrief-v2', 2 from generate_series(1, 14) n;

-- A saved review for this week, for the users that "already have one".
create function pg_temp.add_review(p_user uuid, p_week date) returns void language sql as $$
 insert into public.weekly_summaries(user_id, week_start, summary) values (p_user, p_week, 'A saved review.');
$$;
create function pg_temp.used(p_user uuid, p_week date) returns integer language sql as $$
 select coalesce((select request_count from private.ai_user_daily_usage
   where user_id = p_user and action = 'weekly-review-week' and usage_date = p_week), 0);
$$;

-- Shape.
select ok(to_regprocedure('public.get_weekly_review_allowance()') is not null, 'the allowance read exists');
select ok(to_regprocedure('public.reserve_weekly_summary_regen(date)') is null, 'the old reservation RPC is gone');
select ok(
  coalesce((select has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('public.get_weekly_review_allowance()')), false),
  'signed-in users can read their allowance and signed-out callers cannot');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- 1. The first generation (no review yet) counts; the second is allowed; the third is refused. No ticket is needed.
select is((pg_temp.ai_policy_begin(pg_temp.u(1), 'weekly-summary', pg_temp.r(1), pg_temp.mon())->>'allowed'), 'true', 'first generation is allowed');
select is((pg_temp.ai_policy_begin(pg_temp.u(1), 'weekly-summary', pg_temp.r(1), pg_temp.mon())->>'requestClass'), 'initial', 'with no review yet it is the initial class');
reset role;
select is(pg_temp.used(pg_temp.u(1), pg_temp.mon()), 1, 'the first generation counts as 1');
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(1), 'weekly-summary', pg_temp.r(2), pg_temp.mon())->>'allowed'), 'true', 'second generation is allowed');
select is((pg_temp.ai_policy_begin(pg_temp.u(1), 'weekly-summary', pg_temp.r(3), pg_temp.mon())->>'reason'), 'user_limit', 'third generation is refused for the limit');
reset role;
select is(pg_temp.used(pg_temp.u(1), pg_temp.mon()), 2, 'a refusal does not count');
select is((select count(*) from private.ai_logical_requests where user_id = pg_temp.u(1))::integer, 2, 'a refusal creates no request record');
select is((select count(*) from private.ai_user_daily_usage where user_id = pg_temp.u(1) and action = 'weekly-summary-initial'), 0::bigint, 'the old daily bucket is not used');
select is((select count(*) from private.ai_pending_weekly_regenerations where user_id = pg_temp.u(1)), 0::bigint, 'no reservation ticket is created');

-- 2. With a review already saved, a regeneration takes the same path and the same count (no ticket, no daily cap).
select pg_temp.add_review(pg_temp.u(2), pg_temp.mon());
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(2), 'weekly-summary', pg_temp.r(11), pg_temp.mon())->>'allowed'), 'true', 'a regeneration needs no ticket');
select is((pg_temp.ai_policy_begin(pg_temp.u(2), 'weekly-summary', pg_temp.r(11), pg_temp.mon())->>'requestClass'), 'regeneration', 'with a review saved it is the regeneration class');
select is((pg_temp.ai_policy_begin(pg_temp.u(2), 'weekly-summary', pg_temp.r(12), pg_temp.mon())->>'allowed'), 'true', 'the second regeneration is allowed');
select is((pg_temp.ai_policy_begin(pg_temp.u(2), 'weekly-summary', pg_temp.r(13), pg_temp.mon())->>'reason'), 'user_limit', 'the third is refused');
reset role;
select is(pg_temp.used(pg_temp.u(2), pg_temp.mon()), 2, 'regenerations count against the same weekly 2');

-- 3. A request id that comes back (a retry) is not charged twice.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(3), 'weekly-summary', pg_temp.r(21), pg_temp.mon())->>'allowed'), 'true', 'a request is admitted');
select is((pg_temp.ai_policy_begin(pg_temp.u(3), 'weekly-summary', pg_temp.r(21), pg_temp.mon())->>'allowed'), 'true', 'the same request id is admitted again');
reset role;
select is(pg_temp.used(pg_temp.u(3), pg_temp.mon()), 1, 'the same request id is charged once');

-- 4. A stale week (the client crossed a Monday) is refused, not counted.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select pg_temp.ai_policy_begin(pg_temp.u(4), 'weekly-summary', pg_temp.r(31), pg_temp.mon() - 7)$$, 'P0001', 'requested week is not the current account week', 'last week cannot be generated');
select throws_ok($$select pg_temp.ai_policy_begin(pg_temp.u(4), 'weekly-summary', pg_temp.r(32), pg_temp.mon() + 7)$$, 'P0001', 'requested week is not the current account week', 'next week cannot be generated');
reset role;
select is(pg_temp.used(pg_temp.u(4), pg_temp.mon()), 0, 'a stale-week refusal does not count');

-- 5. Last week being full does not block this week, and is left alone.
insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
values (pg_temp.u(5), pg_temp.mon() - 7, 'weekly-review-week', 2);
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(5), 'weekly-summary', pg_temp.r(41), pg_temp.mon())->>'allowed'), 'true', 'a full previous week does not block this week');
reset role;
select is(pg_temp.used(pg_temp.u(5), pg_temp.mon()), 1, 'this week starts from 0');
select is(pg_temp.used(pg_temp.u(5), pg_temp.mon() - 7), 2, 'last week is untouched');

-- 6. A different day in the same week still sees the week's count (the key is the week, not the day).
insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
values (pg_temp.u(6), pg_temp.mon(), 'weekly-review-week', 2);
-- ...and a stale daily bucket from the old model does not count as this week's usage.
insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
values (pg_temp.u(7), (statement_timestamp() at time zone 'UTC')::date, 'weekly-summary-initial', 2);
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(6), 'weekly-summary', pg_temp.r(51), pg_temp.mon())->>'reason'), 'user_limit', 'a spent week stays spent whatever the day');
select is((pg_temp.ai_policy_begin(pg_temp.u(7), 'weekly-summary', pg_temp.r(52), pg_temp.mon())->>'allowed'), 'true', 'the old daily bucket no longer limits the review');

-- 7. Other actions do not touch the weekly count, and do not count against it.
select is((pg_temp.ai_policy_begin(pg_temp.u(8), 'easy-versions', pg_temp.r(61), null)->>'allowed'), 'true', 'a suggestion is allowed');
select is((pg_temp.ai_policy_begin(pg_temp.u(8), 'easy-versions', pg_temp.r(62), null)->>'allowed'), 'true', 'a second suggestion is allowed');
select is((pg_temp.ai_policy_begin(pg_temp.u(8), 'weekly-summary', pg_temp.r(63), pg_temp.mon())->>'allowed'), 'true', 'the review is unaffected by suggestions');
reset role;
select is(pg_temp.used(pg_temp.u(8), pg_temp.mon()), 1, 'only the review counted toward the weekly 2');

-- 8. Refund: a failed request gives the count back (initial and regeneration alike), once, never below 0.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(9), 'weekly-summary', pg_temp.r(71), pg_temp.mon())->>'allowed'), 'true', 'initial admitted');
select is((pg_temp.ai_policy_begin(pg_temp.u(9), 'weekly-summary', pg_temp.r(72), pg_temp.mon())->>'allowed'), 'true', 'second admitted');
select is((pg_temp.ai_policy_begin(pg_temp.u(9), 'weekly-summary', pg_temp.r(73), pg_temp.mon())->>'reason'), 'user_limit', 'full');
select is(public.ai_release_request(pg_temp.r(71)), true, 'refunding a failed initial request reports true');
reset role;
select is(pg_temp.used(pg_temp.u(9), pg_temp.mon()), 1, 'the refund gives the count back');
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.ai_release_request(pg_temp.r(71)), false, 'a double refund is a no-op');
select is((pg_temp.ai_policy_begin(pg_temp.u(9), 'weekly-summary', pg_temp.r(74), pg_temp.mon())->>'allowed'), 'true', 'the refunded slot can be used again');
reset role;
select is(pg_temp.used(pg_temp.u(9), pg_temp.mon()), 2, 'and it is full again');
select pg_temp.add_review(pg_temp.u(10), pg_temp.mon());
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(10), 'weekly-summary', pg_temp.r(81), pg_temp.mon())->>'requestClass'), 'regeneration', 'a regeneration is admitted');
select is(public.ai_release_request(pg_temp.r(81)), true, 'a failed regeneration is refunded too');
reset role;
select is(pg_temp.used(pg_temp.u(10), pg_temp.mon()), 0, 'its count is given back');
update private.ai_user_daily_usage set request_count = 0 where user_id = pg_temp.u(9) and action = 'weekly-review-week';
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.ai_release_request(pg_temp.r(72))$$, 'refunding with a zero counter does not fail');
reset role;
select is(pg_temp.used(pg_temp.u(9), pg_temp.mon()), 0, 'the count never goes below zero');

-- 9. Cross-week refund: begun in last week, refunded now, the count goes back to LAST week's row.
insert into private.ai_logical_requests(request_id, user_id, action, request_class, account_date, week_start)
values (pg_temp.r(91), pg_temp.u(11), 'weekly-summary', 'initial', pg_temp.mon() - 5, pg_temp.mon() - 7);
insert into private.ai_user_daily_usage(user_id, usage_date, action, request_count)
values (pg_temp.u(11), pg_temp.mon() - 7, 'weekly-review-week', 2), (pg_temp.u(11), pg_temp.mon(), 'weekly-review-week', 1);
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.ai_release_request(pg_temp.r(91)), true, 'a request from last week can be refunded');
reset role;
select is(pg_temp.used(pg_temp.u(11), pg_temp.mon() - 7), 1, 'the count goes back to the week it was charged in');
select is(pg_temp.used(pg_temp.u(11), pg_temp.mon()), 1, 'this week is not touched by the refund');

-- 10. The week follows the account time zone at the time of the request.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(13), 'weekly-summary', pg_temp.r(101), pg_temp.mon('Pacific/Auckland'))->>'weekStart'),
  pg_temp.mon('Pacific/Auckland')::text, 'the week is the one in the account zone');
reset role;
select is(pg_temp.used(pg_temp.u(13), pg_temp.mon('Pacific/Auckland')), 1, 'it is counted against that local week');
-- A zone change moves later requests to the new zone's week; the old week's count stays where it was.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select pg_temp.ai_policy_begin(pg_temp.u(14), 'weekly-summary', pg_temp.r(111), pg_temp.mon('UTC'));
reset role;
update public.profiles set time_zone = 'Pacific/Kiritimati' where user_id = pg_temp.u(14);
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((pg_temp.ai_policy_begin(pg_temp.u(14), 'weekly-summary', pg_temp.r(112), pg_temp.mon('Pacific/Kiritimati'))->>'allowed'), 'true', 'after a zone change the new zone''s week is used');
reset role;
select is(pg_temp.used(pg_temp.u(14), pg_temp.mon('Pacific/Kiritimati')),
  case when pg_temp.mon('UTC') = pg_temp.mon('Pacific/Kiritimati') then 2 else 1 end,
  'inside one local week the count carries over; across a boundary the new week starts fresh');
select is(pg_temp.used(pg_temp.u(14), pg_temp.mon('UTC')),
  case when pg_temp.mon('UTC') = pg_temp.mon('Pacific/Kiritimati') then 2 else 1 end,
  'the old week keeps its count');

-- 11. The CHECK is a backstop: the count can never be stored above 2.
select throws_ok($$update private.ai_user_daily_usage set request_count = 3 where user_id = pg_temp.u(1) and action = 'weekly-review-week'$$,
  '23514', null, 'a third generation cannot be stored even if the code were wrong');

-- 12. The allowance read.
create function pg_temp.allowance_as(p_user uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select public.get_weekly_review_allowance() into r;
  execute 'reset role';
  return r;
end;
$$;
select is((pg_temp.allowance_as(pg_temp.u(12))->>'used')::integer, 0, 'no generation yet reads as 0 used');
select is((pg_temp.allowance_as(pg_temp.u(12))->>'limit')::integer, 2, 'the limit is 2');
select is((pg_temp.allowance_as(pg_temp.u(12))->>'remaining')::integer, 2, 'remaining is 2');
select is((pg_temp.allowance_as(pg_temp.u(12))->>'weekStart'), pg_temp.mon()::text, 'it names the current week');
select is((pg_temp.allowance_as(pg_temp.u(12))->>'resetsOn'), (pg_temp.mon() + 7)::text, 'it names the next Monday as the reset day');
select is((pg_temp.allowance_as(pg_temp.u(1))->>'used')::integer, 2, 'a spent week reads as 2 used');
select is((pg_temp.allowance_as(pg_temp.u(1))->>'remaining')::integer, 0, 'with 0 remaining');
select is((pg_temp.allowance_as(pg_temp.u(5))->>'used')::integer, 1, 'last week''s count is not mixed in');
select is((pg_temp.allowance_as(pg_temp.u(13))->>'weekStart'), pg_temp.mon('Pacific/Auckland')::text, 'the week and reset day follow the account zone');
select is((pg_temp.allowance_as(pg_temp.u(13))->>'resetsOn'), (pg_temp.mon('Pacific/Auckland') + 7)::text, 'including the reset day');
select throws_ok($$set local role anon; select public.get_weekly_review_allowance()$$, '42501', null, 'a signed-out caller is refused');
reset role;

-- 13. The cutover: a review saved this week counts as 1 used; nothing else is created.
select pg_temp.add_review(pg_temp.u(12), pg_temp.mon());
select pg_temp.add_review(pg_temp.u(3), pg_temp.mon() - 7);
select private.backfill_weekly_review_allowance();
select is(pg_temp.used(pg_temp.u(12), pg_temp.mon()), 1, 'this week''s existing review counts as 1 of 2');
select is((select count(*) from private.ai_user_daily_usage where user_id = pg_temp.u(12) and action = 'weekly-review-week'), 1::bigint, 'one counter row was made');
select is(pg_temp.used(pg_temp.u(3), pg_temp.mon() - 7), 0, 'an old week''s review is not counted');
select is(pg_temp.used(pg_temp.u(2), pg_temp.mon()), 2, 'an existing higher count is never lowered');
select private.backfill_weekly_review_allowance();
select is(pg_temp.used(pg_temp.u(12), pg_temp.mon()), 1, 'running the backfill again changes nothing');

select * from finish();
rollback;
