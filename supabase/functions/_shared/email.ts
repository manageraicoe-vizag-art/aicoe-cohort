// Sending email (Resend). The text of each email is in templates.ts.
import { db } from "./common.ts";

type Who = { student_id?: string | null; team_id?: string | null; college_id?: string | null; cohort_id?: string | null };

export async function sendEmail(kind: string, to: string, subject: string, text: string, who: Who = {}) {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("MAIL_FROM") ?? "RTIH AI CoE <no-reply@rtih.co.in>";
  const replyTo = Deno.env.get("MAIL_REPLY_TO") ?? undefined;
  let status: "sent" | "failed" | "skipped" = "skipped";
  let error: string | null = key ? null : "RESEND_API_KEY not set";
  if (key) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, text, reply_to: replyTo }),
      });
      if (r.ok) status = "sent";
      else {
        status = "failed";
        error = `${r.status}: ${(await r.text()).slice(0, 300)}`;
      }
    } catch (e) {
      status = "failed";
      error = String(e).slice(0, 300);
    }
  }
  // Never log the body: key emails contain secrets.
  await db.from("email_log").insert({
    kind, to_email: to, status, error,
    student_id: who.student_id ?? null, team_id: who.team_id ?? null, college_id: who.college_id ?? null,
    cohort_id: who.cohort_id ?? null,
  });
  return status;
}

/** Send many emails through Resend's batch endpoint (up to 100 per request), logging each one. */
export async function sendBatch(items: { kind: string; to: string; subject: string; text: string; who?: Who }[]) {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("MAIL_FROM") ?? "RTIH AI CoE <no-reply@rtih.co.in>";
  const replyTo = Deno.env.get("MAIL_REPLY_TO") ?? undefined;
  const results: ("sent" | "failed" | "skipped")[] = [];
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    let status: "sent" | "failed" | "skipped" = "skipped";
    let error: string | null = key ? null : "RESEND_API_KEY not set";
    if (key) {
      try {
        const r = await fetch("https://api.resend.com/emails/batch", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify(chunk.map((m) => ({ from, to: [m.to], subject: m.subject, text: m.text, reply_to: replyTo }))),
        });
        status = r.ok ? "sent" : "failed";
        if (!r.ok) error = `${r.status}: ${(await r.text()).slice(0, 300)}`;
      } catch (e) {
        status = "failed";
        error = String(e).slice(0, 300);
      }
      if (i + 100 < items.length) await new Promise((res) => setTimeout(res, 600)); // stay under the rate limit
    }
    await db.from("email_log").insert(chunk.map((m) => ({
      kind: m.kind, to_email: m.to, status, error,
      student_id: m.who?.student_id ?? null, team_id: m.who?.team_id ?? null, college_id: m.who?.college_id ?? null,
      cohort_id: m.who?.cohort_id ?? null,
    })));
    results.push(...chunk.map(() => status));
  }
  return results;
}

export { emails } from "./templates.ts";
