-- An admin corrects a student's details (app_edit_student).
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function public.expect(label text, got text, want text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;
create function pg_temp.id(sid text) returns uuid language sql as $$ select id from public.students where student_id = sid $$;
create function pg_temp.fails(s uuid, j jsonb) returns text language plpgsql as $$
begin perform app_edit_student(s, j); return 'saved'; exception when others then return sqlerrm; end $$;

insert into colleges (id, name) values ('col-a', 'College A'), ('col-b', 'College B');
insert into students (cohort_id, college_id, name, student_id, email, phone, year, branch, github, knows, coding, data, ui, writing, presenting, github_comfort, consent_data, status)
select 'ai-builders-jan-2027', 'col-a', 'Student ' || x, x, lower(x) || '@x.test', '9876543210', '2nd year', 'CSE', 'gh', 'friend@x.test', 2, 2, 2, 2, 2, 2, true, 'confirmed'
from unnest(array['L1', 'M1', 'S1', 'P1']) x;
insert into teams (id, cohort_id, college_id, number, name, status, leader_id) values
  ('00000000-0000-0000-0000-000000000001', 'ai-builders-jan-2027', 'col-a', 1, 'Draft two', 'draft', pg_temp.id('L1')),
  ('00000000-0000-0000-0000-000000000002', 'ai-builders-jan-2027', 'col-a', 2, 'Draft one', 'draft', pg_temp.id('S1')),
  ('00000000-0000-0000-0000-000000000003', 'ai-builders-jan-2027', 'col-a', 3, 'Published', 'published', pg_temp.id('P1'));
update students set team_role = 'Data', team_id = case student_id when 'S1' then '00000000-0000-0000-0000-000000000002'::uuid
  when 'P1' then '00000000-0000-0000-0000-000000000003' else '00000000-0000-0000-0000-000000000001' end;
insert into email_log (to_email, kind, status, student_id, college_id) values ('l1@x.test', 'registered', 'sent', pg_temp.id('L1'), 'col-a');

select app_edit_student(pg_temp.id('L1'), '{"name":"New Name","email":"new@x.test","coding":3,"knows":null}');
select expect('only the fields given change', (select concat_ws('|', name, email, phone, coding, data, coalesce(knows, '-'), college_id, team_role) from students where student_id = 'L1'), 'New Name|new@x.test|9876543210|3|2|-|col-a|Data');
select expect('the same college is not a move', pg_temp.fails(pg_temp.id('P1'), '{"college_id":"col-a","year":"PG"}'), 'saved');

select app_edit_student(pg_temp.id('L1'), '{"college_id":"col-b"}');
select expect('moving college leaves the draft team', (select college_id || '|' || coalesce(team_id::text, '-') || '|' || coalesce(team_role, '-') from students where student_id = 'L1'), 'col-b|-|-');
select expect('the draft keeps the others, without that leader', (select count(s.id) || '/' || coalesce(t.leader_id::text, '-') from teams t join students s on s.team_id = t.id where t.name = 'Draft two' group by t.leader_id), '1/-');
select expect('their emails follow', (select college_id from email_log limit 1), 'col-b');
select app_edit_student(pg_temp.id('S1'), '{"college_id":"other","college_other":"Unlisted College"}');
select expect('a draft with nobody left goes', (select count(*)::text from teams where name = 'Draft one'), '0');
select app_edit_student(pg_temp.id('S1'), '{"college_id":"col-a","college_other":null}');
select expect('from Other to the list', (select college_id || '|' || coalesce(college_other, '-') from students where student_id = 'S1'), 'col-a|-');

select expect('not out of a published team''s college', (pg_temp.fails(pg_temp.id('P1'), '{"college_id":"col-b"}') like '%published team%')::text, 'true');
select expect('other details can change in a published team', pg_temp.fails(pg_temp.id('P1'), '{"phone":"9123456789"}'), 'saved');
select expect('an email already used in the cohort', (pg_temp.fails(pg_temp.id('M1'), '{"email":"s1@x.test"}') like '%students_email_uq%')::text, 'true');
select expect('a student ID already used at the college', (pg_temp.fails(pg_temp.id('M1'), '{"student_id":"s1"}') like '%students_sid_uq%')::text, 'true');
select expect('no such student', pg_temp.fails(gen_random_uuid(), '{}'), 'Student not found.');
select expect('signed-in users can''t call it', has_function_privilege('authenticated', 'app_edit_student(uuid, jsonb)', 'execute')::text, 'false');
