-- Team setup (leader, repository, key checks) and weekly check-ins: who sees what.
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function public.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;
grant execute on function public.expect(text, bigint, bigint) to public;

insert into colleges (id, name) values ('col-a', 'College A'), ('col-b', 'College B');
insert into staff (email, role, college_id) values ('admin@rtih.test', 'admin', null), ('coord@b.test', 'coordinator', 'col-b');
-- s1..s6 college A, s7..s8 college B
insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, consent_data, status)
select 'ai-builders-jan-2027', case when i <= 6 then 'col-a' else 'col-b' end, 'Student ' || i, 'S' || i, 's' || i || '@x.test',
  '9' || lpad(i::text, 9, '0'), '2nd year', 'CSE', 'gh' || i, 2, 2, 2, 2, 2, 2, true, 'confirmed'
from generate_series(1, 8) i;
create function pg_temp.sid(e text) returns uuid language sql as $$ select id from public.students where email = e $$;

-- ---------------------------------------------------------------- the leader is saved with the team
set role service_role;
select app_save_teams('ai-builders-jan-2027', 'col-a', jsonb_build_array(
  -- no flag: the Infra and testing member leads
  jsonb_build_object('number', 1, 'name', 'Team Godavari', 'members', jsonb_build_array(
    jsonb_build_object('student', pg_temp.sid('s1@x.test'), 'role', 'Data'),
    jsonb_build_object('student', pg_temp.sid('s2@x.test'), 'role', 'Infra and testing'))),
  -- an explicit leader wins
  jsonb_build_object('number', 2, 'name', 'Team Krishna', 'members', jsonb_build_array(
    jsonb_build_object('student', pg_temp.sid('s3@x.test'), 'role', 'Infra and testing'),
    jsonb_build_object('student', pg_temp.sid('s4@x.test'), 'role', 'Data', 'leader', true))),
  -- neither: the first member
  jsonb_build_object('number', 3, 'name', 'Team Kaveri', 'members', jsonb_build_array(
    jsonb_build_object('student', pg_temp.sid('s5@x.test'), 'role', 'Data'),
    jsonb_build_object('student', pg_temp.sid('s6@x.test'), 'role', 'Retrieval')))));
select app_save_teams('ai-builders-jan-2027', 'col-b', jsonb_build_array(
  jsonb_build_object('number', 1, 'name', 'Team Ganga', 'members', jsonb_build_array(
    jsonb_build_object('student', pg_temp.sid('s7@x.test'), 'role', 'Infra and testing'),
    jsonb_build_object('student', pg_temp.sid('s8@x.test'), 'role', 'Data')))));
reset role;
select public.expect('leader: Infra and testing', (select count(*) from teams where name = 'Team Godavari' and leader_id = pg_temp.sid('s2@x.test')), 1);
select public.expect('leader: explicit flag', (select count(*) from teams where name = 'Team Krishna' and leader_id = pg_temp.sid('s4@x.test')), 1);
select public.expect('leader: first member', (select count(*) from teams where name = 'Team Kaveri' and leader_id = pg_temp.sid('s5@x.test')), 1);

update teams set status = 'published', repo_url = 'https://github.com/gh2/aicoe-team-01', repo_status = 'missing_members',
  repo_missing = '{gh1}', key_status = 'ok', key_last4 = 'ab12', key_secret_id = '00000000-0000-0000-0000-0000000000aa';
do $$ begin update teams set repo_url = 'javascript:alert(1)'; raise exception 'FAIL bad repo_url accepted';
  exception when check_violation then raise warning 'ok  repo_url must be a GitHub link'; end $$;
do $$ begin update teams set key_status = 'lots'; raise exception 'FAIL bad key_status accepted';
  exception when check_violation then raise warning 'ok  key_status is checked'; end $$;

insert into team_checkins (team_id, week, cohort_id, college_id, image_path, uploaded_by)
select id, 1, cohort_id, college_id, college_id || '/' || cohort_id || '/' || id || '/week-1.png', leader_id from teams;
insert into storage.objects (bucket_id, name) select 'team-checkins', image_path from team_checkins;

-- ---------------------------------------------------------------- participants: own team only, never the key
set role authenticated; set request.jwt.claims = '{"email":"s1@x.test"}';
select public.expect('s1: own team with its setup', (select count(*) from teams where repo_status = 'missing_members' and key_status = 'ok' and leader_id is not null), 1);
select public.expect('s1: own team check-ins only', (select count(*) from team_checkins), 1);
select public.expect('s1: no check-in files directly', (select count(*) from storage.objects where bucket_id = 'team-checkins'), 0);
do $$ begin perform key_secret_id from teams limit 1; raise exception 'FAIL key_secret_id readable';
  exception when insufficient_privilege then raise warning 'ok  key_secret_id hidden'; end $$;
do $$ begin insert into team_checkins (team_id, week, cohort_id, college_id, image_path) select id, 2, cohort_id, college_id, 'x' from teams limit 1;
  raise exception 'FAIL participant wrote a check-in'; exception when insufficient_privilege then raise warning 'ok  participants cannot write check-ins'; end $$;
do $$ begin update teams set repo_status = 'ok'; raise exception 'FAIL participant updated a team';
  exception when insufficient_privilege then raise warning 'ok  participants cannot mark their repo ok'; end $$;
set request.jwt.claims = '{"email":"stranger@x.test"}';
select public.expect('stranger: no check-ins', (select count(*) from team_checkins), 0);

-- ---------------------------------------------------------------- staff: coordinator their college, admin all
set request.jwt.claims = '{"email":"coord@b.test"}';
select public.expect('coordinator B: own college check-ins', (select count(*) from team_checkins), 1);
select public.expect('coordinator B: own college files', (select count(*) from storage.objects where bucket_id = 'team-checkins'), 1);
select public.expect('coordinator B: sees team setup', (select count(*) from teams where key_status = 'ok'), 1);
select public.expect('coordinator B: sees reminder state', (select count(*) from teams where checkin_reminded_week = 0 and setup_reminded_at is null), 1);
set request.jwt.claims = '{"email":"admin@rtih.test"}';
select public.expect('admin: every check-in', (select count(*) from team_checkins), 4);
select public.expect('admin: every file', (select count(*) from storage.objects where bucket_id = 'team-checkins'), 4);
reset role;
set role anon;
do $$ begin perform count(*) from team_checkins; raise exception 'FAIL anon read check-ins';
  exception when insufficient_privilege then raise warning 'ok  anon blocked from check-ins'; end $$;
reset role;

-- ---------------------------------------------------------------- reminders are claimed once per week
update teams set checkin_reminded_week = 1 where college_id = 'col-b' and checkin_reminded_week < 1;
select public.expect('week 1 reminder claimed once', (select count(*) from teams where college_id = 'col-b' and checkin_reminded_week < 1), 0);

-- ---------------------------------------------------------------- deleting keys forgets the check too
set role service_role;
select public.expect('keys deleted (stub vault is empty)', app_delete_team_keys('ai-builders-jan-2027', 'col-a'), 0);
reset role;
select public.expect('key status cleared for college A', (select count(*) from teams where college_id = 'col-a' and key_status is not null), 0);
select public.expect('college B untouched', (select count(*) from teams where college_id = 'col-b' and key_status = 'ok'), 1);
