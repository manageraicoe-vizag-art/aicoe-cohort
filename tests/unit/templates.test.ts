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
  const members = [st, { ...st, name: "Priya S", email: "priya@x.test", consent_share_phone: true, phone: "9123456780" }];
  const m = emails.team(st, { name: "Team Godavari" }, members, members[1], c, s);
  assert.match(m.text, /Priya S \(Data\), priya@x\.test, \+91 9123456780/);
  assert.doesNotMatch(m.text, /9876543210/);
  assert.match(m.text, /Week 1 guide: coming before the first session/);
  assert.match(m.text, /goes to Priya S/);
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
