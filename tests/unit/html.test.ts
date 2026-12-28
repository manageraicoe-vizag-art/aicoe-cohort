import { test } from "node:test";
import assert from "node:assert/strict";
import { emailHtml, inline } from "../../supabase/functions/_shared/html.ts";
import { emails } from "../../supabase/functions/_shared/templates.ts";

const SITE = "https://example.github.io/aicoe-cohort";
const s = { site_url: SITE, contact: "head@rtih.example", github_checker: "rtih-checker" };
const c = { id: "jan-2027", name: "AI Builders Jan 2027", starts_on: "2027-01-12", team_size: 4, session_info: "Saturdays 11 am IST",
  session_link: "https://meet.google.com/abc-defg-hij", guide_link: "https://github.com/rtih/guide", status: "open" };
const col = { id: "gvp", name: "GVP College" };
const ms = [
  { id: "1", reference: "AIC-27-0142", name: "Lakshmi P", email: "l@x.org", github: "lakshmip", team_role: "Frontend" },
  { id: "2", name: "Ravi T", email: "r@x.org", github: "ravit", team_role: "Backend" },
];
const team = { name: "Team Kestrel", repo_url: "https://github.com/ravit/kestrel", key_last4: "x9Qa", key_status: "ok", repo_status: "ok" };
const tw = { week: 2, feedback: { summary: "Good week.", good: ["PRs merged"], missing: ["Tests"], next: ["Add tests"] }, deliverables: [{ name: "Chat UI", status: "on_time" }] };
const se = { title: "Week 2 session", starts_at: "2027-01-23T05:30:00Z", duration_min: 60, join_url: "https://meet.google.com/x", resources_url: "https://github.com/rtih/slides" };

const all = {
  welcome: emails.welcome(ms[0], col, c, s),
  team: emails.team(ms[0], team, ms, ms[1], c, s),
  key: emails.key(ms[1], team, "sk-proj-abc", c, s),
  repoReady: emails.repoReady(ms[0], team, c, s),
  repoInvite: emails.repoInvite(ms[0], team, c, s),
  repoProblem: emails.repoProblem(ms[1], team, "Not found", "rtih-checker", c, s),
  keyReady: emails.keyReady(ms[0], team, c, s),
  keyProblem: emails.keyProblem(ms[1], team, "No credit", c, s),
  teamReady: emails.teamReady(ms[0], team, c, s),
  setupReminder: emails.setupReminder(ms[0], team, ms[1], ["Add the key"], c, s),
  checkinReceived: emails.checkinReceived(ms[0], team, 2, "Ravi T", c, s),
  checkinReminder: emails.checkinReminder(ms[0], team, 2, c, s),
  leaderChanged: emails.leaderChanged(ms[0], team, ms[1], c, s),
  withdrawn: emails.withdrawn(ms[0], c, s),
  weeklyFeedback: emails.weeklyFeedback(ms[0], team, tw, { rule_met: true, merged_prs: 1, reviews: 1 }, c, s),
  selected: emails.selected(ms[0], team, ms, true, c, s),
  sessionReminder: emails.sessionReminder(ms[0], se, c, s),
  recording: emails.recording(ms[0], se, c, s),
  announcement: emails.announcement(ms[0], { title: "News", body: "Hello" }, c, s),
  message: emails.message(ms[0], { subject: "Bring your laptop", body: "Sunday is hands-on.\n\nBefore you come:\n  1. Install Python\n  2. Read https://example.org/setup" }, c, s),
};

test("every email's HTML keeps every link of its text, and the header, footer and logo", () => {
  for (const [name, m] of Object.entries(all)) {
    const h = emailHtml(m.subject, m.text, SITE);
    for (const url of m.text.match(/https?:\/\/[^\s)]+[^\s).,;:]/g) ?? []) {
      assert.ok(h.includes(`href="${url.replace(/&/g, "&amp;")}"`), `${name}: ${url}`);
    }
    assert.ok(!/undefined|null|\[object/.test(h), name);
    assert.ok(h.includes("AI Builders Jan 2027"), `${name}: header`);
    assert.ok(h.includes(`${SITE}/assets/rtih-logo.png`), `${name}: logo`);
    assert.ok(h.includes('href="mailto:head@rtih.example"'), `${name}: footer contact`);
    assert.ok(!h.includes(">Questions: "), `${name}: signature moved to the footer`);
  }
});

test("the welcome email: numbered steps, login details box, sign-in button", () => {
  const h = emailHtml(all.welcome.subject, all.welcome.text, SITE);
  assert.match(h, />You&#39;re registered \(/);
  assert.match(h, /font-weight:700">1<\/div>/); // step numbers
  assert.match(h, />Login email<\/td>/);
  assert.match(h, />Sign-in page<\/td>/);
  assert.match(h, /Sign in &rarr;<\/a>/);
});

test("emails that only mention the cohort page inline still get the button", () => {
  const m = all.checkinReceived;
  assert.match(emailHtml(m.subject, m.text, SITE), /Open your cohort page &rarr;/);
});

test("text from staff is escaped, never HTML", () => {
  const m = emails.announcement(ms[0], { title: "<b>Hi</b>", body: `<script>alert(1)</script> & "quotes"\n  <img src=x onerror=alert(1)>` }, c, s);
  const h = emailHtml(m.subject, m.text, SITE);
  assert.ok(!h.includes("<script>") && !h.includes("<img src=x") && !h.includes("<b>Hi"));
  assert.ok(h.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;"));
});

test("links: web addresses, github.com paths and email addresses; trailing punctuation stays outside", () => {
  assert.equal(inline("See https://x.org/a?b=1&c=2."), 'See <a href="https://x.org/a?b=1&amp;c=2" style="' + inline("https://q.q").split('style="')[1].split('"')[0] + '">https://x.org/a?b=1&amp;c=2</a>.');
  assert.match(inline("(github.com/lakshmip)"), /href="https:\/\/github\.com\/lakshmip" [^>]*>github\.com\/lakshmip<\/a>\)$/);
  assert.match(inline("write to a.b@rtih.co.in."), /href="mailto:a\.b@rtih\.co\.in" [^>]*>a\.b@rtih\.co\.in<\/a>\.$/);
  assert.equal(inline("github.com/?"), "github.com/?");
});

test("without a site address the header shows RTIH's name instead of the logo", () => {
  const h = emailHtml("Test", "Hello", null);
  assert.ok(!h.includes("<img") && h.includes(">RTIH</span>"));
  assert.match(h, /RTIH AI CoE<\/div>/); // no "Cohort: " prefix in the subject
});
