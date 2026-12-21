-- Students whose college isn't listed pick "Other" and type its name.
-- They are grouped under one "Other" college, so teams are formed among them like any other college.
alter table public.students add column college_other text
  check (college_other is null or length(college_other) between 2 and 120);
alter table public.students add constraint students_college_other_ck
  check ((college_id = 'other') = (college_other is not null));

insert into public.colleges (id, name) values ('other', 'Other') on conflict (id) do nothing;

-- Staff read students column by column (see the first migration), so the new column needs its own grant.
grant select (college_other) on public.students to authenticated;

-- One registration per college student ID in each cohort. Under "Other" the typed college name counts too,
-- so two students from different unlisted colleges can share a roll number.
drop index public.students_sid_uq;
create unique index students_sid_uq on public.students (cohort_id, college_id, lower(coalesce(college_other, '')), upper(student_id));
