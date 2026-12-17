# RTIH AI CoE cohorts: registration, sessions and admin

The website for the RTIH AI Centre of Excellence's online cohorts. RTIH runs several cohorts, one after
another or side by side (AI Builders in January, AI Agents in March, ...). Students find the open cohorts on
the home page, register for one, and later sign in to their cohort page for the live-session schedule,
recordings and announcements. RTIH and the college coordinators use the admin to see registrations, form
teams, send API keys, plan sessions, post recordings, take attendance and post announcements.

The website is hosted free on GitHub Pages; everything that needs a server (database, sign-in, files,
emails) runs on Supabase.

```
web/                       the website (GitHub Pages)
  index.html               home: every open, running and completed cohort
  cohort.html?c=<id>       one cohort's page (the poster QR opens this)
  register.html?c=<id>     registration (3 steps)
  login.html?c=<id>        participants sign in: an emailed one-time link, no password
  learn.html?c=<id>        participants: schedule, live-session links, recordings, announcements
  admin.html               staff sign-in and admin
  js/config.js             the only file to edit: Supabase address, public key, robot-check key
  js/cohorts.js, schedule.js, ics.js, teams.js   page logic with no DOM, unit-tested
  js/demo.js               sample cohorts shown until config.js is filled in
supabase/
  migrations/              database tables and access rules (run in order)
  functions/register       public: a student registers for a cohort
  functions/staff          signed-in staff: every change made in the admin
  functions/participant    signed-in participants: correct their GitHub username, withdraw
  functions/reminders      hourly (cron): reminder emails for live sessions starting within 24 hours
  functions/_shared        helpers; validate, cohorts, sessions, templates and text are pure and unit-tested
  tests/                   database access-rule tests (plain Postgres) and their runner
tests/unit/                unit tests (node --test, no dependencies)
.github/workflows/         automatic deploys of the website and the functions
```

## How it works

| Step | Who | What happens | Email |
| --- | --- | --- | --- |
| 0 | RTIH admin | Adds a cohort (dates, weekly outline, session line, team size) and opens it | |
| 1 | Student | Scans the QR, reads the cohort page, registers with their GitHub username. Registration is free, so this gives them their place | "You're registered": reference, what happens next, login details (sign-in page and login email) |
| 2 | RTIH admin | Per college: generate teams (mixed by skill, friends apart, GitHub-ready key holder, automatic team names), adjust, save, publish | "You're in Team Godavari": teammates, roles, how to start |
| 3 | RTIH admin | Pastes each team's OpenAI key (stored encrypted), sends keys | Key email to the team's Infra and testing person only |
| 4 | RTIH admin | Plans the weekly live sessions, publishes them and sends a reminder before each | "Week 1 live: Data, Sun 10 Jan, 11:00 am IST" with the joining link |
| 5 | RTIH admin | After each session: adds the recording link, emails it, and pastes the meeting's participant list for attendance | "Recording of Week 1 live: Data" |
| 6 | Student | Signs in on login.html with their email (we email a one-time sign-in link; there is no password), which opens learn.html: schedule, join button (opens 15 minutes before), recordings, announcements, own attendance. Can correct their GitHub username, or withdraw before teams are published | |

There is no course fee. Each team buys its own OpenAI API credit after teams are formed; that is the one requirement to take part, and teams spend about ₹300 per person on average. The team email tells them.

Student statuses: **Registered** → in a team. Staff can also **withdraw** a student. A student registers
once per cohort; the same email can register again for a later cohort.

Cohort statuses: **draft** (only staff see it) → **open** (listed, registration open until the deadline) →
**running** → **completed** → **archived** (hidden from the home page). The pages work out the phase a
cohort is in from its status and dates (`_shared/cohorts.ts` on the server, `web/js/cohorts.js` on the
pages; a unit test checks the two agree).

Who can do what:

| | RTIH admin | College coordinator |
| --- | --- | --- |
| See students | All colleges | Own college only |
| Withdraw students, resend welcome emails | Yes | Own college only |
| See sessions, attendance and announcements | Yes | Yes (attendance: own college) |
| Cohorts, teams, keys, sessions, recordings, attendance, announcements, colleges, staff, settings | Yes | No |

Participants (registered students, signed in on learn.html) can read only their own registrations, their own
team's name, their own attendance, and the published sessions and announcements of their own cohorts. The
public key sees cohorts that are not drafts and `session_schedule` (published sessions without any links).

## One-time setup (about an hour)

### 1. Supabase project
1. Create a project at supabase.com (region: Mumbai).
2. **SQL editor**: paste and run each file in `supabase/migrations/`, oldest first (or `supabase db push`).
3. Still in the SQL editor, add yourself as the first admin:
   ```sql
   insert into staff (email, name, role) values ('you@rtih.co.in', 'Your Name', 'admin');
   ```
4. **Authentication > URL configuration**: set Site URL to your website address (e.g. `https://cohort.aicoe-vizag.rtih.co.in`) and add `https://cohort.aicoe-vizag.rtih.co.in/admin.html` and `https://cohort.aicoe-vizag.rtih.co.in/learn.html` to the redirect URLs.
5. **Authentication > Emails**: set up custom SMTP (the same email service as below). Supabase's built-in sender is limited to a few emails an hour, which is not enough for sign-in links.
6. **Settings > API**: copy the Project URL and the `anon` public key into `web/js/config.js`.

### 2. Email service (Resend)
1. Create an account at resend.com, add the domain `rtih.co.in` (or a subdomain such as `mail.rtih.co.in`) and ask your IT team to add the DNS records it shows. Mail sent without them lands in spam.
2. Create an API key.
3. Free plan limits are about 100 emails a day; take the smallest paid plan for registration week and team-announcement day.

### 3. Robot check (Cloudflare Turnstile, free)
Create a Turnstile widget for your website's domain. Put the **site key** in `web/js/config.js` and keep the **secret key** for the next step.

### 4. Server functions
Install the Supabase CLI, then from this folder:
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set RESEND_API_KEY=re_xxx MAIL_FROM="RTIH AI CoE <no-reply@rtih.co.in>" \
  MAIL_REPLY_TO=head.aicoe-vizag@rtih.co.in TURNSTILE_SECRET=0x_xxx \
  SITE_URL=https://cohort.aicoe-vizag.rtih.co.in ALLOWED_ORIGINS=https://cohort.aicoe-vizag.rtih.co.in
supabase functions deploy
```
If you skip Turnstile while testing, also set `ALLOW_NO_CAPTCHA=1`; without either, registration is refused. Remove it before going live.

After this, pushes to `main` that change `supabase/functions` redeploy them automatically (add repo secrets `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF`).

### 4b. Automatic reminders (optional)
Set a long random `CRON_SECRET` (`supabase secrets set CRON_SECRET=...`), enable the `pg_cron` and `pg_net`
extensions (**Database > Extensions**), then in the SQL editor:
```sql
select cron.schedule('session-reminders', '5 * * * *', $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('x-cron-secret', 'THE_SAME_CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb)
$$);
```
Every hour it emails the reminder for each published live session starting within the next 24 hours that has
not had one. A session reminded by hand in the admin is not reminded again.

### 5. Website on GitHub Pages
1. Push this folder to a GitHub repository.
2. Repo **Settings > Pages > Source: GitHub Actions**. Every push to `main` that changes `web/` redeploys the site.
3. Optional custom domain: in Settings > Pages add `cohort.aicoe-vizag.rtih.co.in`, and ask IT for a CNAME record pointing to `manageraicoe-vizag-art.github.io`.
4. Make the registration QR from the landing page address with the toolkit: `python3 make_qr.py https://cohort.aicoe-vizag.rtih.co.in --out registration_qr`.

### 6. In the admin
Sign in at `/admin.html` with your email, then:
1. **Cohorts**: add the cohort (id such as `ai-builders-jan-2027`, name, dates, weekly outline). Leave it as a draft until the page looks right (**View page**), then set it to **Open for registration**.
1. **Colleges**: add each college (short id, name, optional seat limit).
2. **Staff**: add each college's coordinator (their email and college). They sign in the same way.
3. **Settings**: contact email and website address (shared by every cohort).
4. Register yourself as a test student for each college, check it appears in the admin, then withdraw the test student.

## Running a cohort

Choose the cohort at the top of the admin; every tab then shows that cohort.
- **During registration**: the Overview shows, per college, how many have registered, how many teams that makes, and anyone without a GitHub username.
- **After registration closes**: untick "Registration is open". Per college: **Teams and keys > Generate teams**, review warnings, move people if needed, **Save draft**, **Publish and email teams**. Each team then buys its own OpenAI API credit. If RTIH sets up a team's key, paste it under **Teams and keys** and **Email keys to key holders**.
- **Live sessions**: **Sessions > Plan weekly live sessions** adds one session a week from the outline (drafts). Check them, **Publish all**, and **Send reminder** the day before each one. A session without its own meeting link uses the cohort's standing link.
- **Recordings**: after a session, **Edit** it and paste the recording link (unlisted YouTube or Google Drive play inside the cohort page; anything else opens in a new tab), then **Email recording**. Recordings that are not tied to a live session go in with **Add recording**.
- **Attendance**: after a session, **Attendance**: paste the participant list from Google Meet or Zoom, **Check list**, then **Save attendance**. Emails match exactly; names match when only one participant has that name. The overview shows the average.
- **Announcements**: post to everyone in the cohort; tick "Also email everyone" for anything urgent.
- **After the cohort**: set it to **Completed**, then **Delete this college's keys** (and revoke them in OpenAI).

## Tests

Node 22.18 or later (it runs the TypeScript helpers directly) and PostgreSQL 16; nothing to install.

```bash
npm test          # unit tests: validation, cohort phases, session planning, attendance matching, emails, team formation, calendar export
npm run test:db   # database access rules
npm run serve     # the website on http://localhost:8080 (sample cohorts until js/config.js is filled in)
```

For a full local stack, `supabase start` runs the migrations and loads `supabase/seed.sql` (made-up cohorts,
colleges, 24 students and a few sessions); sign-in emails land in Inbucket at http://127.0.0.1:54324.

GitHub Actions runs both on every push (`.github/workflows/tests.yml`).

`npm run test:db` runs every migration on plain Postgres with stand-ins for Supabase's own schemas
(`supabase/tests/supabase_stubs.sql`), then each `*_test.sql` file in a fresh database. It uses `$DATABASE_URL`, a
running local server, or starts a throwaway one with `initdb`. The tests check that the public key can't read
students, sessions or links; a coordinator only sees their own college; a participant only sees their own cohorts
and registrations; withdrawn students lose access; and keys and attendance can only be written by the server.

## Before going live
- The site loads two libraries from CDNs (supabase-js from jsdelivr, a QR library from cdnjs) at pinned versions. For extra safety, download both into the repo and point the pages at the local copies.
- Seat limits are checked just before saving, so two students registering in the same second could take one seat more than the limit.

## Not built yet

These are the larger pieces still to come:
- Certificate generation and the `/verify` page that certificate QR codes open (the toolkit's `certificates.py` can be pointed at the exported list in the meantime).
- GitHub monitoring: weekly progress per team from their repository (commits, pull requests, who contributed), and a score per team and per student that combines it with attendance. Today `contribution_report.py` from the toolkit works on the exported team list.
- The top-25% shortlist and a leaderboard built from those scores.
- AI-assisted team allotment: today teams are formed by the rule-based optimiser in `web/js/teams.js` (skills, branches, friends apart). An AI pass could read free-text answers (what students want to build) and explain each team.
- Automatic OpenAI project and key creation: keys are created by hand and pasted in.
