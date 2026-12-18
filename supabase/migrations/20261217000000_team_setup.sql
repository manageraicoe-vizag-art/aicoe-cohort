-- Team setup before week 1, and weekly team check-ins.
--
-- After teams are published, each team gets ready before week 1:
--   * a team leader (the "Infra and testing" member unless an admin picks someone else);
--   * the leader creates a GitHub repository and adds every teammate, and the RTIH checker account, as
--     collaborators; the server checks the collaborator list on GitHub;
--   * the leader gives us the team's OpenAI API key; the server checks it works and has credit, then keeps it
--     encrypted in Vault (as before) so it can be checked again.
-- Every week the team uploads a screenshot of its Google Meet discussion (team_checkins + a private bucket).
-- Teams are emailed after each check that finds something new, and reminded (hourly job or admin button) while
-- they are not ready for week 1 or have no screenshot for the week.
-- Participants still never write tables directly: the participant function does it for them.

-- ---------------------------------------------------------------- settings
-- The GitHub account teams add as a collaborator so the server can read their collaborator list. Its token is
-- the GITHUB_TOKEN function secret; only the username lives here (emails and the cohort page show it).
alter table public.settings add column github_checker text
  check (github_checker is null or github_checker ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$');

-- ---------------------------------------------------------------- teams
alter table public.teams
  add column leader_id uuid references public.students (id) on delete set null,
  add column repo_url text check (repo_url is null or repo_url ~ '^https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9._-]+$'),
  add column repo_status text check (repo_status in ('ok', 'missing_members', 'no_access', 'not_found', 'error')),
  add column repo_missing text[] not null default '{}',   -- teammates' GitHub usernames not (yet) collaborators
  add column repo_checked_at timestamptz,
  add column key_status text check (key_status in ('ok', 'no_credit', 'invalid', 'model_blocked', 'rate_limited', 'error')),
  add column key_checked_at timestamptz,
  add column key_submitted_by text,                        -- email of whoever gave us the key (leader or admin)
  add column setup_reminded_at timestamptz,                -- last "not ready for week 1" reminder
  add column checkin_reminded_week int not null default 0; -- last week whose missing screenshot was reminded

-- Teams published before this change: the Infra and testing member (else the first to register) leads.
update public.teams t set leader_id = (
  select s.id from public.students s where s.team_id = t.id
  order by (s.team_role = 'Infra and testing') desc, s.created_at limit 1);

-- Staff and participants read teams column by column (never key_secret_id); add the new columns.
grant select (leader_id, repo_url, repo_status, repo_missing, repo_checked_at, key_status, key_checked_at, key_submitted_by,
  setup_reminded_at, checkin_reminded_week)
  on public.teams to authenticated;

-- ---------------------------------------------------------------- saving teams: now also the leader
-- p_teams: [{"number":1,"name":"Team Godavari","members":[{"student":"<uuid>","role":"Data","leader":true}, ...]}, ...]
-- The leader is the member marked "leader", else the Infra and testing member, else the first member.
create or replace function public.app_save_teams(p_cohort text, p_college text, p_teams jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare t jsonb; m jsonb; tid uuid; n int := 0; bad int;
begin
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
    update public.teams set leader_id = coalesce(
      (select (m2 ->> 'student')::uuid from jsonb_array_elements(t -> 'members') m2 where (m2 ->> 'leader')::boolean is true limit 1),
      (select (m2 ->> 'student')::uuid from jsonb_array_elements(t -> 'members') m2 where m2 ->> 'role' = 'Infra and testing' limit 1),
      (select (m2 ->> 'student')::uuid from jsonb_array_elements(t -> 'members') m2 limit 1))
    where id = tid;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.app_save_teams(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.app_save_teams(text, text, jsonb) to service_role;

-- Deleting keys also forgets what the last check found.
create or replace function public.app_delete_team_keys(p_cohort text, p_college text) returns int
language plpgsql security definer set search_path = public, vault as $$
declare n int;
begin
  delete from vault.secrets where id in (select key_secret_id from public.teams
    where cohort_id = p_cohort and college_id = p_college and key_secret_id is not null);
  get diagnostics n = row_count;
  update public.teams set key_secret_id = null, key_last4 = null, key_status = null, key_checked_at = null, key_submitted_by = null
    where cohort_id = p_cohort and college_id = p_college;
  return n;
end $$;
revoke all on function public.app_delete_team_keys(text, text) from public, anon, authenticated;
grant execute on function public.app_delete_team_keys(text, text) to service_role;

-- ---------------------------------------------------------------- weekly check-ins
-- One screenshot of the team's Google Meet discussion per team per week. A new upload replaces the old one.
create table public.team_checkins (
  team_id uuid not null references public.teams (id) on delete cascade,
  week int not null check (week between 1 and 52),
  cohort_id text not null references public.cohorts (id) on delete cascade,
  college_id text not null references public.colleges (id),
  image_path text not null,             -- in the team-checkins bucket: <college>/<cohort>/<team>/week-<n>.<ext>
  note text check (note is null or length(note) <= 500),
  uploaded_by uuid references public.students (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (team_id, week)
);
create index team_checkins_cohort on public.team_checkins (cohort_id, college_id);
create trigger team_checkins_touch before update on public.team_checkins
  for each row execute function public.touch_updated_at();

alter table public.team_checkins enable row level security;
-- Staff: admins all, coordinators their college. Participants: their own team's.
create policy team_checkins_read on public.team_checkins for select to authenticated
  using (public.can_see_college(college_id)
    or team_id in (select team_id from public.students where email = public.current_email() and team_id is not null));
revoke all on public.team_checkins from anon;
revoke insert, update, delete, truncate on public.team_checkins from authenticated;

-- The images. Private; staff open them with a signed link, participants get signed links from the server.
insert into storage.buckets (id, name, public) values ('team-checkins', 'team-checkins', false)
  on conflict (id) do nothing;
create policy checkins_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'team-checkins' and public.can_see_college(split_part(name, '/', 1)));
