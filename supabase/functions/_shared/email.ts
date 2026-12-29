// Sending email. With SMTP_HOST set, through SMTP: RTIH's Google Workspace accounts (smtp.gmail.com, free, about
// 2,000 emails a day each; see README "Email"). Otherwise through Resend's API when RESEND_API_KEY is set. With
// neither, nothing is sent and each email is logged as skipped. The text of each email is in templates.ts; each is
// sent with an HTML version built from that text (html.ts), and the text as the fallback.
// @deno-types="npm:@types/nodemailer@6"
import nodemailer from "npm:nodemailer@6";
import { db } from "./common.ts";
import { emailHtml } from "./html.ts";
import { type Result, sendAll, smtpConfig } from "./mailer.ts";

type Who = { student_id?: string | null; team_id?: string | null; college_id?: string | null; cohort_id?: string | null };
type Item = { kind: string; to: string; subject: string; text: string; who?: Who };
type Each = (item: Item, r: Result) => Promise<void>;

const env = (k: string) => Deno.env.get(k) || undefined; // a secret set to "" counts as not set
const NAME = () => env("MAIL_FROM_NAME") ?? "RTIH AI CoE";
const html = (m: Item) => emailHtml(m.subject, m.text, env("SITE_URL"));

/** The HTML version an email is sent with, for the preview in the admin page. */
export const previewHtml = (subject: string, text: string) => emailHtml(subject, text, env("SITE_URL"));

/** Which service sends email now, for the admin page. */
export const emailService = (): "smtp" | "resend" | null => (smtpConfig(env) ? "smtp" : env("RESEND_API_KEY") ? "resend" : null);

async function viaSmtp(items: Item[], each?: Each): Promise<Result[]> {
  const cfg = smtpConfig(env)!;
  const replyTo = env("MAIL_REPLY_TO");
  const pool = items.length > 1;
  // One transport per account, opened when first needed. Gmail sends from the signed-in account (it would rewrite
  // any other From), so the From is that account with RTIH's name.
  type Transport = { sendMail(m: nodemailer.SendMailOptions): Promise<unknown>; close(): void };
  const transports: (Transport | null)[] = cfg.accounts.map(() => null);
  const transport = (a: number) => {
    const base = {
      host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.accounts[a],
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    };
    // many emails: a few connections kept open; one email: a single connection
    return transports[a] ??= pool
      ? nodemailer.createTransport({ ...base, pool: true, maxConnections: 3, maxMessages: 100 })
      : nodemailer.createTransport(base);
  };
  try {
    return await sendAll(items, async (m, a) => {
      await transport(a).sendMail({ from: { name: NAME(), address: cfg.accounts[a].user }, to: m.to, replyTo, subject: m.subject, text: m.text, html: html(m) });
    }, { accounts: cfg.accounts.length, workers: pool ? 3 : 1, each });
  } finally {
    for (const t of transports) t?.close();
  }
}

/** Resend: one request per 100 emails (its batch endpoint); every email in a request gets that request's result. */
async function viaResend(items: Item[], key: string, each?: Each): Promise<Result[]> {
  const from = env("MAIL_FROM") ?? `${NAME()} <no-reply@rtih.co.in>`;
  const reply_to = env("MAIL_REPLY_TO");
  const out: Result[] = [];
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    let r: Result;
    try {
      const one = chunk.length === 1;
      const body = chunk.map((m) => ({ from, to: [m.to], subject: m.subject, text: m.text, html: html(m), reply_to }));
      const res = await fetch(`https://api.resend.com/emails${one ? "" : "/batch"}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(one ? body[0] : body),
      });
      r = res.ok ? { status: "sent", error: null } : { status: "failed", error: `${res.status}: ${(await res.text()).slice(0, 300)}` };
    } catch (e) {
      r = { status: "failed", error: String(e).slice(0, 300) };
    }
    out.push(...chunk.map(() => r));
    if (each) for (const m of chunk) await each(m, r);
    if (i + 100 < items.length) await new Promise((res) => setTimeout(res, 600)); // stay under the rate limit
  }
  return out;
}

const logRow = (m: Item, r: Result, batch: string | null = null) => ({
  kind: m.kind, to_email: m.to, status: r.status, error: r.error,
  student_id: m.who?.student_id ?? null, team_id: m.who?.team_id ?? null, college_id: m.who?.college_id ?? null,
  cohort_id: m.who?.cohort_id ?? null, batch_id: batch,
});
async function log(rows: ReturnType<typeof logRow>[]) {
  const { error } = await db.from("email_log").insert(rows);
  if (error) console.error("email_log insert failed", error.message);
}

/**
 * Send the emails and log each one. Never log the body: key emails contain secrets. With a batch id, each email is
 * logged under it as soon as it has gone out (the admin page follows the send by it); otherwise all are at the end.
 */
export async function deliver(items: Item[], batch?: string): Promise<Result[]> {
  if (!items.length) return [];
  const key = env("RESEND_API_KEY");
  const each: Each | undefined = batch ? (m, r) => log([logRow(m, r, batch)]) : undefined;
  if (!smtpConfig(env) && !key) {
    const r: Result = { status: "skipped", error: "No email service set up: set SMTP_HOST, SMTP_USER and SMTP_PASS (see README)" };
    await log(items.map((m) => logRow(m, r, batch)));
    return items.map(() => r);
  }
  const results = smtpConfig(env) ? await viaSmtp(items, each) : await viaResend(items, key!, each);
  if (!batch) {
    const rows = items.map((m, i) => logRow(m, results[i]));
    for (let i = 0; i < rows.length; i += 500) await log(rows.slice(i, i + 500));
  }
  return results;
}

export async function sendEmail(kind: string, to: string, subject: string, text: string, who: Who = {}) {
  return (await deliver([{ kind, to, subject, text, who }]))[0].status;
}

/** Send many emails, logging each one. One status per email, in order. */
export async function sendBatch(items: Item[], batch?: string) {
  return (await deliver(items, batch)).map((r) => r.status);
}

export { emails } from "./templates.ts";
