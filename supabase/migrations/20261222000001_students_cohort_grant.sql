-- Staff read students column by column (see the first migration). The cohorts migration added cohort_id
-- without a grant, so the admin page's student query failed and the whole page loaded empty.
grant select (cohort_id) on public.students to authenticated;
