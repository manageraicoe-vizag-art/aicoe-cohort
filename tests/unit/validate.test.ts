import { test } from "node:test";
import assert from "node:assert/strict";
import { UserError } from "../../supabase/functions/_shared/errors.ts";
import { announcement, cohort, istDateTime, message, outline, registration, session } from "../../supabase/functions/_shared/validate.ts";

const form = (over: Record<string, unknown> = {}) => ({
  cohort_id: "ai-builders-jan-2027", college_id: "gvp", name: " Kiran Kumar ", student_id: "21a91a0501", email: "Kiran@Example.com",
  phone: "+91 98765 43210", year: "2nd year", branch: "CSE", github: "https://github.com/kiran-k", knows: "A@x.com, b@y.com",
  coding: 3, data: 2, ui: 1, writing: 2, presenting: 2, github_comfort: 3, consent_data: true, ...over,
});

const fails = (fn: () => unknown, msg: RegExp) => assert.throws(fn, (e: unknown) => e instanceof UserError && msg.test((e as Error).message));

test("a good registration is cleaned", () => {
  const r = registration(form());
  assert.equal(r.name, "Kiran Kumar");
  assert.equal(r.student_id, "21A91A0501");
  assert.equal(r.email, "kiran@example.com");
  assert.equal(r.phone, "9876543210");
  assert.equal(r.github, "kiran-k");
  assert.equal(r.knows, "a@x.com, b@y.com");
  assert.equal(r.consent_share_phone, false);
  assert.equal(r.coding, 3);
});

test("registration problems come back one at a time, worded for the student", () => {
  fails(() => registration(form({ cohort_id: "" })), /cohort/);
  fails(() => registration(form({ email: "kiran" })), /valid email/);
  fails(() => registration(form({ phone: "12345" })), /10-digit/);
  fails(() => registration(form({ year: "6th year" })), /year and branch/);
  fails(() => registration(form({ github: "" })), /GitHub username/);
  fails(() => registration(form({ github: "-bad-" })), /not valid/);
  fails(() => registration(form({ ui: 4 })), /every skill/);
  fails(() => registration(form({ consent_data: "yes" })), /data notice/);
});

test("a name that is only a formula is refused", () => {
  fails(() => registration(form({ name: "=1" })), /full name/);
});

test("outline from text lines, sorted, with checks", () => {
  assert.deepEqual(outline("2 | RAG | Answer with sources\n1 | Data | Build a database\n"), [
    { week: 1, label: "Data", title: "Build a database" },
    { week: 2, label: "RAG", title: "Answer with sources" },
  ]);
  assert.deepEqual(outline("1 | Ship | A | B"), [{ week: 1, label: "Ship", title: "A | B" }]);
  fails(() => outline("1 | Data | x\n1 | RAG | y"), /used twice/);
  fails(() => outline("1 | Data |"), /needs a title/);
  assert.deepEqual(outline(undefined), []);
});

test("cohort: ids, dates and links are checked", () => {
  const ok = cohort({ id: "Agents-Mar-2027", name: "AI Agents", status: "open", starts_on: "2027-03-07", ends_on: "2027-04-04",
    registration_deadline: "2027-02-28", session_link: "https://meet.google.com/abc", team_size: "5", seat_limit: "120" });
  assert.equal(ok.id, "agents-mar-2027");
  assert.equal(ok.team_size, 5);
  assert.equal(ok.seat_limit, 120);
  assert.equal(ok.guide_link, null);
  fails(() => cohort({ id: "x", name: "AI Agents" }), /Cohort id/);
  fails(() => cohort({ id: "abc", name: "AI Agents", starts_on: "2027-03-07", ends_on: "2027-03-01" }), /before the start/);
  fails(() => cohort({ id: "abc", name: "AI Agents", status: "open" }), /start date/);
  fails(() => cohort({ id: "abc", name: "AI Agents", session_link: "meet.google.com/abc" }), /https/);
  fails(() => cohort({ id: "abc", name: "AI Agents", starts_on: "2027-13-01" }), /real date/);
  fails(() => cohort({ id: "abc", name: "AI Agents", ends_on: "2027-03-01", registration_deadline: "2027-03-02" }), /after the cohort ends/);
  assert.equal(cohort({ id: "abc", name: "AI Agents", status: "nonsense" }).status, "draft");
});

test("istDateTime reads the admin's India time", () => {
  assert.equal(istDateTime("2027-01-10T11:00"), "2027-01-10T05:30:00.000Z");
  assert.equal(istDateTime("2027-01-10T05:30:00Z"), "2027-01-10T05:30:00.000Z");
  assert.equal(istDateTime(""), null);
  fails(() => istDateTime("2027-02-30T11:00"), /real date/);
});

test("session: live needs a time, recorded needs a link", () => {
  const live = session({ cohort_id: "abc", title: "Week 1 live", kind: "live", starts_at: "2027-01-10T11:00", week: "1", published: true });
  assert.equal(live.week, 1);
  assert.equal(live.duration_min, 60);
  assert.equal(live.published, true);
  fails(() => session({ cohort_id: "abc", title: "Week 1 live", kind: "live" }), /date and time/);
  fails(() => session({ cohort_id: "abc", title: "Setup", kind: "recorded" }), /recording link/);
  fails(() => session({ cohort_id: "abc", title: "x", kind: "live", starts_at: "2027-01-10T11:00" }), /title/);
  fails(() => session({ cohort_id: "abc", title: "Long", kind: "live", starts_at: "2027-01-10T11:00", duration_min: 600 }), /Duration/);
  fails(() => session({ cohort_id: "abc", title: "Week", kind: "live", starts_at: "2027-01-10T11:00", week: "0" }), /Week/);
  const rec = session({ cohort_id: "abc", title: "Setup", kind: "recorded", recording_url: "https://youtu.be/abc" });
  assert.equal(rec.starts_at, null);
});

test("announcement needs a cohort, title and body", () => {
  assert.equal(announcement({ cohort_id: "abc", title: "Teams are out", body: "Check\nyour email", pinned: true }).body, "Check\nyour email");
  fails(() => announcement({ cohort_id: "abc", title: "Hi", body: "x" }), /title/);
  fails(() => announcement({ cohort_id: "abc", title: "Hello all", body: "  " }), /Write/);
});

test("participants may change their GitHub username or withdraw, nothing else", async () => {
  const { participantChange } = await import("../../supabase/functions/_shared/validate.ts");
  assert.deepEqual(participantChange({ cohort_id: "abc", action: "update_github", github: "https://github.com/New-Name" }),
    { action: "update_github", github: "New-Name" });
  assert.deepEqual(participantChange({ cohort_id: "abc", action: "withdraw", confirm: true, reason: "=exams" }),
    { action: "withdraw", reason: "exams" });
  fails(() => participantChange({ cohort_id: "abc", action: "withdraw" }), /confirm/);
  fails(() => participantChange({ cohort_id: "abc", action: "update_github", github: "bad name" }), /not valid/);
  fails(() => participantChange({ cohort_id: "abc", action: "set_status", status: "confirmed" }), /Unknown action/);
  fails(() => participantChange({ action: "withdraw", confirm: true }), /cohort/);
});

test("a student whose college isn't listed picks Other and types its name", () => {
  assert.equal(registration(form()).college_other, null);
  assert.equal(registration(form({ college_other: "Ignored College" })).college_other, null);
  assert.equal(registration(form({ college_id: "other", college_other: "  Sri   Venkateswara College " })).college_other, "Sri Venkateswara College");
  fails(() => registration(form({ college_id: "other" })), /name of your college/);
  fails(() => registration(form({ college_id: "other", college_other: "=" })), /name of your college/);
});

test("an email an admin writes needs a subject and a message", () => {
  assert.deepEqual(message({ subject: " Bring your\nlaptop ", body: "One\r\n\r\n\r\n\r\nTwo  " }), { subject: "Bring your laptop", body: "One\n\nTwo" });
  assert.equal(message({ subject: "x".repeat(200), body: "y".repeat(5000) }).subject.length, 140);
  assert.equal(message({ subject: "Hello", body: "y".repeat(5000) }).body.length, 4000);
  fails(() => message({ subject: "Hi", body: "x" }), /subject/);
  fails(() => message({ subject: "Hello all", body: " \n " }), /Write the message/);
  fails(() => message({}), /subject/);
});

test("a typed college is a college's name, not the student's own", async () => {
  const { typedCollege, participantChange } = await import("../../supabase/functions/_shared/validate.ts");
  assert.equal(typedCollege("  Aditya   University ", "Kiran Kumar"), "Aditya University");
  fails(() => typedCollege("kiran  KUMAR.", "Kiran Kumar"), /your own name/);
  fails(() => typedCollege(" ", "Kiran Kumar"), /name of your college/);
  fails(() => typedCollege(undefined, "Kiran Kumar"), /name of your college/);
  fails(() => registration(form({ college_id: "other", college_other: "KIRAN KUMAR" })), /your own name/);
  // a student correcting their college: one from the list, or Other with the name typed again
  assert.deepEqual(participantChange({ cohort_id: "abc", action: "update_college", college_id: "gitam", college_other: "ignored" }),
    { action: "update_college", college_id: "gitam", college_other: null });
  assert.deepEqual(participantChange({ cohort_id: "abc", action: "update_college", college_id: "other", college_other: " Aditya University " }),
    { action: "update_college", college_id: "other", college_other: " Aditya University " });
  fails(() => participantChange({ cohort_id: "abc", action: "update_college" }), /from the list/);
});

test("an admin changes only the details given, with the registration form's checks", async () => {
  const { studentEdit } = await import("../../supabase/functions/_shared/validate.ts");
  assert.deepEqual(studentEdit({ email: " New@X.in ", phone: "+91 98765 43210", student_id: "ab12", github: "https://github.com/Kiran", coding: "3", knows: "" }),
    { student_id: "AB12", email: "new@x.in", phone: "9876543210", github: "Kiran", knows: null, coding: 3 });
  assert.deepEqual(studentEdit({ college_id: "gitam", college_other: "ignored" }), { college_id: "gitam", college_other: null });
  assert.deepEqual(studentEdit({ college_id: "other", college_other: "Some College" }), { college_id: "other", college_other: "Some College" });
  fails(() => studentEdit({ name: "=" }), /full name/);
  fails(() => studentEdit({ email: "nope" }), /valid email/);
  fails(() => studentEdit({ phone: "12345" }), /10-digit/);
  fails(() => studentEdit({ year: "9th year" }), /year and branch/);
  fails(() => studentEdit({ github: "bad name" }), /not valid/);
  fails(() => studentEdit({ ui: 4 }), /1, 2 or 3/);
  fails(() => studentEdit({ status: "withdrawn", consent_startups: true, team_id: "x" }), /Nothing has changed/);
});
