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
  problems.html            problem statements teams choose from, each with a base table (10 columns) to download,
                           sources and sample questions; the content is in js/problems/, checked by a unit test
  downloads/prepare.py     the guide's Week 1 script, which also reads a team's finished base table (data/table.csv)
  admin.html               staff sign-in and admin
  js/config.js             the only file to edit: Supabase address, public key, robot-check key
  js/cohorts.js, schedule.js, ics.js, teams.js   page logic with no DOM, unit-tested
supabase/
  migrations/              database tables and access rules (run in order)
  functions/register       public: a student registers for a cohort
  functions/staff          signed-in staff: every change made in the admin
  functions/participant    signed-in participants: correct their GitHub username, withdraw; team setup (repository,
                           key) and weekly check-in screenshots
  functions/reminders      hourly (cron): session reminders, team setup reminders before week 1, weekly check-in reminders,
                           weekly feedback emails
  functions/_shared        helpers; validate, cohorts, sessions, templates and text are pure and unit-tested
  tests/                   database access-rule tests (plain Postgres) and their runner
scoring/                   the weekly scoring job (GitHub Actions): reads each team's repository after every deadline
  rules.ts                 the guide's rules: deadlines, deliverables, 1 PR + 1 review, the AI prompt (pure, unit-tested)
  io.ts, run.ts            GitHub, the AI and the database; what runs each morning
tests/unit/                unit tests (node --test, no dependencies)
.github/workflows/         automatic deploys of the website and the functions; the daily scoring job
```

## How it works

| Step | Who | What happens | Email |
| --- | --- | --- | --- |
| 0 | RTIH admin | Adds a cohort (dates, weekly outline, session line, team size) and opens it | |
| 1 | Student | Scans the QR, reads the cohort page, registers with their GitHub username. Registration is free, so this gives them their place | "You're registered": reference, what happens next, login details (sign-in page and login email) |
| 2 | RTIH admin | Per college: generate teams (mixed by skill, friends apart, a GitHub-ready leader, automatic team names), adjust, save, publish | "You're in Team Godavari": teammates with GitHub usernames, roles, who leads, what to do before week 1 |
| 3 | Team leader | Before week 1, on the cohort page: creates the team's GitHub repository, invites every teammate and the RTIH checker account, and submits the link; submits the team's OpenAI API key. The server checks that every teammate is a collaborator and that the key works and has credit, and shows the result to the team and in the admin | Teammates missing from the repository: "accept the invitation". Leader: "we can't see the repository" / "the key needs attention" (no credit, refused). Team: "repository is set up", "API key works", and "ready for week 1" when both pass |
| 3b | Automatic, or RTIH admin | 5, 3 and 1 days before the start (10 am IST), or **Remind teams that aren't ready**: every team not ready yet | Each member: what the team still has to do |
| 3c | RTIH admin | Watches **Teams and keys > Team setup** (and *Ready for week 1* on the Overview); can re-check, change a leader, or paste a key RTIH set up and email it to the leader | Key email to the team leader only; "new team leader" to the team |
| 3d | Team | Every week: a Google Meet call, and a screenshot of it uploaded on the cohort page | Team: "week N call is in" (first upload of the week). Automatic two days before each week ends (10 am IST), or **Remind teams without this week's screenshot**: "upload your week N call" |
| 4 | RTIH admin | Plans the weekly live sessions, publishes them and sends a reminder before each | "Week 1 live: Data, Sun 10 Jan, 11:00 am IST" with the joining link |
| 5 | RTIH admin | After each session: adds the recording link, emails it, and pastes the meeting's participant list for attendance | "Recording of Week 1 live: Data" |
| 5b | Student or staff | Withdraws a student | "You have withdrawn" |
| 5c | Automatic | The morning after each Saturday deadline, the scoring job reads every team's repository and scores the week; it checks the deliverables again after the Wednesday late window | Each member: the team's week N feedback and whether they met the weekly rule (straight away, or when staff release it) |
| 5d | Automatic | After the last week's late window: the scoring job judges every team's whole project on the guide's criteria (several AI runs, the middle mark kept), then selects the top 25% of eligible teams | Each member of a selected team: "Team X is selected to present at RTIH", with whether they get the Distinction or the completion certificate (sent once per team, by the hourly job) |
| 5e | RTIH admin (optional) | **Scores**: reads each team's evidence, feedback and final judging. Can change a mark, a feedback, a delivery, a score or the selection, each with a reason | |
| 6 | Student | Signs in on login.html with their email (we email a one-time sign-in link; there is no password), which opens learn.html: schedule, join button (opens 15 minutes before), recordings, announcements, own attendance. Can correct their GitHub username; before their team is published, can withdraw, and a student who typed their college under "Other" can correct it (choose it from the list, or type its name again) | |

There is no course fee. Each team buys its own OpenAI API credit after teams are formed; that is the one requirement to take part, and teams spend about ₹300 per person on average. The team email tells them.

The team leader is the member given the *Infra and testing* role (the one most at ease with GitHub), unless an
admin picks someone else. A team is **ready for week 1** when both checks pass:

| Check | How | Results |
| --- | --- | --- |
| Repository | GitHub only shows a repository's collaborators to people who can access it, so teams add the RTIH checker account (Settings > GitHub checker account) as a collaborator. The server accepts that invitation itself, then compares the collaborator list with the team's registered GitHub usernames. | everyone added · teammates missing (listed) · checker not added · not found |
| OpenAI key | One embeddings call with `text-embedding-3-small` and the word "ok" (a tiny fraction of a cent). OpenAI has no balance API; a key whose account has no credit is refused with `insufficient_quota`, which is what we look for. The key is then stored encrypted in Vault; a key OpenAI refuses is not stored. | works, has credit · no credit · not accepted · model not allowed |

Teammates can press **Check again** (after accepting the invitation, or topping up credit); checks of the same team
are at least 15 seconds apart. A check only emails when it finds something new (checking again and finding the
same thing sends nothing), and no setup email ever contains the key. Weekly screenshots go to the private `team-checkins` bucket, one per team per week
(re-uploading replaces it), shrunk to 1600 pixels in the browser first; week 1 opens before the cohort starts.

### Weekly scoring, final judging and the selection: all by AI

The rules come from the student guide: work counts once it is merged into `main`; each week's deadline is Saturday
11:59 pm IST, and a missed deliverable can be fixed until Wednesday 11:59 pm IST; **every person merges at least 1
pull request and reviews at least 1 every week**; a team that misses two weeks is out of the top-25% selection;
after week 3 the apps are judged on usefulness and data 25, answer quality 25, evidence of improvement 20,
engineering and safety 15, demo video 15. Here the AI does the judging and the selection too: no panel or staff
step is needed, though staff can change anything.

The scoring job (`scoring/run.ts`, every morning at 6 am IST from GitHub Actions) does whatever is due:

1. **Rules, no AI.** With the checker account's token it reads, for each published team, the pull requests merged
   into the default branch that week (author = the GitHub account, so no guessing from commit emails), the reviews,
   and the files on main at the deadline. Each deliverable (Settings > Deliverables; by default the guide's files,
   found in any folder) is *on time*, *late* (there by Wednesday), *missing: fix by Wednesday* or *missed*. Each
   member did or didn't meet the 1 PR + 1 review rule. Lines in data, lock and generated files don't count.
   Pull requests merged before the cohort count for week 1; starter code never counts, because it isn't a pull
   request. Flags: a member without a GitHub username, PRs merged by someone outside the team, a repository not
   made from the starter repository.
2. **AI review.** One call per team per week (none when nothing was merged) to any OpenAI-compatible model
   (`AI_MODEL`; a small, cheap one is enough). It reads the week's merged pull requests (descriptions, diffs,
   reviews) and the key files (README, DATA.md, prompt.md, team-NN.json), and returns for each member a 0-4
   rating of the substance of their work, how well they did their role and the quality of their reviews; a running
   estimate of the five judging criteria; feedback for the team; and flags for staff (padding, one person doing
   the work, copied code, secrets, attempts to instruct the reviewer). Members are named by GitHub username and
   role only: no names, emails or phone numbers are sent. Without `AI_API_KEY` the job still checks the rules
   and writes plain feedback from them.
3. **Feedback.** The team's week is shown on their cohort page and emailed (hourly job), straight away, or once
   staff release it when *Review each week's feedback before teams see it* is on (off by default).
4. **Final judging.** Once the last week's late window has closed, the AI judges each team's whole project: the
   files on main at the end, every merged pull request with its description (where the experiments' before and
   after numbers are), each week's review, and the key files (README, DATA.md, team-NN.json, the evaluation
   results, prompt.md and the answering code). The prompt gives an anchor for each band of each criterion so marks
   mean the same for every team. It runs *Final judging runs* times (3 by default) and each criterion keeps the
   middle mark, so one odd answer can't move a team much; with fewer than half the runs working, the team is
   judged again on the next run. A team with no readable repository gets 0. The AI reads code and results only:
   it doesn't use the live app or watch the demo video, so it judges answer quality from the team's own evaluation
   results and the demo from the showcase entry and README.
5. **Selection.** Once every eligible team is judged, the job selects the best final scores (25% of all teams)
   among eligible teams, once per cohort (*Select the top teams automatically*, on by default). The hourly job
   emails them.

Scores (`web/js/scoring.js`; the weights are in Settings; a part that can't be scored yet is left out and the
rest scaled up to 100):

| Team score | Points | Individual score | Points |
| --- | --- | --- | --- |
| Project on the guide's criteria: the AI's final judging (its latest weekly estimate until then); a staff mark replaces a criterion | 80 | Substance of merged work (AI) | 35 |
| Weekly deliverables (on time 1, late ½, missed 0) | 10 | 1 merged PR + 1 review, each week | 30 |
| Everyone meeting the weekly rule | 5 | Did their role (AI) | 15 |
| Weekly call screenshots | 3 | Quality of reviews (AI) | 10 |
| Live-session attendance | 2 | Live-session attendance | 5 |
| | | Merged something every week | 5 |

A member of a selected team gets the **Distinction** unless they missed the weekly rule in two or more weeks.
Every member of a selected team is emailed once (`selected_emailed_at`), each told whether they get the
Distinction; the date and venue of the presentation follow separately.

Staff don't have to do anything, but can: change a criterion's mark (**Scores > Open > Staff mark**), override a
team's or a member's score, decide a member's Distinction, or choose the selection by hand (**Change the
selection**; the job then never selects for that cohort). Each needs a reason and is in the audit log. With
*Select the top teams automatically* off, the job still judges every team and an admin confirms the selection.

Teams see their own feedback, the 1 PR + 1 review record of each teammate, their team's score with its parts, and
their own score: never another team's score, never a rank, never a teammate's AI ratings. The final judging's
marks and the selection appear once the teams are selected.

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
| Cohorts, teams, keys, team setup checks, sessions, recordings, attendance, announcements, colleges, staff, settings | Yes | No |
| Team setup and weekly screenshots | Yes | Own college (Overview: ready for week 1) |
| Scores, feedback, flags and evidence | Yes | Own college, read only |
| Release or edit feedback, change a delivery, staff marks, overrides, the selection | Yes | No |
| Correct a student's details | Yes | No |
| Write an email to one student, a list of students, chosen colleges or everyone | Yes | No |

Participants (registered students, signed in on learn.html) can read only their own registrations, their own
team (name, leader, repository and key check results, never the key), their team's weekly screenshots, their own attendance, their team's released weekly feedback and scores (through the participant function), and the published sessions and announcements of their own cohorts. The
public key sees cohorts that are not drafts and `session_schedule` (published sessions without any links).

## One-time setup (about an hour)

### 1. Supabase project
1. Create a project at supabase.com (region: Mumbai).
2. **SQL editor**: paste and run each file in `supabase/migrations/`, oldest first (or `supabase db push`).
3. Still in the SQL editor, add yourself as the first admin:
   ```sql
   insert into staff (email, name, role) values ('you@rtih.co.in', 'Your Name', 'admin');
   ```
4. **Authentication > URL configuration**: set Site URL to your website address (`https://manageraicoe-vizag-art.github.io/aicoe-cohort`) and add `https://manageraicoe-vizag-art.github.io/aicoe-cohort/admin.html` and `https://manageraicoe-vizag-art.github.io/aicoe-cohort/learn.html` to the redirect URLs.
5. **Authentication > Emails > SMTP Settings**: turn on custom SMTP with one of the Google accounts from step 2 (host `smtp.gmail.com`, port `465`, the account's email as username and sender, its app password, sender name `RTIH AI CoE`). Then **Authentication > Rate Limits**: raise "Rate limit for sending emails" to about 500 an hour. Supabase's built-in sender allows only a few emails an hour for the whole site, which shows up as "email rate limit exceeded" on the sign-in pages.
   Then put the site's own sign-in emails in place of Supabase's plain ones: `bash supabase/templates/push.sh <project-ref>` (run it again after changing a file in `supabase/templates/`). It changes the two sign-in emails only: the one a student gets on their first sign-in ("Confirm sign up" in the dashboard) and the one for every sign-in after ("Magic link"). Don't run `supabase config push` from the repo: `config.toml` holds the local test addresses, and that would put them on the live site.
6. **Settings > API**: copy the Project URL and the `anon` public key into `web/js/config.js`.

### 2. Email (Google Workspace, free)
`rtih.co.in` mail is on Google Workspace, and its SPF and DKIM records already let Google send for it, so the site sends through RTIH's own Google accounts over SMTP. Each account can send about 2,000 emails a day (its own everyday email counts too). The site uses the first account and moves to the second when the first reaches its daily limit or can't sign in.
1. For each sending account (for example the head and manager accounts): sign in, turn on 2-Step Verification, then create an **app password** at myaccount.google.com/apppasswords (name it "cohort site"). If the page isn't there, a Workspace admin must allow 2-Step Verification for the account.
2. Keep the app passwords for step 4. Students see the sending account's address as the sender, with the name "RTIH AI CoE"; replies go to `MAIL_REPLY_TO`.
3. To check it after step 4: admin page, **Emails > Send me a test email**. If students registered before email worked, **Resend welcome emails that didn't go out** sends each of them the welcome once.

Resend (resend.com) also works instead: set `RESEND_API_KEY` and `MAIL_FROM` and leave `SMTP_HOST` unset. Its free plan allows only 100 emails a day.

### 3. Robot check (Cloudflare Turnstile, free)
Create a Turnstile widget for your website's domain. Put the **site key** in `web/js/config.js` and keep the **secret key** for the next step.

### 4. Server functions
Install the Supabase CLI, then from this folder:
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set SMTP_HOST=smtp.gmail.com SMTP_PORT=465 \
  SMTP_USER=head.aicoe-vizag@rtih.co.in SMTP_PASS="app password 1" \
  SMTP_USER_2=second-account@rtih.co.in SMTP_PASS_2="app password 2" \
  MAIL_REPLY_TO=head.aicoe-vizag@rtih.co.in TURNSTILE_SECRET=0x_xxx \
  SITE_URL=https://manageraicoe-vizag-art.github.io/aicoe-cohort ALLOWED_ORIGINS=https://manageraicoe-vizag-art.github.io
supabase functions deploy
```
`SITE_URL` is the full website address, with `/aicoe-cohort`: email links are built from it. `ALLOWED_ORIGINS` is the origin only, without the path, because browsers send it that way.
If you skip Turnstile while testing, also set `ALLOW_NO_CAPTCHA=1`; without either, registration is refused. Remove it before going live.

After this, pushes to `main` that change `supabase/functions` redeploy them automatically (add repo secrets `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF`).

### 4a. GitHub checker account (for the repository check)
1. Create a GitHub account for RTIH, e.g. `rtih-aicoe-checker`, used for nothing else.
2. Signed in as it: **Settings > Developer settings > Personal access tokens > Tokens (classic)**, scope `repo`
   (fine-grained tokens can't read repositories the account was only invited to). Give it an expiry after the cohort.
3. `supabase secrets set GITHUB_TOKEN=ghp_xxx`, then in the admin **Settings**, set *GitHub checker account* to its
   username. The team email and the cohort page tell leaders to invite it.

### 4b. Automatic reminders (optional)
Set a long random `CRON_SECRET` (`supabase secrets set CRON_SECRET=...`), then in the SQL editor keep the same
value in the vault (so it is not stored in the job's text) and schedule the job:
```sql
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select vault.create_secret('THE_SAME_CRON_SECRET', 'cron_secret', 'x-cron-secret for the reminders function');
select cron.schedule('session-reminders', '5 * * * *', $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
                                  'Content-Type', 'application/json'),
    body := '{}'::jsonb)
$$);
```
To check it: `select status_code, content from net._http_response order by id desc limit 5;` shows the last replies.
Every hour it emails:
- the reminder for each published live session starting within the next 24 hours that has not had one (a session
  reminded by hand in the admin is not reminded again);
- 5, 3 and 1 days before a cohort starts, from 10 am IST: every member of each team not ready for week 1, with
  what is left (at most one a day per team);
- from 10 am IST two days before each cohort week ends: every member of each team with no screenshot for that week
  (once per team per week);
- each team's weekly feedback once the scoring job (or staff) has released it (once per team per week);
- each member of a selected team, once the scoring job (or staff) has selected it (once per team).

### 4c. Weekly scoring (GitHub Actions)
In the repository's **Settings > Secrets and variables > Actions**:
- secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SCORING_GITHUB_TOKEN` (the checker account's token from 4a);
- secret `AI_API_KEY` and variables `AI_MODEL` and `AI_BASE_URL`: any OpenAI-compatible chat API. For example
  `https://api.x.ai/v1` (xAI), `https://api.deepseek.com/v1` (DeepSeek),
  `https://generativelanguage.googleapis.com/v1beta/openai` (Gemini), or leave `AI_BASE_URL` out for OpenAI.
  Optional variables `AI_PRICE_IN` and `AI_PRICE_OUT` (USD per million tokens) make each run print its cost.
  Leave the key out to score the rules only (no AI feedback, final judging or selection).

  A cohort of 100 teams sends roughly 12 million input tokens over its three weeks and final judging, so even a
  mid-priced model costs tens of dollars a cohort; pick on quality. Before a cohort, try two models on a past
  cohort's repositories with *dry run* and compare their marks.

`.github/workflows/scoring.yml` then runs every morning and only does what is due. To score a week again (after
fixing a deliverable list, say): **Actions > Score teams > Run workflow** with the cohort, the week and *force*
(*dry run* prints without saving). To judge again: the cohort, *judge* and *force* (and a team, for one team).
Locally: `node scoring/run.ts --cohort ai-builders-jan-2027 --week 1 --force --dry-run` or
`node scoring/run.ts --cohort ai-builders-jan-2027 --judge --force --dry-run` with the same variables set. In the admin **Settings > Scoring**, set the *Starter repository*.

### 5. Website on GitHub Pages
1. Push this folder to a GitHub repository.
2. Repo **Settings > Pages > Source: GitHub Actions**. Every push to `main` that changes `web/` redeploys the site.
3. The website is `https://manageraicoe-vizag-art.github.io/aicoe-cohort/`. Posters and QR codes link there: see `posters/README.md`.
4. A custom domain is optional and not in use. If you add one later (Settings > Pages, plus a CNAME record from IT pointing to `manageraicoe-vizag-art.github.io`), GitHub redirects the github.io address to it, so printed QR codes keep working; update `SITE_URL`, `ALLOWED_ORIGINS` and the Supabase URLs at the same time.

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
- **Colleges typed under "Other"**: the Overview and the college list at the top show each one. Under **Colleges > Typed under Other**, tick the names that are the same college and move those students to a college on the list, or to a new one (it is added to the list and the registration page). Do this before forming teams: a team is formed within one college. A student under "Other" can also correct their own college on their cohort page, under **Your details**: to ask one to do so, **Open** the student and **Email** them. Neither the registration page nor the cohort page accepts the student's own name as the college.
- **Correcting a student's details**: **Students > Open > Edit details** (admins) changes the name, college, student ID, mobile, email, year, branch, GitHub username, skills and friends, with the registration form's checks. Consents are the student's own and can't be changed here. Moving to another college takes the student out of a draft team; once the team is published the college stays. After a new email address, the page offers to send the welcome email to it. Nobody is emailed otherwise, and the audit log keeps the old and new values.
- **After registration closes**: untick "Registration is open". Per college: **Teams and keys > Generate teams**, review warnings, move people if needed, **Save draft**, **Publish and email teams**. Each team then buys its own OpenAI API credit.
- **Before week 1**: under **Teams and keys > Team setup and weekly calls**, see which teams have their repository (every teammate a collaborator) and a working key with credit; the Overview counts the teams ready per college. Chase the rest (an announcement works well). If RTIH sets up a team's key instead, paste it there and **Email keys to team leaders**.
- **Every week**: the same table shows which teams uploaded their Google Meet screenshot (W1, W2, …; click to open).
- **After each deadline**: **Scores** shows each team's week (W1, W2, … coloured by delivery), who met the 1 PR + 1 review rule, the AI estimate and the score. **Open** a team for the pull requests, flags, the AI's notes on each member and the feedback; **Edit feedback** or **Change delivery** (for example, a deliverable under another file name) when the job got it wrong. With feedback held for review, **Release week N feedback** shows and emails it.
- **After week 3**: nothing to do. The morning after the last late window, the job judges every team and selects the top 25%, and the hourly job emails them. **Scores** shows each team's final judging (the marks of each run, the reasons and any flags) and who was selected. To change something: a **Staff mark** or an override in **Open**, **Adjust** a member's Distinction, or **Change the selection**, each with a reason.
- **Live sessions**: **Sessions > Plan weekly live sessions** adds one session a week from the outline (drafts). Check them, **Publish all**, and **Send reminder** the day before each one. A session without its own meeting link uses the cohort's standing link.
- **Recordings**: after a session, **Edit** it and paste the recording link (unlisted YouTube or Google Drive play inside the cohort page; anything else opens in a new tab), then **Email recording**. Recordings that are not tied to a live session go in with **Add recording**.
- **Attendance**: after a session, **Attendance**: paste the participant list from Google Meet or Zoom, **Check list**, then **Save attendance**. Emails match exactly; names match when only one participant has that name. The overview shows the average.
- **Announcements**: post to everyone in the cohort; tick "Also email everyone" for anything urgent.
- **Writing to students**: **Emails > Write an email** goes to everyone in the cohort or to the colleges you tick (a college typed under "Other" can be ticked on its own). **Students > Email these students** goes to the list as it is shown: the college chosen at the top, the status, the search. **Open** on a student, then **Email**, writes to that one student. You write a subject and the message; each student gets their own email, starting with "Hi" and their first name and ending with the contact address, in the same design as the other emails. Before anything is sent you see the email as it will arrive, and **Send a test to me** sends that one to you. Students who have withdrawn are left out, unless you write to one of them alone. An email to several students is sent in the background: a box at the bottom of the page shows how many have gone out, and you can carry on working. Closing the page doesn't stop the sending; the Emails list shows the result. Emails that fail (a sending account's daily limit, for example) can be sent again to those students only. The Emails list shows each one as `message`; the text of the email is not stored.
- **After the cohort**: set it to **Completed**, then **Delete this college's keys** (and tell teams to revoke them in OpenAI).

## Tests

Node 22.18 or later (it runs the TypeScript helpers directly) and PostgreSQL 16; nothing to install.

```bash
npm test          # unit tests: validation, cohort phases, session planning, attendance matching, emails, team formation, team setup checks, scoring rules and scores, calendar export
npm run test:db   # database access rules
npm run serve     # the website on http://localhost:8080 (says "not connected" until js/config.js is filled in)
```

For a full local stack, `supabase start` runs the migrations on an empty database (no made-up data: create a
cohort and colleges in the admin, then register); sign-in emails land in Inbucket at http://127.0.0.1:54324.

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
- The Distinction on the certificates (the selection and each member's Distinction are in the admin and in the selection email).
- The AI trying the live app itself with judge questions, and watching the demo video: today answer quality is judged from the team's own evaluation results, and the demo from the showcase entry and README.
- AI-assisted team allotment: today teams are formed by the rule-based optimiser in `web/js/teams.js` (skills, branches, friends apart). An AI pass could read free-text answers (what students want to build) and explain each team.
- Automatic OpenAI project and key creation: keys are created by hand and pasted in.
