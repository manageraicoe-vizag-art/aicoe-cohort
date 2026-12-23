-- The cohort page view counter: anyone can count a view, only staff can read the numbers.
-- Run by supabase/tests/run.sh on a fresh database (stubs, then every migration, then this file).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function public.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise warning 'ok  %', label;
end $$;
grant execute on function public.expect(text, bigint, bigint) to anon, authenticated;

insert into colleges (id, name) values ('col-a', 'College A');
insert into staff (email, role) values ('admin@rtih.test', 'admin');
insert into staff (email, role, college_id) values ('coord@a.test', 'coordinator', 'col-a');

-- a visitor, with no sign-in
set role anon;
select count_view('cohort:ai-builders-jan-2027', '00000000-0000-0000-0000-000000000001');
select count_view('cohort:ai-builders-jan-2027', '00000000-0000-0000-0000-000000000001');
select count_view('cohort:ai-builders-jan-2027', '00000000-0000-0000-0000-000000000002');
select count_view('cohort:other-cohort', '00000000-0000-0000-0000-000000000002');
do $$ begin
  perform count(*) from page_views;
  raise exception 'FAIL anon read the table';
exception when insufficient_privilege then raise warning 'ok  visitors cannot read the table';
end $$;
do $$ begin
  perform page_view_stats('cohort:ai-builders-jan-2027');
  raise exception 'FAIL anon read the numbers';
exception when insufficient_privilege then raise warning 'ok  visitors cannot read the numbers';
end $$;
do $$ begin
  perform count_view('Not A Page!', '00000000-0000-0000-0000-000000000003');
  raise exception 'FAIL a bad page name was counted';
exception when check_violation then raise warning 'ok  a bad page name is refused';
end $$;
reset role;

-- one browser reloading many times counts at most 50 views a day
do $$ begin for i in 1..60 loop perform count_view('cohort:spam', '00000000-0000-0000-0000-000000000009'); end loop; end $$;
select expect('reloads are capped per day', (select views from page_views where page = 'cohort:spam'), 50);

set role authenticated;
set request.jwt.claims = '{"email":"stranger@x.test"}';
do $$ begin
  perform page_view_stats('cohort:ai-builders-jan-2027');
  raise exception 'FAIL a non-staff user read the numbers';
exception when insufficient_privilege then raise warning 'ok  a signed-in student cannot read the numbers';
end $$;

set request.jwt.claims = '{"email":"admin@rtih.test"}';
select expect('admin: views', (page_view_stats('cohort:ai-builders-jan-2027') ->> 'views')::bigint, 3);
select expect('admin: people', (page_view_stats('cohort:ai-builders-jan-2027') ->> 'visitors')::bigint, 2);
select expect('admin: today', (page_view_stats('cohort:ai-builders-jan-2027') ->> 'today_visitors')::bigint, 2);
select expect('admin: one day listed', jsonb_array_length(page_view_stats('cohort:ai-builders-jan-2027') -> 'days'), 1);
select expect('admin: an unseen page is zero', (page_view_stats('cohort:nothing') ->> 'views')::bigint, 0);

set request.jwt.claims = '{"email":"coord@a.test"}';
select expect('coordinator: views', (page_view_stats('cohort:ai-builders-jan-2027') ->> 'views')::bigint, 3);
reset role;
