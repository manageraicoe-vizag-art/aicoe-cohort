// Scheduled: emails the reminder for every published live session that starts within the next 24 hours and
// has not had one yet. Called every hour by a Supabase cron job (see README, "Automatic reminders") with the
// CRON_SECRET in the x-cron-secret header; anyone else gets 401. Admins can still send reminders by hand.
import { audit, db, getSettings, json } from "../_shared/common.ts";
import { emails, sendBatch } from "../_shared/email.ts";
import { dueForReminder } from "../_shared/sessions.ts";

const WINDOW_HOURS = Number(Deno.env.get("REMINDER_WINDOW_HOURS") ?? 24);

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json(req, { ok: false, error: "Not allowed." }, 401);

  const now = Date.now();
  const { data: sessions, error } = await db.from("sessions").select("*")
    .eq("kind", "live").eq("published", true).is("reminded_at", null)
    .gt("starts_at", new Date(now).toISOString()).lte("starts_at", new Date(now + WINDOW_HOURS * 3600000).toISOString());
  if (error) return json(req, { ok: false, error: error.message }, 500);

  const due = dueForReminder(sessions ?? [], now, WINDOW_HOURS);
  if (!due.length) return json(req, { ok: true, sessions: 0 });
  const s = await getSettings();
  const report = [];
  for (const se of due) {
    const { data: c } = await db.from("cohorts").select("*").eq("id", se.cohort_id).single();
    if (!c || ["draft", "completed", "archived"].includes(c.status)) continue;
    // claim the session first, so two overlapping runs can't send the reminder twice
    const { data: claimed } = await db.from("sessions").update({ reminded_at: new Date().toISOString() })
      .eq("id", se.id).is("reminded_at", null).select("id");
    if (!claimed?.length) continue;
    const { data: people } = await db.from("students").select("id, name, email, college_id")
      .eq("cohort_id", c.id).neq("status", "withdrawn");
    const res = await sendBatch((people ?? []).map((st) => {
      const m = emails.sessionReminder(st, se, c, s);
      return { kind: "session_reminder", to: st.email, subject: m.subject, text: m.text, who: { student_id: st.id, college_id: st.college_id, cohort_id: c.id } };
    }));
    const r = { session: se.id, title: se.title, sent: res.filter((x) => x === "sent").length, failed: res.filter((x) => x !== "sent").length };
    await audit("cron", "session_reminder", se.id, r);
    report.push(r);
  }
  return json(req, { ok: true, sessions: report.length, report });
});
