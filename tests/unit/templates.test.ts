import { test } from "node:test";
import assert from "node:assert/strict";
import { emails } from "../../supabase/functions/_shared/templates.ts";

const s = { contact: "head@rtih.test", site_url: "https://cohort.example" };
const c = { id: "ai-builders-jan-2027", name: "AI Builders", starts_on: "2027-01-10", team_size: 4,
  session_info: "Sundays, 11 am IST", session_link: "https://meet.example/abc", guide_link: null };
const st = { name: "Kiran Kumar", reference: "AB-00042", github: "kiran-k", email: "kiran@x.test", team_role: "Data", phone: "9876543210" };

test("welcome names the cohort, the start date and the login details", () => {
  const m = emails.welcome(st, { name: "GVP" }, c, s);
  assert.equal(m.subject, "AI Builders: you're registered (AB-00042)");
  assert.match(m.text, /^Hi Kiran,/);
  assert.match(m.text, /starts on 10 Jan 2027/);
  assert.match(m.text, /teams of 4 from GVP/);
  assert.match(m.text, /Sign-in page: https:\/\/cohort\.example\/login\.html\?c=ai-builders-jan-2027/);
  assert.match(m.text, /Login email: +kiran@x\.test/);
  assert.match(m.text, /one-time sign-in link/);
  assert.match(m.text, /Questions: head@rtih\.test/);
});

test("team email lists phones only for members who agreed", () => {
  const members = [st, { ...st, name: "Priya S", email: "priya@x.test", github: "priya-s", consent_share_phone: true, phone: "9123456780" }];
  const m = emails.team(st, { name: "Team Godavari" }, members, members[1], c, s);
  assert.match(m.text, /Priya S \(team leader\), Data, priya@x\.test, github\.com\/priya-s, \+91 9123456780/);
  assert.doesNotMatch(m.text, /9876543210/);
  assert.match(m.text, /Week 1 guide: coming before the first session/);
});

test("team email: the leader gets the setup steps, the others are told who leads", () => {
  const leader = { ...st, id: "L", name: "Priya S", email: "priya@x.test", github: "priya-s" };
  const other = { ...st, id: "O" };
  const members = [leader, other];
  const toOther = emails.team(other, { name: "Team Godavari" }, members, leader, c, { ...s, github_checker: "rtih-checker" });
  assert.match(toOther.text, /Priya S is the team leader\. Before week 1 starts \(10 Jan 2027\)/);
  assert.match(toOther.text, /^ +kiran-k$/m);
  assert.match(toOther.text, /rtih-checker \(the RTIH checker account\)/);
  assert.match(toOther.text, /Accept the GitHub invitation/);
  assert.match(toOther.text, /upload a screenshot of the call/);
  const toLeader = emails.team(leader, { name: "Team Godavari" }, members, leader, c, s);
  assert.match(toLeader.text, /You are the team leader/);
  assert.doesNotMatch(toLeader.text, /^ +priya-s$/m); // the leader doesn't invite themselves
  assert.doesNotMatch(toLeader.text, /checker account/); // none set
});

test("session reminder uses the session link, then the cohort's standing link", () => {
  const se = { title: "Week 1 live: Data", starts_at: "2027-01-10T05:30:00Z", duration_min: 60, join_url: null, summary: "Bring your data." };
  const m = emails.sessionReminder(st, se, c, s);
  assert.equal(m.subject, "AI Builders: Week 1 live: Data, Sun 10 Jan, 11:00 am IST");
  assert.match(m.text, /Join: https:\/\/meet\.example\/abc/);
  assert.match(m.text, /Bring your data\./);
  const own = emails.sessionReminder(st, { ...se, join_url: "https://zoom.example/1" }, c, s);
  assert.match(own.text, /Join: https:\/\/zoom\.example\/1/);
});

test("recording and announcement emails", () => {
  const r = emails.recording(st, { title: "Week 1 live: Data", resources_url: "https://github.com/rtih/week1" }, c, s);
  assert.match(r.subject, /recording of Week 1 live: Data/);
  assert.match(r.text, /Slides and code: https:\/\/github\.com\/rtih\/week1/);
  const a = emails.announcement(st, { title: "Teams are out", body: "Check your email." }, c, s);
  assert.equal(a.subject, "AI Builders: Teams are out");
  assert.match(a.text, /Check your email\./);
});

test("the key email never leaves out the warning", () => {
  const k = emails.key(st, { name: "Team Godavari" }, "sk-proj-abc", c, s);
  assert.match(k.text, /API key: sk-proj-abc/);
  assert.match(k.text, /Never commit it/);
});

test("team setup emails say what happened and what is left, and never contain a key", () => {
  const team = { name: "Team Godavari", repo_url: "https://github.com/priya-s/rag", key_last4: "9xQ2", repo_status: "ok", key_status: null };
  const leader = { ...st, id: "L", name: "Priya S", email: "priya@x.test" };
  const all = [
    emails.repoReady(st, team, c, s), emails.repoInvite(st, team, c, s), emails.repoProblem(leader, team, "We can't see it.", "rtih-checker", c, s),
    emails.keyReady(st, team, c, s), emails.keyProblem(leader, team, "No credit.", c, s), emails.teamReady(st, team, c, s),
    emails.setupReminder(st, team, leader, ["Add the key."], c, s), emails.checkinReceived(st, team, 2, "Priya S", c, s),
    emails.checkinReminder(st, team, 2, c, s), emails.leaderChanged(st, team, leader, c, s), emails.withdrawn(st, c, s),
  ];
  for (const m of all) {
    assert.match(m.subject, /^AI Builders: /);
    assert.doesNotMatch(m.text, /sk-/);
    assert.match(m.text, /Questions: head@rtih\.test/);
  }
  assert.match(all[0].text, /your team leader adds the team's OpenAI API key/);
  assert.match(all[1].text, /signed in as kiran-k/);
  assert.match(all[2].text, /Invite the RTIH checker account rtih-checker/);
  assert.match(all[3].text, /ending 9xQ2/);
  assert.match(all[3].text, /One step left before week 1: none, you're ready\./);
  assert.match(all[6].text, /still has one thing to do:\n  1\. Add the key\./);
  assert.match(all[6].text, /Priya S is your team leader/);
  assert.match(all[7].text, /Priya S uploaded Team Godavari's screenshot of your week 2 team call/);
  assert.match(all[9].text, /Priya S is now Team Godavari's team leader/);
  assert.match(emails.leaderChanged(leader, team, leader, c, s).text, /You are now/);
});

test("weekly feedback email: deliverables, feedback and the member's own rule, never a score or rank", () => {
  const tw = { week: 2, deliverables: [{ name: "rag.py", status: "on_time" }, { name: "evaluate.py", status: "pending" }],
    feedback: { summary: "Good retrieval work.", good: ["Hybrid search works"], missing: ["No evaluate.py yet"], next: ["Merge evaluate.py"] } };
  const ok = emails.weeklyFeedback(st, { name: "Team Godavari" }, tw, { rule_met: true, merged_prs: 2, reviews: 1 }, c, s);
  assert.equal(ok.subject, "AI Builders: Team Godavari's week 2 feedback");
  assert.match(ok.text, /evaluate\.py: missing: merge it by Wednesday/);
  assert.match(ok.text, /What is missing\n  - No evaluate\.py yet/);
  assert.match(ok.text, /You met this week's rule: 2 merged pull requests and 1 review\./);
  assert.doesNotMatch(ok.text, /rank|\/ 100/i);
  const miss = emails.weeklyFeedback(st, { name: "Team Godavari" }, tw, { rule_met: false, merged_prs: 0, reviews: 3 }, c, s);
  assert.match(miss.text, /did not meet this week's rule.*0 and 3/s);
  assert.match(miss.text, /Distinction/);
});

test("selected email: presenting at RTIH, and the member's own Distinction", () => {
  const members = [st, { ...st, name: "Priya S" }];
  const yes = emails.selected(st, { name: "Team Godavari" }, members, true, c, s);
  assert.equal(yes.subject, "AI Builders: Team Godavari is selected to present at RTIH");
  assert.match(yes.text, /You will receive the Distinction certificate\./);
  assert.match(yes.text, /Kiran Kumar, Priya S/);
  const no = emails.selected(st, { name: "Team Godavari" }, members, false, c, s);
  assert.match(no.text, /completion certificate/);
  assert.doesNotMatch(no.text, /You will receive the Distinction/);
});

test("welcome for an Other-college student doesn't name a college called Other", () => {
  const m = emails.welcome(st, { id: "other", name: "Other" }, c, s);
  assert.match(m.text, /students whose colleges aren't on our list/);
  assert.doesNotMatch(m.text, /from Other/);
});

test("an email an admin writes: the cohort and subject, a greeting, the message as written, the contact line", () => {
  const m = emails.message(st, { subject: "Bring your laptop", body: "Sunday's session is hands-on.\n\nSee https://example.org/setup first." }, c, s);
  assert.equal(m.subject, "AI Builders: Bring your laptop");
  assert.equal(m.text, "Hi Kiran,\n\nSunday's session is hands-on.\n\nSee https://example.org/setup first.\n\nQuestions: head@rtih.test\n\nRTIH AI Centre of Excellence, Visakhapatnam");
});
