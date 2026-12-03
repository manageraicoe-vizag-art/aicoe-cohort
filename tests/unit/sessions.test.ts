import { test } from "node:test";
import assert from "node:assert/strict";
import { dueForReminder, istLabel, matchAttendance, missingSessions, weeklySessions } from "../../supabase/functions/_shared/sessions.ts";

const outline = [
  { week: 1, label: "Data", title: "Build a database" },
  { week: 2, label: "RAG", title: "Answer with sources" },
  { week: 3, label: "Ship", title: "Publish it" },
];

test("weekly sessions on Sundays at 11 am IST, titled from the outline", () => {
  const s = weeklySessions({ starts_on: "2027-01-10", ends_on: "2027-01-31", outline });
  assert.deepEqual(s.map((x) => x.starts_at), [
    "2027-01-10T05:30:00.000Z", "2027-01-17T05:30:00.000Z", "2027-01-24T05:30:00.000Z", "2027-01-31T05:30:00.000Z",
  ]);
  assert.deepEqual(s.map((x) => x.title), ["Week 1 live: Data", "Week 2 live: RAG", "Week 3 live: Ship", "Week 4 live session"]);
  assert.deepEqual(s.map((x) => x.week), [1, 2, 3, 4]);
});

test("a start on a weekday moves to the next chosen day; weeks count from the start date", () => {
  // 2027-01-06 is a Wednesday; the first Sunday is the 10th, still week 1
  const s = weeklySessions({ starts_on: "2027-01-06", ends_on: "2027-01-20", weekday: "Sunday", time: "18:30", duration_min: 90 });
  assert.deepEqual(s.map((x) => x.starts_at), ["2027-01-10T13:00:00.000Z", "2027-01-17T13:00:00.000Z"]);
  assert.deepEqual(s.map((x) => x.week), [1, 2]);
  assert.equal(s[0].duration_min, 90);
});

test("without an end date: a set number of weeks", () => {
  assert.equal(weeklySessions({ starts_on: "2027-01-10", weeks: 6 }).length, 6);
  assert.equal(weeklySessions({ starts_on: "2027-01-10" }).length, 4);
});

test("bad input is refused", () => {
  assert.throws(() => weeklySessions({ starts_on: "2027-01-10", weekday: "funday" }), /weekday/);
  assert.throws(() => weeklySessions({ starts_on: "2027-01-10", time: "25:00" }), /HH:MM/);
  assert.throws(() => weeklySessions({ starts_on: "soon" }), /start date/);
});

test("missingSessions skips weeks and times that already have a session", () => {
  const planned = weeklySessions({ starts_on: "2027-01-10", ends_on: "2027-01-31", outline });
  const existing = [{ week: 1, starts_at: "2027-01-10T05:30:00Z" }, { week: null, starts_at: "2027-01-24T05:30:00.000Z" }];
  assert.deepEqual(missingSessions(planned, existing).map((p) => p.week), [2, 4]);
});

const people = [
  { id: "1", name: "Kiran Kumar", email: "kiran@x.test", github: "kiran-k" },
  { id: "2", name: "Priya S", email: "priya@x.test", github: null },
  { id: "3", name: "Rahul", email: "rahul1@x.test" },
  { id: "4", name: "Rahul", email: "rahul2@x.test" },
  { id: "5", name: "Sai Krishná", email: "sai@x.test" },
];

test("attendance: email, GitHub and unique names match; duplicates and strangers are reported", () => {
  const pasted = [
    "Full name\tUser action\tTimestamp",
    "Kiran Kumar\tJoined\t10/01/2027 11:02",
    "PRIYA@x.test",
    "@kiran-k",
    "Rahul",
    "Sai Krishna (Presenting)",
    "Someone Else",
    "Host Person (Host)",
    "",
  ].join("\n");
  const r = matchAttendance(pasted, people);
  assert.deepEqual(r.matched.map((m) => [m.id, m.by]), [["1", "name"], ["2", "email"], ["5", "name"]]);
  assert.deepEqual(r.ambiguous, ["Rahul"]);
  assert.deepEqual(r.unmatched, ["Someone Else"]);
});

test("attendance: a Zoom CSV row matches by its email column", () => {
  const r = matchAttendance("Name (original name),User Email,Join time\nR K,rahul2@x.test,01/10/2027 11:00:00 AM", people);
  assert.deepEqual(r.matched.map((m) => m.id), ["4"]);
});

test("dueForReminder: published, not yet reminded, starting within the window", () => {
  const now = Date.parse("2027-01-09T12:00:00Z");
  const list = [
    { id: "a", starts_at: "2027-01-10T05:30:00Z", reminded_at: null, published: true },
    { id: "b", starts_at: "2027-01-10T05:30:00Z", reminded_at: "2027-01-09T00:00:00Z", published: true },
    { id: "c", starts_at: "2027-01-10T05:30:00Z", reminded_at: null, published: false },
    { id: "d", starts_at: "2027-01-17T05:30:00Z", reminded_at: null, published: true },
    { id: "e", starts_at: "2027-01-09T05:30:00Z", reminded_at: null, published: true },
    { id: "f", starts_at: null, reminded_at: null, published: true },
  ];
  assert.deepEqual(dueForReminder(list, now).map((s) => s.id), ["a"]);
  assert.deepEqual(dueForReminder(list, now, 24 * 8).map((s) => s.id), ["a", "d"]);
});

test("istLabel shows India time whatever the server's zone", () => {
  assert.equal(istLabel("2027-01-10T05:30:00Z"), "Sun 10 Jan, 11:00 am IST");
  assert.equal(istLabel("2027-01-10T13:00:00Z"), "Sun 10 Jan, 6:30 pm IST");
  assert.equal(istLabel("2027-01-09T18:30:00Z"), "Sun 10 Jan, 12:00 am IST");
});
