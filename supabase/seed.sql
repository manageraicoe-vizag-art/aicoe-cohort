-- Sample data for local development (`supabase start` loads it after the migrations; `supabase db reset`
-- reloads it). Made-up people with .test addresses only. Never run this on the hosted project.

insert into public.cohorts (id, name, headline, summary, status, registration_deadline, starts_on, ends_on, outline, session_info, session_link, sort)
values
  ('agents-mar-2027', 'AI Agents Cohort · March 2027', 'Agents that do real work.',
   'Give an assistant tools, memory and a job to do, then measure whether it does it well.',
   'open', '2027-02-28', '2027-03-07', '2027-04-04',
   '[{"week":1,"label":"Tools","title":"Let the model call your own functions"},
     {"week":2,"label":"Memory","title":"Keep context across a long conversation"},
     {"week":3,"label":"Evals","title":"Measure the agent on a test set you wrote"},
     {"week":4,"label":"Ship","title":"Deploy it and present it at RTIH"}]'::jsonb,
   'Sundays, 11:00 am to 12:00 pm IST (optional, recorded)', 'https://meet.example.test/agents', 1),
  ('ai-foundations-nov-2026', 'AI Foundations · November 2026', 'Python to your first model.',
   'A gentle start: Python, data and your first machine learning model, in four weekends.',
   'completed', '2026-10-25', '2026-11-01', '2026-11-29', '[]'::jsonb,
   'Sundays, 11:00 am to 12:00 pm IST', null, 2)
on conflict (id) do nothing;

insert into public.colleges (id, name, seat_limit) values
  ('demo-a', 'Demo Engineering College', 120),
  ('demo-b', 'Sample Institute of Technology', null)
on conflict (id) do nothing;

-- Replace with your own email to sign in to the admin locally (the sign-in link appears in Inbucket,
-- http://127.0.0.1:54324).
insert into public.staff (email, name, role) values ('admin@rtih.test', 'Local Admin', 'admin') on conflict do nothing;
insert into public.staff (email, name, role, college_id) values ('coord@demo-a.test', 'Demo Coordinator', 'coordinator', 'demo-a') on conflict do nothing;

-- 24 students in the January cohort (made by the first migration from the settings row), 16 + 8 per college.
insert into public.students (cohort_id, college_id, name, student_id, email, phone, year, branch, github,
  coding, data, ui, writing, presenting, github_comfort, consent_data, consent_share_phone, status)
select 'ai-builders-jan-2027', case when i <= 16 then 'demo-a' else 'demo-b' end,
  (array['Aarav', 'Diya', 'Kiran', 'Meera', 'Rahul', 'Sai', 'Priya', 'Vikram'])[1 + i % 8] || ' Test' || i,
  'DEMO' || lpad(i::text, 3, '0'), 'student' || i || '@example.test', '9' || lpad((100000000 + i)::text, 9, '0'),
  (array['1st year', '2nd year', '3rd year', '4th year'])[1 + i % 4], (array['CSE', 'ECE', 'IT', 'EEE', 'Mechanical'])[1 + i % 5],
  'demo-user-' || i, 1 + i % 3, 1 + (i / 2) % 3, 1 + (i / 3) % 3, 1 + (i / 5) % 3, 1 + (i / 7) % 3, 1 + (i + 1) % 3,
  true, i % 3 <> 0, 'confirmed'
from generate_series(1, 24) i
on conflict do nothing;

-- Sessions for the January cohort: two held (one with a recording), one upcoming, and a setup recording.
insert into public.sessions (cohort_id, week, title, kind, starts_at, duration_min, recording_url, summary, published) values
  ('ai-builders-jan-2027', null, 'Before you start: Python, VS Code and Git', 'recorded', null, 25, 'https://example.test/recordings/setup', 'Install the tools and make your first commit.', true),
  ('ai-builders-jan-2027', 1, 'Week 1 live: Data', 'live', '2027-01-10T05:30:00Z', 60, 'https://example.test/recordings/week1', 'Collect your data and make it searchable.', true),
  ('ai-builders-jan-2027', 2, 'Week 2 live: RAG', 'live', '2027-01-17T05:30:00Z', 60, null, 'Answer questions from your data, with sources.', true),
  ('ai-builders-jan-2027', 3, 'Week 3 live: Ship', 'live', '2027-01-24T05:30:00Z', 60, null, 'Make it fast and cheap, then publish it.', false);

insert into public.announcements (cohort_id, title, body, pinned, created_by) values
  ('ai-builders-jan-2027', 'Welcome', 'The Week 1 guide is up. See you on Sunday at 11.', true, 'admin@rtih.test');
