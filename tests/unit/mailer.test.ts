import { test } from "node:test";
import assert from "node:assert/strict";
import { isLoginError, isQuotaError, sendAll, smtpConfig } from "../../supabase/functions/_shared/mailer.ts";

const env = (o: Record<string, string>) => (k: string) => o[k];

test("SMTP settings: off without a host or an account, accounts in order, app password spaces removed", () => {
  assert.equal(smtpConfig(env({})), null);
  assert.equal(smtpConfig(env({ SMTP_HOST: "smtp.gmail.com" })), null);
  const c = smtpConfig(env({
    SMTP_HOST: "smtp.gmail.com", SMTP_USER: "head@x.in", SMTP_PASS: "abcd efgh ijkl mnop",
    SMTP_USER_2: "manager@x.in", SMTP_PASS_2: "qrst", SMTP_USER_3: "no-password@x.in",
  }))!;
  assert.equal(c.port, 465);
  assert.equal(c.secure, true);
  assert.deepEqual(c.accounts, [{ user: "head@x.in", pass: "abcdefghijklmnop" }, { user: "manager@x.in", pass: "qrst" }]);
  assert.equal(smtpConfig(env({ SMTP_HOST: "h", SMTP_PORT: "2525", SMTP_USER: "u", SMTP_PASS: "p" }))!.secure, false);
});

test("Gmail and Resend limit and login errors are recognised", () => {
  assert.ok(isQuotaError("550 5.4.5 Daily user sending limit exceeded."));
  assert.ok(isQuotaError('429: {"name":"daily_quota_exceeded"}'));
  assert.ok(isLoginError("Invalid login: 535-5.7.8 Username and Password not accepted."));
  assert.ok(!isQuotaError("550 5.1.1 The email account that you tried to reach does not exist."));
  assert.ok(!isLoginError("550 5.1.1 The email account that you tried to reach does not exist."));
});

test("every email is sent, one result each, in order", async () => {
  const seen: string[] = [];
  const r = await sendAll(["a", "b", "c", "d", "e"], async (m) => { await new Promise((ok) => setTimeout(ok, 1)); seen.push(m); }, { workers: 3 });
  assert.deepEqual(r.map((x) => x.status), ["sent", "sent", "sent", "sent", "sent"]);
  assert.deepEqual(seen.sort(), ["a", "b", "c", "d", "e"]);
});

test("a bad address fails only that email", async () => {
  const r = await sendAll(["ok", "bad", "ok"], async (m) => { if (m === "bad") throw new Error("550 5.1.1 no such user"); });
  assert.deepEqual(r.map((x) => x.status), ["sent", "failed", "sent"]);
  assert.match(r[1].error!, /5\.1\.1/);
});

test("when the first account reaches its daily limit, the rest go through the second", async () => {
  const by: Record<string, number> = {};
  let sentOnFirst = 0;
  const r = await sendAll(["a", "b", "c", "d", "e", "f"], async (m, account) => {
    if (account === 0 && sentOnFirst >= 2) throw new Error("550 5.4.5 Daily user sending limit exceeded.");
    if (account === 0) sentOnFirst++;
    by[m] = account;
  }, { accounts: 2, workers: 2 });
  assert.ok(r.every((x) => x.status === "sent"));
  assert.equal(Object.values(by).filter((a) => a === 0).length, 2);
  assert.equal(Object.values(by).filter((a) => a === 1).length, 4);
});

test("a wrong app password moves to the next account; with none left, the rest fail without trying", async () => {
  let tries = 0;
  const r = await sendAll(["a", "b", "c"], async () => { tries++; throw new Error("Invalid login: 535-5.7.8 Username and Password not accepted"); }, { accounts: 2, workers: 1 });
  assert.deepEqual(r.map((x) => x.status), ["failed", "failed", "failed"]);
  assert.equal(tries, 2); // once per account, then nothing more
  assert.match(r[2].error!, /account 1: .*535.*; account 2: .*535/);
});

test("emails not started within the time budget fail with a message to send them again", async () => {
  let t = 0;
  const r = await sendAll([1, 2, 3, 4], async () => { t += 60; }, { workers: 1, budgetMs: 100, now: () => t });
  assert.deepEqual(r.map((x) => x.status), ["sent", "sent", "failed", "failed"]);
  assert.match(r[3].error!, /ran out of time/);
});

test("each result is reported as it comes, failures and emails out of time included", async () => {
  const seen: string[] = [];
  let t = 0;
  await sendAll(["a", "bad", "late"], async (m) => { t += 10; if (m === "bad") throw new Error("550 5.1.1 no such user"); },
    { workers: 1, budgetMs: 15, now: () => t, each: async (m, r) => { seen.push(`${m} ${r.status}`); } });
  assert.deepEqual(seen, ["a sent", "bad failed", "late failed"]);
});
