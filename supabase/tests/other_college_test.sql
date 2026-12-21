-- Students whose college isn't listed: they pick "Other" and type the college's name.
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function public.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;

-- a registration row with the given college and typed name; true if the database accepts it
create function pg_temp.saves(col text, other text, sid text, mail text) returns boolean language plpgsql as $$
begin
  insert into public.students (cohort_id, college_id, college_other, name, student_id, email, phone, year, branch, github,
    coding, data, ui, writing, presenting, github_comfort, consent_data, status)
  values ('ai-builders-jan-2027', col, other, 'Student', sid, mail, '9876543210', '2nd year', 'CSE', 'gh', 2, 2, 2, 2, 2, 2, true, 'confirmed');
  return true;
exception when check_violation or unique_violation then return false;
end $$;

insert into colleges (id, name) values ('col-a', 'College A');

select expect('the Other college exists and is active', (select count(*) from colleges where id = 'other' and active), 1);
select expect('a listed college with no typed name', pg_temp.saves('col-a', null, 'A1', 'a1@x.test')::int, 1);
select expect('a listed college may not carry a typed name', pg_temp.saves('col-a', 'Somewhere', 'A2', 'a2@x.test')::int, 0);
select expect('Other needs a typed name', pg_temp.saves('other', null, 'O1', 'o1@x.test')::int, 0);
select expect('Other with a typed name', pg_temp.saves('other', 'Sri Venkateswara College', 'R1', 'o2@x.test')::int, 1);
select expect('same roll number, different unlisted college', pg_temp.saves('other', 'Andhra Loyola College', 'R1', 'o3@x.test')::int, 1);
select expect('same roll number, same unlisted college (any case)', pg_temp.saves('other', 'andhra loyola college', 'r1', 'o4@x.test')::int, 0);
select expect('same roll number at the same listed college', pg_temp.saves('col-a', null, 'a1', 'a3@x.test')::int, 0);
