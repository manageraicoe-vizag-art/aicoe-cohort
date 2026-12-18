import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkinPath, checkinWeeks, keyVerdict, parseRepo, repoVerdict, sniffImage, teamReady, waitBeforeCheck,
} from "../../supabase/functions/_shared/setup.ts";

test("repository links as people paste them", () => {
  const want = { owner: "kiran-k", name: "aicoe-team-07", url: "https://github.com/kiran-k/aicoe-team-07" };
  for (const v of ["kiran-k/aicoe-team-07", "https://github.com/kiran-k/aicoe-team-07", "github.com/kiran-k/aicoe-team-07.git",
    "https://www.github.com/kiran-k/aicoe-team-07/tree/main/data?x=1", " http://github.com/kiran-k/aicoe-team-07/ "]) {
    assert.deepEqual(parseRepo(v), want, v);
  }
  for (const v of ["", "kiran-k", "https://gitlab.com/a/b", "-bad/repo", "a/..", "a/b c", null]) {
    assert.throws(() => parseRepo(v), /repository|GitHub/, String(v));
  }
});

test("repository: every teammate must be a collaborator (the owner counts, case does not)", () => {
  const members = [{ name: "Kiran", github: "Kiran-K" }, { name: "Priya", github: "priya-s" }, { name: "Ravi", github: "ravi" }];
  assert.deepEqual(repoVerdict("kiran-k", ["PRIYA-S", "ravi", "rtih-checker"], members), { status: "ok", missing: [] });
  assert.deepEqual(repoVerdict("kiran-k", ["priya-s"], members), { status: "missing_members", missing: ["ravi"] });
  assert.deepEqual(repoVerdict("x", ["x"], [{ name: "Meera", github: null }]),
    { status: "missing_members", missing: ["Meera (no GitHub username)"] });
});

test("key check: what OpenAI's answer means", () => {
  assert.equal(keyVerdict(200, { data: [] }), "ok");
  assert.equal(keyVerdict(401, { error: { code: "invalid_api_key" } }), "invalid");
  assert.equal(keyVerdict(429, { error: { code: "insufficient_quota", type: "insufficient_quota" } }), "no_credit");
  assert.equal(keyVerdict(429, { error: { type: "insufficient_quota" } }), "no_credit");
  assert.equal(keyVerdict(429, { error: { code: "rate_limit_exceeded" } }), "rate_limited");
  assert.equal(keyVerdict(404, { error: { code: "model_not_found" } }), "model_blocked");
  assert.equal(keyVerdict(403, { error: { message: "You are not allowed to use this model" } }), "model_blocked");
  assert.equal(keyVerdict(403, { error: { code: "unsupported_country_region_territory" } }), "error");
  assert.equal(keyVerdict(500, null), "error");
});

test("ready for week 1 needs both checks to pass", () => {
  assert.equal(teamReady({ repo_status: "ok", key_status: "ok" }), true);
  assert.equal(teamReady({ repo_status: "ok", key_status: "no_credit" }), false);
  assert.equal(teamReady({ repo_status: null, key_status: "ok" }), false);
});

test("checks can't be repeated within a few seconds", () => {
  const now = Date.parse("2027-01-05T10:00:00Z");
  assert.equal(waitBeforeCheck(null, now), 0);
  assert.equal(waitBeforeCheck("2027-01-05T09:59:50Z", now), 5);
  assert.equal(waitBeforeCheck("2027-01-05T09:59:30Z", now), 0);
});

test("check-in weeks: week 1 opens before the start, later weeks as they come", () => {
  const c = { status: "running", starts_on: "2027-01-10", ends_on: "2027-01-31", outline: [{ week: 1 }, { week: 2 }, { week: 3 }] };
  assert.deepEqual(checkinWeeks(c, "2027-01-05"), { total: 3, current: 0, open: [1] });
  assert.deepEqual(checkinWeeks(c, "2027-01-10"), { total: 3, current: 1, open: [1] });
  assert.deepEqual(checkinWeeks(c, "2027-01-17"), { total: 3, current: 2, open: [1, 2] });
  assert.deepEqual(checkinWeeks(c, "2027-01-31"), { total: 3, current: 3, open: [1, 2, 3] });
  assert.deepEqual(checkinWeeks(c, "2027-03-01"), { total: 3, current: 3, open: [1, 2, 3] });
  // no outline: weeks from the dates
  assert.equal(checkinWeeks({ ...c, outline: [] }, "2027-01-05").total, 4);
  assert.deepEqual(checkinWeeks({ status: "open", outline: [] }), { total: 0, current: 0, open: [] });
});

test("images are recognised by their bytes, not their name", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
  const webp = new Uint8Array([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 ")]);
  assert.equal(sniffImage(png)?.ext, "png");
  assert.equal(sniffImage(jpg)?.type, "image/jpeg");
  assert.equal(sniffImage(webp)?.ext, "webp");
  assert.equal(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(checkinPath("gvp", "ai-builders-jan-2027", "t1", 2, "png"), "gvp/ai-builders-jan-2027/t1/week-2.png");
});

test("the pages have a label for every status the server records", async () => {
  const web = await import("../../web/js/setup.js");
  for (const s of ["ok", "missing_members", "no_access", "not_found", "error"]) assert.ok(web.REPO_STATUS[s], s);
  for (const s of ["ok", "no_credit", "invalid", "model_blocked", "rate_limited", "error"]) assert.ok(web.KEY_STATUS[s], s);
  assert.equal(web.teamReady({ repo_status: "ok", key_status: "ok" }), true);
  assert.equal(web.teamReady({ repo_status: "ok", key_status: null }), false);
});

test("emails only when a check finds something new", async () => {
  const { setupEmails } = await import("../../supabase/functions/_shared/setup.ts");
  const kinds = (b, a) => setupEmails(b, a).map((e) => e.kind);
  const url = "https://github.com/a/b";
  // first check: two teammates missing -> they get an invitation reminder
  assert.deepEqual(setupEmails({ repo_url: url }, { repo_url: url, repo_status: "missing_members", repo_missing: ["p", "Meera (no GitHub username)"] }),
    [{ kind: "repo_invite", github: ["p"] }]);
  // same result again: nothing
  const missing = { repo_url: url, repo_status: "missing_members", repo_missing: ["p"] };
  assert.deepEqual(kinds(missing, missing), []);
  // repository complete, key not yet: the team hears about the repository
  assert.deepEqual(kinds(missing, { ...missing, repo_status: "ok", repo_missing: [] }), ["repo_ready"]);
  assert.deepEqual(kinds({ repo_status: "ok" }, { repo_status: "ok" }), []);
  // the key completes the setup: one "ready" email instead of "key ready"
  assert.deepEqual(kinds({ repo_status: "ok", key_status: "no_credit" }, { repo_status: "ok", key_status: "ok" }), ["team_ready"]);
  // problems go to the leader, once
  assert.deepEqual(kinds({ key_status: "ok" }, { key_status: "no_credit" }), ["key_problem"]);
  assert.deepEqual(kinds({ key_status: "no_credit" }, { key_status: "no_credit" }), []);
  assert.deepEqual(kinds({ repo_url: url }, { repo_url: url, repo_status: "no_access" }), ["repo_problem"]);
  assert.deepEqual(kinds({ repo_url: url, repo_status: "no_access" }, { repo_url: url, repo_status: "no_access" }), []);
  // passing checks that can't be read say nothing
  assert.deepEqual(kinds({ key_status: "ok" }, { key_status: "rate_limited" }), []);
  assert.deepEqual(kinds({}, { repo_url: url, repo_status: "error" }), []);
});

test("reminder: what is left before week 1", async () => {
  const { setupStepsLeft } = await import("../../supabase/functions/_shared/setup.ts");
  assert.equal(setupStepsLeft({}).length, 2);
  const left = setupStepsLeft({ repo_url: "u", repo_status: "missing_members", repo_missing: ["priya-s"], key_status: "no_credit" }, new Map([["priya-s", "Priya S"]]));
  assert.match(left[0], /Priya S \(priya-s\)/);
  assert.match(left[1], /no credit/);
  assert.deepEqual(setupStepsLeft({ repo_url: "u", repo_status: "ok", key_status: "ok" }), []);
});

test("automatic reminders: setup 5, 3 and 1 days before the start; screenshots late in each week", async () => {
  const { setupReminderDay, checkinReminderWeek } = await import("../../supabase/functions/_shared/setup.ts");
  const c = { status: "running", starts_on: "2027-01-10", ends_on: "2027-01-31", outline: [{ week: 1 }, { week: 2 }, { week: 3 }] };
  assert.equal(setupReminderDay(c, "2027-01-05", 10), true);
  assert.equal(setupReminderDay(c, "2027-01-05", 9), false); // before 10 am
  assert.equal(setupReminderDay(c, "2027-01-06", 11), false);
  assert.equal(setupReminderDay(c, "2027-01-09", 23), true);
  assert.equal(setupReminderDay(c, "2027-01-10", 12), false);
  assert.equal(checkinReminderWeek(c, "2027-01-14", 12), null); // day 4 of week 1
  assert.equal(checkinReminderWeek(c, "2027-01-15", 12), 1); // Friday of week 1
  assert.equal(checkinReminderWeek(c, "2027-01-16", 12), 1);
  assert.equal(checkinReminderWeek(c, "2027-01-29", 12), 3);
  assert.equal(checkinReminderWeek(c, "2027-01-08", 12), null); // before the start
  assert.equal(checkinReminderWeek(c, "2027-02-05", 12), null); // after the end
});
