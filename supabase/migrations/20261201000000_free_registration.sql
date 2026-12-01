-- Registration is free. There is no course fee and no payment step: registering is what gives a student
-- their place, and teams buy their own AI credit after they are formed. A GitHub username is now required.

-- Anyone still waiting on the old payment step already has a place under the new model.
update public.students set status = 'confirmed', rejected_reason = null
  where status in ('registered', 'payment_submitted', 'rejected');

-- New registrations must give a GitHub username. NOT VALID: earlier rows without one are left as they are.
alter table public.students add constraint students_github_required check (github is not null) not valid;

update public.settings set fee_inr = 0 where id = 1;

-- January cohort: registration closes at the end of 3 Jan 2027 (IST), the cohort starts on Sunday 10 Jan.
-- The landing page countdown (web/index.html) uses the same dates.
update public.settings set deadline = '2027-01-03' where id = 1;
