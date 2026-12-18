-- Weekly scoring and judging: who sees what. Participants never read these tables (the participant function
-- shows them their own team's released feedback); staff read their colleges; nobody but the server writes.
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
insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, consent_data, status)
select 'ai-builders-jan-2027', case when i <= 2 then 'col-a' else 'col-b' end, 'Student ' || i, 'S' || i, 's' || i || '@x.test',
  '9' || lpad(i::text, 9, '0'), '2nd year', 'CSE', 'gh' || i, 2, 2, 2, 2, 2, 2, true, 'confirmed'
from generate_series(1, 4) i;
create function pg_temp.sid(e text) returns uuid language sql as $$ select id from public.students where email = e $$;

set role service_role;
select app_save_teams('ai-builders-jan-2027', 'col-a', jsonb_build_array(jsonb_build_object('number', 1, 'name', 'Team Godavari',
  'members', jsonb_build_array(jsonb_build_object('student', pg_temp.sid('s1@x.test'), 'role', 'Data'), jsonb_build_object('student', pg_temp.sid('s2@x.test'), 'role', 'Retrieval')))));
select app_save_teams('ai-builders-jan-2027', 'col-b', jsonb_build_array(jsonb_build_object('number', 1, 'name', 'Team Ganga',
  'members', jsonb_build_array(jsonb_build_object('student', pg_temp.sid('s3@x.test'), 'role', 'Data'), jsonb_build_object('student', pg_temp.sid('s4@x.test'), 'role', 'Retrieval')))));
reset role;
update teams set status = 'published';

-- What the scoring job writes (as the service role) and staff add.
insert into team_weeks (team_id, week, cohort_id, college_id, pass, delivery, deliverables, feedback, released_at)
select id, 1, cohort_id, college_id, 'deadline', 'on_time', '[{"name":"prepare.py","status":"on_time","path":"prepare.py"}]',
  '{"summary":"Good start."}', now() from teams;
insert into member_weeks (student_id, week, team_id, cohort_id, college_id, merged_prs, reviews, rule_met, substance)
select s.id, 1, s.team_id, s.cohort_id, s.college_id, 1, 1, true, 3 from students s;
insert into team_judging (team_id, cohort_id, college_id, panel, updated_by) select id, cohort_id, college_id, '{"demo": 12}', 'admin@rtih.test' from teams;
insert into member_judging (student_id, cohort_id, college_id, distinction, reason, updated_by)
select id, cohort_id, college_id, 'exclude', 'Did no work', 'admin@rtih.test' from students where email = 's4@x.test';

do $$ begin insert into team_weeks (team_id, week, cohort_id, college_id, pass, delivery) select id, 2, cohort_id, college_id, 'deadline', 'great' from teams limit 1;
  raise exception 'FAIL bad delivery accepted'; exception when check_violation then raise warning 'ok  delivery is checked'; end $$;
do $$ begin update member_weeks set substance = 7; raise exception 'FAIL rating out of range accepted';
  exception when check_violation then raise warning 'ok  AI ratings are 0-4'; end $$;
do $$ begin update team_judging set override_score = 90; raise exception 'FAIL override without a reason accepted';
  exception when check_violation then raise warning 'ok  an override needs a reason'; end $$;
do $$ begin update settings set scoring = '[]'; raise exception 'FAIL scoring must be an object';
  exception when check_violation then raise warning 'ok  settings.scoring is an object'; end $$;
do $$ begin update settings set starter_repo = 'not a repo'; raise exception 'FAIL bad starter repo accepted';
  exception when check_violation then raise warning 'ok  starter_repo is owner/name'; end $$;

-- ---------------------------------------------------------------- participants: nothing directly
set role authenticated; set request.jwt.claims = '{"email":"s1@x.test"}';
select public.expect('participant: no team_weeks', (select count(*) from team_weeks), 0);
select public.expect('participant: no member_weeks', (select count(*) from member_weeks), 0);
select public.expect('participant: no team_judging', (select count(*) from team_judging), 0);
select public.expect('participant: no member_judging', (select count(*) from member_judging), 0);
do $$ begin update member_weeks set substance = 4; raise exception 'FAIL participant changed a rating';
  exception when insufficient_privilege then raise warning 'ok  participants cannot change ratings'; end $$;

-- ---------------------------------------------------------------- staff: coordinator their college, admin all; nobody writes
set request.jwt.claims = '{"email":"coord@b.test"}';
select public.expect('coordinator B: own college team_weeks', (select count(*) from team_weeks), 1);
select public.expect('coordinator B: own college member_weeks', (select count(*) from member_weeks), 2);
select public.expect('coordinator B: own college judging', (select count(*) from team_judging), 1);
select public.expect('coordinator B: own college member judging', (select count(*) from member_judging), 1);
do $$ begin update team_judging set selected = true; raise exception 'FAIL coordinator selected a team';
  exception when insufficient_privilege then raise warning 'ok  coordinators cannot select'; end $$;
set request.jwt.claims = '{"email":"admin@rtih.test"}';
select public.expect('admin: every team_weeks', (select count(*) from team_weeks), 2);
select public.expect('admin: every member_weeks', (select count(*) from member_weeks), 4);
do $$ begin insert into team_judging (team_id, cohort_id, college_id, updated_by) select id, cohort_id, college_id, 'x' from teams limit 1;
  raise exception 'FAIL admin wrote judging directly'; exception when insufficient_privilege then raise warning 'ok  judging goes through the staff function'; end $$;
reset role;
set role anon;
do $$ begin perform 1 from team_weeks; raise exception 'FAIL anon read team_weeks';
  exception when insufficient_privilege then raise warning 'ok  anon: no team_weeks'; end $$;
reset role;

-- ---------------------------------------------------------------- the AI's final judging and selection
set role service_role;
update team_judging set ai_marks = '{"usefulness": {"points": 20, "why": "Real need"}}', ai_runs = '[{"usefulness": 20}]',
  ai_flags = '[]', ai_model = 'test-model', ai_judged_at = now(), selected = true, selected_by = 'ai'
  where team_id = (select id from teams where name = 'Team Godavari');
update cohorts set selection_at = now(), selection_by = 'ai' where id = 'ai-builders-jan-2027';
reset role;
select public.expect('final judging saved', (select count(*) from team_judging where ai_judged_at is not null and selected_by = 'ai'), 1);
do $$ begin update team_judging set ai_marks = '[1]'; raise exception 'FAIL ai_marks took an array';
  exception when check_violation then raise warning 'ok  ai_marks is an object'; end $$;
do $$ begin update team_judging set selected_by = 'panel'; raise exception 'FAIL selected_by took panel';
  exception when check_violation then raise warning 'ok  selected by ai or staff'; end $$;
do $$ begin update cohorts set selection_by = 'someone'; raise exception 'FAIL selection_by took someone';
  exception when check_violation then raise warning 'ok  cohort selection by ai or staff'; end $$;
set request.jwt.claims = '{"email":"admin@rtih.test"}';
set role authenticated;
do $$ begin update cohorts set selection_at = null; raise exception 'FAIL admin cleared the selection directly';
  exception when insufficient_privilege then raise warning 'ok  the selection goes through the staff function'; end $$;
reset role;

-- ---------------------------------------------------------------- a team deleted: its weeks and judging go too
delete from teams where name = 'Team Ganga';
select public.expect('cascade: team_weeks', (select count(*) from team_weeks), 1);
select public.expect('cascade: member_weeks', (select count(*) from member_weeks where college_id = 'col-b'), 0);
select public.expect('cascade: team_judging', (select count(*) from team_judging), 1);
