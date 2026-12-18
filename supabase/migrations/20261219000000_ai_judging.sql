-- The AI does the judging and the selection: no panel is needed.
--
-- After the last week's late window closes, the scoring job (scoring/run.ts) judges every published team's whole
-- project on the student guide's criteria, several times, and keeps the middle mark of each criterion
-- (team_judging.ai_marks). Once every eligible team is judged, it selects the top teams itself
-- (settings.scoring.auto_select, on by default) and records that on the cohort; the hourly reminders function
-- then emails each selected team once. Staff can still change any mark (team_judging.panel), override a score,
-- or change the selection in the admin; a mark or override from staff always wins over the AI's.

alter table public.team_judging
  add column ai_marks jsonb check (ai_marks is null or jsonb_typeof(ai_marks) = 'object'),   -- {usefulness: {points, why}, ...}
  add column ai_runs jsonb not null default '[]'::jsonb check (jsonb_typeof(ai_runs) = 'array'), -- each run's marks
  add column ai_summary text check (ai_summary is null or length(ai_summary) <= 2000),
  add column ai_flags jsonb not null default '[]'::jsonb check (jsonb_typeof(ai_flags) = 'array'), -- for staff: [{github, text, evidence[]}]
  add column ai_model text,
  add column ai_error text,
  add column ai_judged_at timestamptz,
  add column selected_by text check (selected_by is null or selected_by in ('ai', 'staff'));

comment on column public.team_judging.panel is 'Marks staff entered in place of the AI''s, per criterion.';

-- The selection is made once per cohort: by the scoring job, or by staff. The job never selects again after.
alter table public.cohorts
  add column selection_at timestamptz,
  add column selection_by text check (selection_by is null or selection_by in ('ai', 'staff'));

-- The hourly reminders function looks for selected teams not emailed yet.
create index team_judging_to_email on public.team_judging (cohort_id) where selected and selected_emailed_at is null;
