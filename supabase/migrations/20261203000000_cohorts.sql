-- Many cohorts, live sessions, recordings, attendance and announcements.
--
-- Until now the site ran one cohort, and its dates and links lived in `settings`. RTIH now runs several
-- cohorts (one after another, or side by side), so:
--   * `cohorts` holds each cohort's dates, status, weekly outline and session details;
--   * every student and team belongs to one cohort, and a student may register again for a later cohort;
--   * `settings` keeps only what is the same for every cohort (contact email, website address, retention).
--
-- Participants (registered students) can now sign in with an email link on learn.html. They read the
-- published sessions, recordings and announcements of the cohorts they are registered for, their own
-- registration and their own attendance. They still never write tables directly.

-- ---------------------------------------------------------------- cohorts
create table public.cohorts (
  id text primary key check (id ~ '^[a-z0-9-]{3,40}$'),
  name text not null check (length(name) between 3 and 120),
  headline text,                        -- the big line on the cohort page; the name is used when empty
  summary text,                         -- one or two sentences under the headline
  status text not null default 'draft' check (status in ('draft', 'open', 'running', 'completed', 'archived')),
  registration_deadline date,           -- last day to register (IST); null = until registration is closed by hand
  starts_on date,
  ends_on date,
  outline jsonb not null default '[]'::jsonb,   -- [{"week":1,"label":"Data","title":"Build a search-ready database"}]
  session_info text not null default 'Sundays, 11:00 am to 12:00 pm IST (optional, recorded)',
  session_link text,                    -- the standing meeting link; a session can override it
  guide_link text,
  seat_limit int check (seat_limit is null or seat_limit > 0),
  team_size int not null default 4 check (team_size between 2 and 6),
  sort int not null default 0,          -- lower first on the landing page
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on),
  check (jsonb_typeof(outline) = 'array')
);
create trigger cohorts_touch before update on public.cohorts
  for each row execute function public.touch_updated_at();

-- The cohort that was running before this change, built from the old settings row.
insert into public.cohorts (id, name, headline, summary, status, registration_deadline, starts_on, ends_on, outline,
  session_info, session_link, guide_link)
select 'ai-builders-jan-2027', s.programme, '3 weeks. One live AI app.',
  'Collect your own data, build an AI assistant that answers from it, and ship it to the RTIH showcase for anyone to try.',
  case when s.registration_open then 'open' else 'running' end, s.deadline, date '2027-01-10', date '2027-01-31',
  '[{"week":1,"label":"Data","title":"Build a search-ready database from your data"},
    {"week":2,"label":"RAG","title":"Build an assistant that answers with sources"},
    {"week":3,"label":"Ship","title":"Optimise it and publish it on the RTIH showcase"}]'::jsonb,
  s.session_info, s.session_link, s.guide_link
from public.settings s where s.id = 1;

-- ---------------------------------------------------------------- students and teams belong to a cohort
alter table public.students add column cohort_id text references public.cohorts (id);
update public.students set cohort_id = 'ai-builders-jan-2027';
alter table public.students alter column cohort_id set not null;

-- One registration per email and per college student ID in each cohort (a student may join a later cohort).
drop index public.students_email_uq;
drop index public.students_sid_uq;
create unique index students_email_uq on public.students (cohort_id, email);
create unique index students_sid_uq on public.students (cohort_id, college_id, upper(student_id));
create index students_cohort_college on public.students (cohort_id, college_id, status);
create index students_email on public.students (email);

alter table public.teams add column cohort_id text references public.cohorts (id);
update public.teams set cohort_id = 'ai-builders-jan-2027';
alter table public.teams alter column cohort_id set not null;
alter table public.teams drop constraint teams_name_key;
alter table public.teams drop constraint teams_college_id_number_key;
alter table public.teams add constraint teams_cohort_name_key unique (cohort_id, name);
alter table public.teams add constraint teams_cohort_college_number_key unique (cohort_id, college_id, number);

alter table public.email_log add column cohort_id text;
update public.email_log l set cohort_id = s.cohort_id from public.students s where s.id = l.student_id;

-- ---------------------------------------------------------------- sessions (live and recorded)
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  cohort_id text not null references public.cohorts (id) on delete cascade,
  week int check (week is null or week between 1 and 52),
  title text not null check (length(title) between 3 and 140),
  kind text not null default 'live' check (kind in ('live', 'recorded')),
  starts_at timestamptz,                -- null for a recorded-only session
  duration_min int not null default 60 check (duration_min between 10 and 480),
  join_url text,                        -- null = the cohort's standing session link
  recording_url text,
  resources_url text,
  summary text,
  published boolean not null default false,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'recorded' or starts_at is not null)
);
create index sessions_cohort_start on public.sessions (cohort_id, starts_at);
create trigger sessions_touch before update on public.sessions
  for each row execute function public.touch_updated_at();

create table public.attendance (
  session_id uuid not null references public.sessions (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  source text not null default 'staff' check (source in ('staff', 'import')),
  marked_by text not null,
  created_at timestamptz not null default now(),
  primary key (session_id, student_id)
);
create index attendance_student on public.attendance (student_id);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  cohort_id text not null references public.cohorts (id) on delete cascade,
  title text not null check (length(title) between 3 and 140),
  body text not null check (length(body) between 1 and 4000),
  pinned boolean not null default false,
  emailed_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index announcements_cohort on public.announcements (cohort_id, created_at desc);

-- ---------------------------------------------------------------- who is asking (participants)
-- True when the signed-in email is registered (and not withdrawn) for the cohort.
create function public.is_participant(c text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students
    where cohort_id = c and email = public.current_email() and status <> 'withdrawn')
$$;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where email = public.current_email())
$$;

-- ---------------------------------------------------------------- row level security
alter table public.cohorts enable row level security;
alter table public.sessions enable row level security;
alter table public.attendance enable row level security;
alter table public.announcements enable row level security;

-- Public: every cohort that is not a draft (the landing page lists them). Staff also see drafts.
create policy cohorts_read on public.cohorts for select to anon, authenticated
  using (status <> 'draft' or public.is_staff());

-- Sessions: staff see all; participants see the published sessions of their own cohorts.
create policy sessions_read on public.sessions for select to authenticated
  using (public.is_staff() or (published and public.is_participant(cohort_id)));

create policy announcements_read on public.announcements for select to authenticated
  using (public.is_staff() or public.is_participant(cohort_id));

-- Attendance: admins all, coordinators their college, a participant their own.
create policy attendance_read on public.attendance for select to authenticated
  using (exists (select 1 from public.students s where s.id = attendance.student_id
    and (public.can_see_college(s.college_id) or s.email = public.current_email())));

-- A participant may read their own registrations (the column grant still hides pay_token).
create policy students_read_self on public.students for select to authenticated
  using (email = public.current_email());

-- ... and the name of their own team (not the other teams, and not the key columns).
create policy teams_read_own on public.teams for select to authenticated
  using (id in (select team_id from public.students where email = public.current_email() and team_id is not null));
revoke select on public.teams from authenticated;
grant select (id, cohort_id, college_id, number, name, status, key_last4, key_sent_at, published_at, created_at)
  on public.teams to authenticated;

revoke all on public.sessions, public.attendance, public.announcements from anon;
revoke insert, update, delete, truncate on public.cohorts, public.sessions, public.attendance, public.announcements
  from anon, authenticated;

-- The public schedule: what anyone may see about a published session. No meeting or recording links:
-- those are for participants only. Runs as its owner, so it can read the table under the filter below.
create view public.session_schedule as
  select se.id, se.cohort_id, se.week, se.title, se.kind, se.starts_at, se.duration_min, se.summary,
    (se.recording_url is not null) as has_recording
  from public.sessions se join public.cohorts c on c.id = se.cohort_id
  where se.published and c.status <> 'draft';
grant select on public.session_schedule to anon, authenticated;

-- ---------------------------------------------------------------- saving teams (atomic), now per cohort
drop function public.app_save_teams(text, jsonb);

-- p_teams: [{"number":1,"name":"Team Godavari","members":[{"student":"<uuid>","role":"Data"}, ...]}, ...]
create function public.app_save_teams(p_cohort text, p_college text, p_teams jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare t jsonb; m jsonb; tid uuid; n int := 0; bad int;
begin
  -- members must be confirmed students of this cohort and college, not already in a published team, listed once
  select count(*) into bad from (
    select (m2 ->> 'student')::uuid as sid
    from jsonb_array_elements(p_teams) t2, jsonb_array_elements(t2 -> 'members') m2
  ) x left join public.students s on s.id = x.sid
    left join public.teams pt on pt.id = s.team_id and pt.status = 'published'
  where s.id is null or s.cohort_id <> p_cohort or s.college_id <> p_college or s.status <> 'confirmed' or pt.id is not null;
  if bad > 0 then raise exception 'some members are not confirmed students of this cohort and college, or are already in a published team'; end if;
  if (select count(*) from jsonb_array_elements(p_teams) t2, jsonb_array_elements(t2 -> 'members') m2)
     <> (select count(distinct m2 ->> 'student') from jsonb_array_elements(p_teams) t2, jsonb_array_elements(t2 -> 'members') m2) then
    raise exception 'a student is listed in more than one team';
  end if;

  -- replace this cohort and college's draft teams
  update public.students set team_id = null, team_role = null
    where team_id in (select id from public.teams where cohort_id = p_cohort and college_id = p_college and status = 'draft');
  delete from public.teams where cohort_id = p_cohort and college_id = p_college and status = 'draft';

  for t in select * from jsonb_array_elements(p_teams) loop
    insert into public.teams (cohort_id, college_id, number, name)
      values (p_cohort, p_college, (t ->> 'number')::int, t ->> 'name')
      returning id into tid;
    for m in select * from jsonb_array_elements(t -> 'members') loop
      update public.students set team_id = tid, team_role = m ->> 'role' where id = (m ->> 'student')::uuid;
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Keys are deleted per cohort and college now: a college may take part in two cohorts at once.
drop function public.app_delete_team_keys(text);
create function public.app_delete_team_keys(p_cohort text, p_college text) returns int
language plpgsql security definer set search_path = public, vault as $$
declare n int;
begin
  delete from vault.secrets where id in (select key_secret_id from public.teams
    where cohort_id = p_cohort and college_id = p_college and key_secret_id is not null);
  get diagnostics n = row_count;
  update public.teams set key_secret_id = null, key_last4 = null where cohort_id = p_cohort and college_id = p_college;
  return n;
end $$;

-- Attendance from a pasted meeting list: the server function matches the lines to students, this saves them.
create function public.app_mark_attendance(p_session uuid, p_students uuid[], p_by text, p_source text) returns int
language plpgsql security definer set search_path = public as $$
declare c text; n int;
begin
  select cohort_id into c from public.sessions where id = p_session;
  if c is null then raise exception 'session not found'; end if;
  insert into public.attendance (session_id, student_id, source, marked_by)
    select p_session, s.id, p_source, p_by from public.students s
    where s.id = any (p_students) and s.cohort_id = c and s.status <> 'withdrawn'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.app_save_teams(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.app_delete_team_keys(text, text) from public, anon, authenticated;
revoke all on function public.app_mark_attendance(uuid, uuid[], text, text) from public, anon, authenticated;
grant execute on function public.app_save_teams(text, text, jsonb) to service_role;
grant execute on function public.app_delete_team_keys(text, text) to service_role;
grant execute on function public.app_mark_attendance(uuid, uuid[], text, text) to service_role;

-- ---------------------------------------------------------------- settings: only what every cohort shares
-- The per-cohort columns stay for now (old deploys still read them) but the admin no longer edits them.
comment on column public.settings.programme is 'Deprecated: use cohorts.name';
comment on column public.settings.registration_open is 'Deprecated: use cohorts.status';
comment on column public.settings.deadline is 'Deprecated: use cohorts.registration_deadline';
comment on column public.settings.session_info is 'Deprecated: use cohorts.session_info';
comment on column public.settings.session_link is 'Deprecated: use cohorts.session_link';
comment on column public.settings.guide_link is 'Deprecated: use cohorts.guide_link';
