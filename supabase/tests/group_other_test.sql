-- Grouping the students who typed their college under "Other".
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function public.expect(label text, got text, want text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;
create function pg_temp.add(col text, other text, sid text) returns uuid language sql as $$
  insert into public.students (cohort_id, college_id, college_other, name, student_id, email, phone, year, branch, github,
    coding, data, ui, writing, presenting, github_comfort, consent_data, status)
  values ('ai-builders-jan-2027', col, other, 'Student ' || sid, sid, lower(sid) || '@x.test', '9876543210', '2nd year', 'CSE', 'gh', 2, 2, 2, 2, 2, 2, true, 'confirmed')
  returning id
$$;
create function pg_temp.fails(ids uuid[], col text, nm text) returns text language plpgsql as $$
begin perform public.app_group_other(ids, col, nm); return 'no error'; exception when raise_exception then return sqlerrm; end $$;
create function pg_temp.id(sid text) returns uuid language sql as $$ select id from public.students where student_id = sid $$;
create function pg_temp.col(sid text) returns text language sql as $$ select college_id || '/' || coalesce(college_other, '-') from public.students where student_id = sid $$;

insert into colleges (id, name) values ('col-a', 'College A & B');
select pg_temp.add('col-a', null, 'A1'), pg_temp.add('other', 'Aditya University', 'U1'), pg_temp.add('other', 'ADITYA UNIVERSITY', 'U2'),
  pg_temp.add('other', 'Aditya university', 'U3'), pg_temp.add('other', 'College A', 'C1'), pg_temp.add('other', 'Rajamahendri institute of engineering and technology', 'R1'),
  pg_temp.add('other', 'Else', 'E1'), pg_temp.add('other', 'Else', 'P1');
update students set student_id = 'A1' where student_id = 'E1'; -- same student ID as someone at College A
insert into email_log (to_email, kind, status, student_id, college_id) select email, 'registered', 'sent', id, 'other' from students where student_id = 'U1';

select expect('key ignores case, spaces and punctuation', college_key(' Aditya  UNIVERSITY.'), college_key('aditya university'));
select expect('key reads & as and', college_key('A & B'), college_key('a and b'));

-- a saved draft and a published team under Other
insert into teams (id, cohort_id, college_id, number, name, status, leader_id) values
  ('00000000-0000-0000-0000-000000000001', 'ai-builders-jan-2027', 'other', 1, 'Team D1', 'draft', pg_temp.id('U1')),
  ('00000000-0000-0000-0000-000000000002', 'ai-builders-jan-2027', 'other', 2, 'Team D2', 'draft', pg_temp.id('U2')),
  ('00000000-0000-0000-0000-000000000003', 'ai-builders-jan-2027', 'other', 3, 'Team P', 'published', pg_temp.id('P1'));
update students set team_id = '00000000-0000-0000-0000-000000000001', team_role = 'Data' where student_id in ('U1', 'R1');
update students set team_id = '00000000-0000-0000-0000-000000000002', team_role = 'Data' where student_id = 'U2';
update students set team_id = '00000000-0000-0000-0000-000000000003', team_role = 'Data' where student_id = 'P1';

create temp table r as select app_group_other(array[pg_temp.id('U1'), pg_temp.id('U2')], null, 'Aditya University') j;
select expect('a new college is added', (select j ->> 'college' || '/' || (j ->> 'created') || '/' || jsonb_array_length(j -> 'moved') from r), 'aditya-university/true/2');
select expect('it is on the public list', (select name || active from colleges where id = 'aditya-university'), 'Aditya Universitytrue');
-- both students were added in the same instant, so the order they come back in isn't fixed
select expect('the typed names are kept in the result', (select string_agg(x ->> 'typed', '|' order by x ->> 'typed' collate "C") from r, jsonb_array_elements(j -> 'moved') x), 'ADITYA UNIVERSITY|Aditya University');
select expect('the student moved', pg_temp.col('U2'), 'aditya-university/-');
select expect('the student not chosen stays', pg_temp.col('U3'), 'other/Aditya university');
select expect('a draft keeps the others and loses its leader', (select count(s.id) || '/' || coalesce(t.leader_id::text, '-') from teams t join students s on s.team_id = t.id where t.name = 'Team D1' group by t.leader_id), '1/-');
select expect('a draft with nobody left goes', (select count(*)::text from teams where name = 'Team D2'), '0');
select expect('their emails follow', (select college_id from email_log limit 1), 'aditya-university');

select expect('the same name again uses the college on the list', (select j ->> 'college' || '/' || (j ->> 'created') from (select app_group_other(array[pg_temp.id('U3')], '', 'aditya  UNIVERSITY') j) x), 'aditya-university/false');
select expect('moving to a listed college', (select j ->> 'name' from (select app_group_other(array[pg_temp.id('C1')], 'col-a', null) j) x), 'College A & B');
select expect('a long name gets a short id cut at a word', (select j ->> 'college' from (select app_group_other(array[pg_temp.id('R1')], null, 'Rajamahendri institute of engineering and technology') j) x), 'rajamahendri-institute-of');

select expect('the same student ID can''t be at a college twice', (pg_temp.fails(array(select id from students where college_other = 'Else' and student_id = 'A1'), 'col-a', null) like '%already registered at College A & B%')::text, 'true');
select expect('a published team stays as it is', (pg_temp.fails(array[pg_temp.id('P1')], 'col-a', null) like '%published team%')::text, 'true');
select expect('if nobody can move, no college is added', pg_temp.fails(array[pg_temp.id('P1')], null, 'Brand New') || (select count(*) from colleges where name = 'Brand New'),
  'No student could be moved: ' || (select reference from students where student_id = 'P1') || ' already in a published team.0');
select expect('not into Other', pg_temp.fails(array[pg_temp.id('P1')], null, 'other'), 'Choose a college other than "Other".');
select expect('not without a name', pg_temp.fails(array[pg_temp.id('P1')], null, ' '), 'Enter the name of the college.');
select expect('students of listed colleges are never moved', pg_temp.fails(array[pg_temp.id('U1')], 'col-a', null), 'These students are no longer under Other. Reload the page.');
select expect('signed-in users can''t call it', has_function_privilege('authenticated', 'app_group_other(uuid[], text, text)', 'execute')::text, 'false');
