// Scheduled, every hour, by a Supabase cron job (see README, "Automatic reminders") with the CRON_SECRET in the
// x-cron-secret header; anyone else gets 401. Admins can still send each of these by hand. It sends:
//   * live sessions: the reminder for every published live session that starts within the next 24 hours and
//     has not had one yet;
//   * team setup: from 10 am IST, 5, 3 and 1 days before a cohort starts, a reminder to every team that is not
//     ready for week 1 (at most one a day per team);
//   * weekly calls: from 10 am IST on the 6th day of each cohort week, a reminder to every team with no
//     screenshot for that week (once per team per week);
//   * weekly feedback: each team's feedback from the scoring job, once it is released (once per team per week).
import { audit, db, getSettings, json } from "../_shared/common.ts";
import { emails, sendBatch } from "../_shared/email.ts";
import { notifySelected, remindCheckins, remindSetup, sendFeedback } from "../_shared/notify.ts";
import { dueForReminder } from "../_shared/sessions.ts";
import { checkinReminderWeek, setupReminderDay } from "../_shared/setup.ts";

const WINDOW_HOURS = Number(Deno.env.get("REMINDER_WINDOW_HOURS") ?? 24);

async function sessionReminders(now: number) {
  const { data: sessions, error } = await db.from("sessions").select("*")
    .eq("kind", "live").eq("published", true).is("reminded_at", null)
    .gt("starts_at", new Date(now).toISOString()).lte("starts_at", new Date(now + WINDOW_HOURS * 3600000).toISOString());
  if (error) throw error;
  const due = dueForReminder(sessions ?? [], now, WINDOW_HOURS);
  if (!due.length) return [];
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
  return report;
}

async function teamReminders(now: number) {
  const { data: cohorts, error } = await db.from("cohorts").select("*").in("status", ["open", "running"]).not("starts_on", "is", null);
  if (error) throw error;
  const report = [];
  for (const c of cohorts ?? []) {
    const setupDay = setupReminderDay(c);
    const week = checkinReminderWeek(c);
    if (!setupDay && !week) continue;
    const { data: teams } = await db.from("teams").select("*").eq("cohort_id", c.id).eq("status", "published");
    if (!teams?.length) continue;
    if (setupDay) {
      const r = await remindSetup(teams, { claimBefore: new Date(now - 20 * 3600000).toISOString() });
      if (r.teams) { await audit("cron", "setup_reminder", c.id, r); report.push({ cohort: c.id, kind: "setup", ...r }); }
    }
    if (week) {
      const r = await remindCheckins(teams, week, { once: true });
      if (r.teams) { await audit("cron", "checkin_reminder", c.id, { week, ...r }); report.push({ cohort: c.id, kind: "checkin", week, ...r }); }
    }
  }
  return report;
}

/** Weekly feedback the scoring job (or staff) released and nobody has emailed yet. */
async function feedbackEmails() {
  const { data, error } = await db.from("team_weeks").select("team_id, week, cohort_id")
    .not("released_at", "is", null).is("emailed_at", null).limit(200);
  if (error) throw error;
  if (!data?.length) return [];
  const r = await sendFeedback(data);
  if (r.teams) await audit("cron", "weekly_feedback", null, r);
  return r.teams ? [{ kind: "feedback", ...r }] : [];
}

/** Teams the scoring job selected (or staff did) that nobody has emailed yet: "you're presenting at RTIH". */
async function selectionEmails() {
  const { data, error } = await db.from("team_judging").select("team_id")
    .eq("selected", true).is("selected_emailed_at", null).limit(200);
  if (error) throw error;
  if (!data?.length) return [];
  const r = await notifySelected(data.map((x) => x.team_id));
  if (r.teams) await audit("cron", "selection_emails", null, r);
  return r.teams ? [{ kind: "selected", ...r }] : [];
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json(req, { ok: false, error: "Not allowed." }, 401);
  const now = Date.now();
  try {
    const sessions = await sessionReminders(now);
    const teams = await teamReminders(now);
    const feedback = await feedbackEmails();
    const selected = await selectionEmails();
    return json(req, { ok: true, sessions: sessions.length, report: [...sessions, ...teams, ...feedback, ...selected] });
  } catch (e) {
    console.error(e);
    return json(req, { ok: false, error: (e as Error).message }, 500);
  }
});
