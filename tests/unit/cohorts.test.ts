import { test } from "node:test";
import assert from "node:assert/strict";
import * as server from "../../supabase/functions/_shared/cohorts.ts";
import * as web from "../../web/js/cohorts.js";

const jan = { status: "open", registration_deadline: "2027-01-03", starts_on: "2027-01-10", ends_on: "2027-01-31", name: "AI Builders" };

test("phases through a cohort's life", () => {
  assert.equal(server.phase(jan, "2026-12-03"), "registering");
  assert.equal(server.phase(jan, "2027-01-03"), "registering"); // the deadline day itself is still open
  assert.equal(server.phase(jan, "2027-01-04"), "starting");
  assert.equal(server.phase(jan, "2027-01-10"), "running");
  assert.equal(server.phase(jan, "2027-01-31"), "running");
  assert.equal(server.phase(jan, "2027-02-01"), "completed");
});

test("status overrides dates", () => {
  assert.equal(server.phase({ ...jan, status: "draft" }, "2027-01-15"), "draft");
  assert.equal(server.phase({ ...jan, status: "archived" }, "2027-01-15"), "archived");
  assert.equal(server.phase({ ...jan, status: "completed" }, "2027-01-15"), "completed");
  // closed by hand before the deadline
  assert.equal(server.phase({ ...jan, status: "running" }, "2026-12-03"), "starting");
  // open with no deadline: open until the status changes
  assert.equal(server.phase({ status: "open", starts_on: "2027-01-10" }, "2027-01-20"), "registering");
});

test("closedReason words it for the student", () => {
  assert.equal(server.closedReason(jan, "2026-12-03"), null);
  assert.match(server.closedReason(jan, "2027-01-05")!, /Registration for AI Builders is closed/);
  assert.match(server.closedReason(jan, "2027-03-01")!, /has finished/);
  assert.match(server.closedReason({ ...jan, status: "draft" }, "2026-12-03")!, /not open yet/);
});

test("seatsLeft and weekOf", () => {
  assert.equal(server.seatsLeft(null, 500), null);
  assert.equal(server.seatsLeft(100, 98), 2);
  assert.equal(server.seatsLeft(100, 140), 0);
  assert.equal(server.weekOf(jan, "2027-01-09"), null);
  assert.equal(server.weekOf(jan, "2027-01-10"), 1);
  assert.equal(server.weekOf(jan, "2027-01-17"), 2);
  assert.equal(server.weekOf(jan, "2027-01-31"), 4);
  assert.equal(server.weekOf(jan, "2027-02-01"), null);
});

test("the landing page's copy of the rules agrees with the server's", () => {
  const statuses = ["draft", "open", "running", "completed", "archived"];
  const days = ["2026-12-01", "2027-01-03", "2027-01-04", "2027-01-10", "2027-01-31", "2027-02-01"];
  const shapes = [jan, { starts_on: "2027-01-10" }, { registration_deadline: "2027-01-03" }, {}];
  for (const status of statuses) for (const day of days) for (const shape of shapes) {
    const c = { ...shape, status };
    assert.equal(web.phase(c, day), server.phase(c, day), `${status} ${day} ${JSON.stringify(shape)}`);
  }
});

test("web: dates, ranges and weeks", () => {
  assert.equal(web.fmtDay("2027-01-10"), "10 Jan 2027");
  assert.equal(web.fmtDay(null), "To be announced");
  assert.equal(web.fmtRange("2027-01-10", "2027-01-31"), "10 Jan to 31 Jan 2027");
  assert.equal(web.fmtRange("2026-12-20", "2027-01-10"), "20 Dec 2026 to 10 Jan 2027");
  assert.equal(web.fmtRange("2027-01-10", null), "From 10 Jan 2027");
  assert.equal(web.weeks(jan), 4);
  assert.equal(web.weeks({ starts_on: "2027-01-10", ends_on: "2027-01-30" }), 3);
  assert.equal(web.weeks({ starts_on: "2027-01-10" }), null);
});

test("web: landing order is open, then running, then completed (newest first)", () => {
  const list = web.forLanding([
    { id: "old", status: "completed", starts_on: "2026-06-01" },
    { id: "older", status: "completed", starts_on: "2026-01-01" },
    { id: "live", status: "running", starts_on: "2026-11-20", ends_on: "2026-12-20" },
    { id: "draft", status: "draft" },
    { id: "gone", status: "archived" },
    { id: "b", status: "open", starts_on: "2027-03-01", sort: 1 },
    { id: "a", status: "open", starts_on: "2027-04-01", sort: 0 },
  ], "2026-12-03");
  assert.deepEqual(list.map((c: { id: string }) => c.id), ["a", "b", "live", "old", "older"]);
});

test("web: countdown target and remaining time", () => {
  const before = Date.parse("2027-01-01T00:00:00+05:30");
  assert.deepEqual(web.countdownTarget(jan, before), { label: "Registration closes in", at: Date.parse("2027-01-03T23:59:59+05:30") });
  const between = Date.parse("2027-01-05T00:00:00+05:30");
  assert.equal(web.countdownTarget(jan, between).label, "Cohort starts in");
  assert.equal(web.countdownTarget(jan, Date.parse("2027-01-12T00:00:00+05:30")), null);
  assert.deepEqual(web.remaining(90061000, 0), { d: 1, h: 1, m: 1, s: 1 });
  assert.deepEqual(web.remaining(0, 5000), { d: 0, h: 0, m: 0, s: 0 });
});

test("web: currentWeek agrees with the server's weekOf", () => {
  for (const day of ["2027-01-09", "2027-01-10", "2027-01-16", "2027-01-17", "2027-01-31", "2027-02-01"]) {
    assert.equal(web.currentWeek(jan, day), server.weekOf(jan, day), day);
  }
  assert.equal(web.currentWeek({ starts_on: null }, "2027-01-10"), null);
});
