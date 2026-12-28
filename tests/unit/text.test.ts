import { test } from "node:test";
import assert from "node:assert/strict";
import { collegeKey, githubUser, isDate, isEmail, mobile, multiline, safeText, str, todayIST, url } from "../../supabase/functions/_shared/text.ts";
import { collegeKey as pageKey } from "../../web/js/colleges.js";

test("str trims, removes control characters and caps the length", () => {
  assert.equal(str("  Kiran\tKumar\n "), "Kiran Kumar");
  assert.equal(str("abcdef", 3), "abc");
  assert.equal(str(42), "");
  assert.equal(str(null), "");
});

test("multiline keeps line breaks but no more than one blank line", () => {
  assert.equal(multiline("a\r\nb\n\n\n\nc"), "a\nb\n\nc");
  assert.equal(multiline("tab\there"), "tab here");
});

test("safeText strips leading formula characters", () => {
  assert.equal(safeText("=HYPERLINK(x)"), "HYPERLINK(x)");
  assert.equal(safeText("+-@a"), "a");
  assert.equal(safeText("a=b"), "a=b");
});

test("isEmail and isDate", () => {
  assert.ok(isEmail("a.b@college.ac.in"));
  assert.ok(!isEmail("a@b"));
  assert.ok(isDate("2027-01-10"));
  assert.ok(!isDate("2027-02-30"));
  assert.ok(!isDate("10-01-2027"));
});

test("url accepts http(s) only; empty stays empty", () => {
  assert.equal(url(""), "");
  assert.equal(url("https://meet.google.com/abc-defg-hij"), "https://meet.google.com/abc-defg-hij");
  assert.equal(url("javascript:alert(1)"), null);
  assert.equal(url("not a link"), null);
});

test("githubUser and mobile clean what people type", () => {
  assert.equal(githubUser("@kiran"), "kiran");
  assert.equal(githubUser("https://github.com/kiran/project"), "kiran");
  assert.equal(mobile("+91 98765 43210"), "9876543210");
  assert.equal(mobile("098765"), "098765");
});

test("todayIST rolls over at midnight India time, not UTC", () => {
  assert.equal(todayIST(Date.parse("2027-01-03T18:29:00Z")), "2027-01-03");
  assert.equal(todayIST(Date.parse("2027-01-03T18:31:00Z")), "2027-01-04");
});

test("a college's key is the same on the server and on the website", () => {
  for (const name of ["ADITYA  University.", "Aditya university", "Science & Arts", "science and arts", "--", "", "Sri Venkateswara College (SVC)", "GITAM – Vizag"]) {
    assert.equal(collegeKey(name), pageKey(name), name);
  }
  assert.equal(collegeKey("ADITYA  University."), "adityauniversity");
  assert.equal(collegeKey("Science & Arts"), collegeKey("science and arts"));
});
