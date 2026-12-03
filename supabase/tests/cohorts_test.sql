-- Access rules for cohorts, sessions, recordings, attendance and announcements.
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- A tiny assertion helper; every role may call it.
create function public.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;
grant execute on function public.expect(text, bigint, bigint) to public;

-- ---------------------------------------------------------------- data
insert into cohorts (id, name, status, starts_on, ends_on) values
  ('agents-mar-2027', 'AI Agents Cohort', 'open', '2027-03-07', '2027-04-04'),
  ('secret-pilot', 'Pilot (draft)', 'draft', null, null);
insert into colleges (id, name) values ('col-a', 'College A'), ('col-b', 'College B');
insert into staff (email, role, college_id) values ('admin@rtih.test', 'admin', null), ('coord@a.test', 'coordinator', 'col-a');

-- s1..s6 in the January cohort (s1-s4 college A, s5-s6 college B); s1 also joins the March cohort;
-- s7 only in March; s6 has withdrawn.
insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, consent_data, status)
select 'ai-builders-jan-2027', case when i <= 4 then 'col-a' else 'col-b' end, 'Student ' || i, 'S' || i, 's' || i || '@x.test',
  '9' || lpad(i::text, 9, '0'), '2nd year', 'CSE', 'gh' || i, 2, 2, 2, 2, 2, 2, true, case when i = 6 then 'withdrawn' else 'confirmed' end
from generate_series(1, 6) i;
insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, consent_data, status)
values ('agents-mar-2027', 'col-a', 'Student 1', 'S1', 's1@x.test', '9000000001', '2nd year', 'CSE', 'gh1', 2, 2, 2, 2, 2, 2, true, 'confirmed'),
       ('agents-mar-2027', 'col-a', 'Student 7', 'S7', 's7@x.test', '9000000007', '2nd year', 'CSE', 'gh7', 2, 2, 2, 2, 2, 2, true, 'confirmed');

-- the same email may not register twice for one cohort
do $$ begin
  insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, consent_data)
  values ('agents-mar-2027', 'col-b', 'Again', 'X9', 's7@x.test', '9000000099', '2nd year', 'CSE', 'ghx', 2, 2, 2, 2, 2, 2, true);
  raise exception 'FAIL duplicate email in one cohort was accepted';
exception when unique_violation then raise warning 'ok  duplicate email in one cohort refused';
end $$;

insert into sessions (id, cohort_id, week, title, kind, starts_at, join_url, recording_url, published) values
  ('00000000-0000-0000-0000-000000000001', 'ai-builders-jan-2027', 1, 'Week 1 live', 'live', '2027-01-10T05:30:00Z', 'https://meet.example/abc', 'https://youtu.be/xyz', true),
  ('00000000-0000-0000-0000-000000000002', 'ai-builders-jan-2027', 2, 'Week 2 live', 'live', '2027-01-17T05:30:00Z', 'https://meet.example/abc', null, false),
  ('00000000-0000-0000-0000-000000000003', 'agents-mar-2027', 1, 'Agents week 1', 'live', '2027-03-07T05:30:00Z', null, null, true),
  ('00000000-0000-0000-0000-000000000004', 'secret-pilot', 1, 'Pilot session', 'live', '2027-05-01T05:30:00Z', null, null, true);
insert into announcements (cohort_id, title, body, created_by) values
  ('ai-builders-jan-2027', 'Teams are out', 'Check your email.', 'admin@rtih.test'),
  ('agents-mar-2027', 'Welcome', 'See you on Sunday.', 'admin@rtih.test');

-- ---------------------------------------------------------------- the server marks attendance
set role service_role;
select public.expect('attendance: only students of the session''s cohort are saved',
  app_mark_attendance('00000000-0000-0000-0000-000000000001',
    array(select id from students where email in ('s1@x.test', 's2@x.test', 's5@x.test', 's6@x.test', 's7@x.test')), 'admin@rtih.test', 'import'), 3);
  -- s1 (January row), s2 and s5; not s6 (withdrawn) and not s7 (March only)
select public.expect('attendance: marking twice adds nothing',
  app_mark_attendance('00000000-0000-0000-0000-000000000001', array(select id from students where email = 's2@x.test'), 'admin@rtih.test', 'staff'), 0);

-- teams are saved per cohort: a March student can't join a January team
do $$ begin
  perform app_save_teams('ai-builders-jan-2027', 'col-a', jsonb_build_array(jsonb_build_object('number', 1, 'name', 'Team Kaveri',
    'members', jsonb_build_array(jsonb_build_object('student', (select id from students where email = 's7@x.test'), 'role', 'Data')))));
  raise exception 'FAIL a student from another cohort was put in a team';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise warning 'ok  team save refuses students of another cohort';
end $$;
select public.expect('teams: January team saved', app_save_teams('ai-builders-jan-2027', 'col-a', (
  select jsonb_build_array(jsonb_build_object('number', 1, 'name', 'Team Kaveri', 'members', jsonb_agg(jsonb_build_object('student', id, 'role', 'Data'))))
  from students where cohort_id = 'ai-builders-jan-2027' and college_id = 'col-a' and email in ('s1@x.test', 's2@x.test'))), 1);
-- the same team name may be used again in another cohort
select public.expect('teams: a name can repeat across cohorts', app_save_teams('agents-mar-2027', 'col-a', (
  select jsonb_build_array(jsonb_build_object('number', 1, 'name', 'Team Kaveri', 'members', jsonb_agg(jsonb_build_object('student', id, 'role', 'Data'))))
  from students where cohort_id = 'agents-mar-2027')), 1);
update teams set status = 'published';
reset role;

-- ---------------------------------------------------------------- the public key
set role anon;
select public.expect('anon: sees open and running cohorts, not drafts', (select count(*) from cohorts), 2);
select public.expect('anon: public schedule has published sessions of visible cohorts', (select count(*) from session_schedule), 2);
select public.expect('anon: schedule says a recording exists', (select count(*) from session_schedule where has_recording), 1);
do $$ begin perform count(*) from sessions; raise exception 'FAIL anon could read sessions';
exception when insufficient_privilege then raise warning 'ok  anon blocked from sessions (links stay private)'; end $$;
do $$ begin perform count(*) from announcements; raise exception 'FAIL anon could read announcements';
exception when insufficient_privilege then raise warning 'ok  anon blocked from announcements'; end $$;
do $$ begin perform count(*) from attendance; raise exception 'FAIL anon could read attendance';
exception when insufficient_privilege then raise warning 'ok  anon blocked from attendance'; end $$;
do $$ begin insert into cohorts (id, name) values ('evil-cohort', 'x'); raise exception 'FAIL anon could create a cohort';
exception when insufficient_privilege then raise warning 'ok  anon cannot create cohorts'; end $$;
reset role;

-- ---------------------------------------------------------------- a participant (s1: January and March)
set role authenticated; set request.jwt.claims = '{"email":"s1@x.test"}';
select public.expect('s1: sees both own registrations', (select count(*) from students), 2);
select public.expect('s1: published sessions of own cohorts only (no drafts, no pilot)', (select count(*) from sessions), 2);
select public.expect('s1: recording link readable', (select count(*) from sessions where recording_url is not null), 1);
select public.expect('s1: announcements of own cohorts', (select count(*) from announcements), 2);
select public.expect('s1: own attendance only', (select count(*) from attendance), 1);
select public.expect('s1: own teams only', (select count(*) from teams), 2);
select public.expect('s1: no staff rows', (select count(*) from staff), 0);
do $$ begin perform pay_token from students limit 1; raise exception 'FAIL pay_token readable by a participant';
exception when insufficient_privilege then raise warning 'ok  pay_token hidden from participants'; end $$;
do $$ begin perform key_secret_id from teams limit 1; raise exception 'FAIL key_secret_id readable';
exception when insufficient_privilege then raise warning 'ok  team key column hidden'; end $$;
do $$ begin update sessions set title = 'hacked'; raise exception 'FAIL participant could edit a session';
exception when insufficient_privilege then raise warning 'ok  participants cannot edit sessions'; end $$;
do $$ begin insert into attendance (session_id, student_id, marked_by) values ('00000000-0000-0000-0000-000000000003', (select id from students limit 1), 'me');
  raise exception 'FAIL participant could mark own attendance';
exception when insufficient_privilege then raise warning 'ok  participants cannot mark attendance'; end $$;
do $$ begin perform app_mark_attendance('00000000-0000-0000-0000-000000000003', array[]::uuid[], 'me', 'staff');
  raise exception 'FAIL participant could call the attendance function';
exception when insufficient_privilege then raise warning 'ok  attendance function blocked for participants'; end $$;

-- s7 (March only) does not see January
set request.jwt.claims = '{"email":"s7@x.test"}';
select public.expect('s7: only the March session', (select count(*) from sessions), 1);
select public.expect('s7: only the March announcement', (select count(*) from announcements), 1);
select public.expect('s7: sees no other student', (select count(*) from students where email <> 's7@x.test'), 0);

-- s6 has withdrawn: no sessions, no announcements
set request.jwt.claims = '{"email":"s6@x.test"}';
select public.expect('s6 (withdrawn): no sessions', (select count(*) from sessions), 0);
select public.expect('s6 (withdrawn): no announcements', (select count(*) from announcements), 0);

-- someone who never registered
set request.jwt.claims = '{"email":"stranger@x.test"}';
select public.expect('stranger: no sessions', (select count(*) from sessions), 0);
select public.expect('stranger: no students', (select count(*) from students), 0);
select public.expect('stranger: no draft cohorts', (select count(*) from cohorts where status = 'draft'), 0);

-- ---------------------------------------------------------------- staff
set request.jwt.claims = '{"email":"coord@a.test"}';
select public.expect('coordinator: sees draft cohorts too', (select count(*) from cohorts), 3);
select public.expect('coordinator: all sessions, drafts included', (select count(*) from sessions), 4);
select public.expect('coordinator: attendance of own college only', (select count(*) from attendance), 2);
select public.expect('coordinator: students of own college, every cohort', (select count(*) from students), 6);

set request.jwt.claims = '{"email":"admin@rtih.test"}';
select public.expect('admin: all attendance', (select count(*) from attendance), 3);
select public.expect('admin: all students', (select count(*) from students), 8);
reset role;

-- ---------------------------------------------------------------- deleting a cohort's keys leaves the other cohort's
insert into vault.secrets (id, name, secret) values ('00000000-0000-0000-0000-0000000000aa', 'k1', 'sk-a'), ('00000000-0000-0000-0000-0000000000bb', 'k2', 'sk-b');
update teams set key_secret_id = '00000000-0000-0000-0000-0000000000aa' where cohort_id = 'ai-builders-jan-2027';
update teams set key_secret_id = '00000000-0000-0000-0000-0000000000bb' where cohort_id = 'agents-mar-2027';
set role service_role;
select public.expect('keys: January keys deleted', app_delete_team_keys('ai-builders-jan-2027', 'col-a'), 1);
reset role;
select public.expect('keys: March key kept', (select count(*) from vault.secrets), 1);

-- ---------------------------------------------------------------- cohort checks
do $$ begin insert into cohorts (id, name, starts_on, ends_on) values ('bad-dates', 'Bad dates', '2027-05-01', '2027-04-01');
  raise exception 'FAIL end before start accepted';
exception when check_violation then raise warning 'ok  end date before start refused'; end $$;
do $$ begin insert into cohorts (id, name) values ('Bad Id!', 'Bad id'); raise exception 'FAIL bad cohort id accepted';
exception when check_violation then raise warning 'ok  bad cohort id refused'; end $$;
do $$ begin insert into sessions (cohort_id, title, kind) values ('agents-mar-2027', 'No time', 'live');
  raise exception 'FAIL live session without a time accepted';
exception when check_violation then raise warning 'ok  live session needs a start time'; end $$;
