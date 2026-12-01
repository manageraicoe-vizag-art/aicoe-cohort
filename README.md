# AI Builders Cohort: registration and admin

The website students reach from the poster QR code, and the admin pages RTIH and the colleges use to
see registrations, form teams and send API keys. The website is hosted free on GitHub Pages; everything
that needs a server (database, sign-in, files, emails) runs on Supabase.

```
web/                     the website (GitHub Pages)
  index.html             landing page the QR opens
  register.html          registration (3 steps)
  admin.html             staff sign-in and admin
  js/config.js           the only file to edit: Supabase address, public key, robot-check key
supabase/
  migrations/            database tables and access rules (run once)
  functions/             server functions: register, staff
  tests/                 database access-rule tests (plain Postgres)
.github/workflows/       automatic deploys of the website and the functions
```

## How it works

| Step | Who | What happens | Email |
| --- | --- | --- | --- |
| 1 | Student | Scans the QR, reads the landing page, registers with their GitHub username. Registration is free, so this gives them their place | "You're registered": reference, what happens next |
| 2 | RTIH admin | Per college: generate teams (mixed by skill, friends apart, GitHub-ready key holder, automatic team names), adjust, save, publish | "You're in Team Godavari": teammates, roles, how to start |
| 3 | RTIH admin | Pastes each team's OpenAI key (stored encrypted), sends keys | Key email to the team's Infra and testing person only |

There is no course fee. Each team buys its own OpenAI API credit after teams are formed; that is the one requirement to take part, and teams spend about ₹300 per person on average. The team email tells them.

Student statuses: **Registered** → in a team. Staff can also **withdraw** a student.

Who can do what:

| | RTIH admin | College coordinator |
| --- | --- | --- |
| See students | All colleges | Own college only |
| Withdraw students, resend welcome emails | Yes | Own college only |
| Teams, keys, colleges, staff, settings | Yes | No |

## One-time setup (about an hour)

### 1. Supabase project
1. Create a project at supabase.com (region: Mumbai).
2. **SQL editor**: paste and run `supabase/migrations/20261112000000_cohort.sql`.
3. Still in the SQL editor, add yourself as the first admin:
   ```sql
   insert into staff (email, name, role) values ('you@rtih.co.in', 'Your Name', 'admin');
   ```
4. **Authentication > URL configuration**: set Site URL to your website address (e.g. `https://cohort.aicoe-vizag.rtih.co.in`) and add `https://cohort.aicoe-vizag.rtih.co.in/admin.html` to the redirect URLs.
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

### 5. Website on GitHub Pages
1. Push this folder to a GitHub repository.
2. Repo **Settings > Pages > Source: GitHub Actions**. Every push to `main` that changes `web/` redeploys the site.
3. Optional custom domain: in Settings > Pages add `cohort.aicoe-vizag.rtih.co.in`, and ask IT for a CNAME record pointing to `manageraicoe-vizag-art.github.io`.
4. Make the registration QR from the landing page address with the toolkit: `python3 make_qr.py https://cohort.aicoe-vizag.rtih.co.in --out registration_qr`.

### 6. In the admin
Sign in at `/admin.html` with your email, then:
1. **Colleges**: add each college (short id, name, optional seat limit).
2. **Staff**: add each college's coordinator (their email and college). They sign in the same way.
3. **Settings**: deadline, website address, session line and links. Tick "Registration is open".
4. Register yourself as a test student for each college, check it appears in the admin, then withdraw the test student.

## Running the cohort
- **During registration**: the Overview shows, per college, how many have registered, how many teams that makes, and anyone without a GitHub username.
- **After registration closes**: untick "Registration is open". Per college: **Teams and keys > Generate teams**, review warnings, move people if needed, **Save draft**, **Publish and email teams**. Each team then buys its own OpenAI API credit. If RTIH sets up a team's key, paste it under **Teams and keys** and **Email keys to key holders**.
- **After the cohort**: **Delete this college's keys** (and revoke them in OpenAI).

## Testing the database rules
`supabase/tests/` runs the migration on plain Postgres with stand-ins for Supabase's own schemas and checks that the public key can't read students, a coordinator only sees their own college, and keys can only be read by the server.

## Before going live
- The site loads two libraries from CDNs (supabase-js from jsdelivr, a QR library from cdnjs) at pinned versions. For extra safety, download both into the repo and point the pages at the local copies.
- Seat limits are checked just before saving, so two students registering in the same second could take one seat more than the limit.

## Not built yet
- Certificate generation and the `/verify` page that certificate QR codes open (the toolkit's `certificates.py` can be pointed at the exported list in the meantime).
- Weekly progress from GitHub and the top-25% shortlist (the toolkit's `contribution_report.py` works on the exported team list).
- Automatic OpenAI project and key creation: keys are created by hand and pasted in.
