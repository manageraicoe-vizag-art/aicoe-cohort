-- Weekly scoring of each team's work on GitHub, and the shortlist for the judging panel.
--
-- A scheduled job (scoring/run.ts, run by GitHub Actions) reads each published team's repository after every
-- weekly deadline: the pull requests merged into main, the reviews, and the files on main. It saves, per team and
-- week, which deliverables were there on time, late or not at all (team_weeks), and, per member, whether they met
-- the guide's rule of 1 merged pull request and 1 review that week (member_weeks). An AI model then reads the
-- week's pull requests and adds ratings, a running estimate of the panel's criteria, flags for staff, and
-- feedback for the team.
--
-- Teams see their own week's feedback once it is released (at once, or after staff review when
-- settings.hold_feedback is on), through the participant function, never these tables directly. Staff read them
-- here (coordinators: their own college). The scores themselves are worked out from these rows by
-- web/js/scoring.js, with the panel's marks and any staff override (team_judging, member_judging).

-- ---------------------------------------------------------------- settings
alter table public.settings
  add column scoring jsonb not null default '{}'::jsonb check (jsonb_typeof(scoring) = 'object'), -- weights, deliverables (see web/js/scoring.js)
  add column starter_repo text check (starter_repo is null or starter_repo ~ '^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$'),
  add column hold_feedback boolean not null default false;                  -- staff release each week's feedback

-- ---------------------------------------------------------------- one team's week
create table public.team_weeks (
  team_id uuid not null references public.teams (id) on delete cascade,
  week int not null check (week between 1 and 52),
  cohort_id text not null references public.cohorts (id) on delete cascade,
  college_id text not null references public.colleges (id),
  pass text not null check (pass in ('deadline', 'final')),   -- final: the Wednesday late window has closed
  delivery text not null check (delivery in ('on_time', 'late', 'pending', 'missing')),
  deliverables jsonb not null default '[]'::jsonb,            -- [{name, status, path}]
  main_sha text,                                               -- main at the deadline
  prs jsonb not null default '[]'::jsonb,                     -- merged this week: [{number, title, url, author}]
  judging jsonb,                                               -- AI estimate: {usefulness: {points, why}, ...}
  feedback jsonb,                                              -- {summary, good[], missing[], next[]}
  flags jsonb not null default '[]'::jsonb,                   -- for staff: [{github, text, evidence[]}]
  model text,                                                  -- the AI model, or null when it wasn't used
  ai_error text,
  delivery_note text,                                          -- why staff changed the delivery, if they did
  scored_at timestamptz not null default now(),
  final_at timestamptz,
  released_at timestamptz,                                     -- shown to the team from then on
  emailed_at timestamptz,
  primary key (team_id, week)
);
create index team_weeks_cohort on public.team_weeks (cohort_id, week);

-- ---------------------------------------------------------------- one member's week
create table public.member_weeks (
  student_id uuid not null references public.students (id) on delete cascade,
  week int not null check (week between 1 and 52),
  team_id uuid not null references public.teams (id) on delete cascade,
  cohort_id text not null references public.cohorts (id) on delete cascade,
  college_id text not null references public.colleges (id),
  merged_prs int not null default 0,
  reviews int not null default 0,
  rule_met boolean not null default false,                     -- 1 merged PR + 1 review this week
  additions int not null default 0,                            -- lines in merged PRs, without data/lock/generated files
  deletions int not null default 0,
  prs jsonb not null default '[]'::jsonb,                     -- [{number, title, url}]
  review_list jsonb not null default '[]'::jsonb,             -- [{number, state}]
  substance smallint check (substance between 0 and 4),       -- AI ratings, 0-4; null without AI
  role_fit smallint check (role_fit between 0 and 4),
  review_quality smallint check (review_quality between 0 and 4),
  summary text,
  evidence jsonb not null default '[]'::jsonb,                -- PR numbers behind the ratings
  scored_at timestamptz not null default now(),
  primary key (student_id, week)
);
create index member_weeks_team on public.member_weeks (team_id, week);
create index member_weeks_cohort on public.member_weeks (cohort_id);

-- ---------------------------------------------------------------- the panel and staff
create table public.team_judging (
  team_id uuid primary key references public.teams (id) on delete cascade,
  cohort_id text not null references public.cohorts (id) on delete cascade,
  college_id text not null references public.colleges (id),
  panel jsonb not null default '{}'::jsonb check (jsonb_typeof(panel) = 'object'), -- {usefulness: 0-25, ...}
  panel_note text check (panel_note is null or length(panel_note) <= 2000),
  override_score numeric(5, 1) check (override_score between 0 and 100),
  override_reason text check (override_reason is null or length(override_reason) <= 1000),
  selected boolean not null default false,                    -- presents at RTIH (top 25%)
  selected_at timestamptz,
  selected_emailed_at timestamptz,                            -- "you're presenting at RTIH" sent (once)
  updated_by text not null,
  updated_at timestamptz not null default now(),
  check (override_score is null or override_reason is not null)
);
create index team_judging_cohort on public.team_judging (cohort_id);

create table public.member_judging (
  student_id uuid primary key references public.students (id) on delete cascade,
  cohort_id text not null references public.cohorts (id) on delete cascade,
  college_id text not null references public.colleges (id),
  override_score numeric(5, 1) check (override_score between 0 and 100),
  distinction text check (distinction in ('include', 'exclude')), -- null: by the rule
  reason text not null check (length(reason) between 3 and 1000),
  updated_by text not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- access
alter table public.team_weeks enable row level security;
alter table public.member_weeks enable row level security;
alter table public.team_judging enable row level security;
alter table public.member_judging enable row level security;

create policy team_weeks_staff on public.team_weeks for select to authenticated using (public.can_see_college(college_id));
create policy member_weeks_staff on public.member_weeks for select to authenticated using (public.can_see_college(college_id));
create policy team_judging_staff on public.team_judging for select to authenticated using (public.can_see_college(college_id));
create policy member_judging_staff on public.member_judging for select to authenticated using (public.can_see_college(college_id));

revoke all on public.team_weeks, public.member_weeks, public.team_judging, public.member_judging from anon;
revoke insert, update, delete, truncate on public.team_weeks, public.member_weeks, public.team_judging, public.member_judging from authenticated;
