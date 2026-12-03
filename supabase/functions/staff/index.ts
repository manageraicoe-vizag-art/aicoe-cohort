// Signed-in staff only. Every change in the admin UI comes through here, so the role is checked on the
// server, the change is written to the audit log, and the right email goes out.
import { audit, db, getCohort, getSettings, safeText, serve, str, UserError } from "../_shared/common.ts";
import { emails, sendBatch, sendEmail } from "../_shared/email.ts";
import { matchAttendance, missingSessions, weeklySessions } from "../_shared/sessions.ts";
import { isEmail, multiline } from "../_shared/text.ts";
import * as check from "../_shared/validate.ts";

const KEY_ROLE = "Infra and testing";
type Staff = { email: string; role: "admin" | "coordinator"; college_id: string | null };

async function whoIs(req: Request): Promise<Staff> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = await db.auth.getUser(jwt);
  const email = data.user?.email?.toLowerCase();
  if (!email) throw new UserError("Please sign in again.");
  const { data: staff } = await db.from("staff").select("email, role, college_id").eq("email", email).maybeSingle();
  if (!staff) throw new UserError("This email is not on the staff list.");
  return staff as Staff;
}

const adminOnly = (me: Staff) => { if (me.role !== "admin") throw new UserError("Only RTIH admins can do this."); };
const ownCollege = (me: Staff, college: string) => {
  if (me.role !== "admin" && me.college_id !== college) throw new UserError("That student is not in your college.");
};

async function student(id: string) {
  const { data } = await db.from("students").select("*").eq("id", str(id, 40)).maybeSingle();
  if (!data) throw new UserError("Student not found.");
  return data;
}

async function session(id: string) {
  const { data } = await db.from("sessions").select("*").eq("id", str(id, 40)).maybeSingle();
  if (!data) throw new UserError("Session not found.");
  return data;
}

/** Everyone registered for a cohort and not withdrawn. */
async function participants(cohort: string) {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("students").select("id, name, email, github, college_id, status")
      .eq("cohort_id", cohort).neq("status", "withdrawn").order("created_at").range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

/** The same email to every participant of a cohort, one message each. */
async function emailCohort(c: any, kind: string, make: (st: any) => { subject: string; text: string }) {
  const people = await participants(c.id);
  const res = await sendBatch(people.map((st) => {
    const m = make(st);
    return { kind, to: st.email, subject: m.subject, text: m.text, who: { student_id: st.id, college_id: st.college_id, cohort_id: c.id } };
  }));
  return { emails_sent: res.filter((x) => x === "sent").length, emails_failed: res.filter((x) => x !== "sent").length };
}

/** Team emails for the given teams; `only` picks which members still need one. */
async function emailTeams(teams: any[], college: string, c: any, s: any, only: (m: any, t: any) => boolean = () => true) {
  if (!teams.length) return { emails_sent: 0, emails_failed: 0 };
  const { data: members } = await db.from("students").select("*").in("team_id", teams.map((t) => t.id));
  const items: Parameters<typeof sendBatch>[0] = [];
  for (const t of teams) {
    const ms = (members ?? []).filter((m) => m.team_id === t.id);
    const holder = ms.find((m) => m.team_role === KEY_ROLE) ?? ms[0];
    for (const m of ms) {
      if (!only(m, t)) continue;
      const e = emails.team(m, t, ms, holder, c, s);
      items.push({ kind: "team", to: m.email, subject: e.subject, text: e.text, who: { student_id: m.id, team_id: t.id, college_id: college, cohort_id: c.id } });
    }
  }
  const res = await sendBatch(items);
  return { emails_sent: res.filter((x) => x === "sent").length, emails_failed: res.filter((x) => x !== "sent").length };
}

serve(async (req, b) => {
  const me = await whoIs(req);
  const s = await getSettings();
  const a = str(b.action, 40);

  // ------------------------------------------------ students
  if (a === "withdraw") {
    const st = await student(b.student_id);
    ownCollege(me, st.college_id);
    if (st.team_id) {
      const { data: t } = await db.from("teams").select("status").eq("id", st.team_id).single();
      if (t?.status === "published") throw new UserError("This student is in a published team. Ask an RTIH admin.");
    }
    await db.from("students").update({ status: "withdrawn", team_id: null, team_role: null }).eq("id", st.id);
    await audit(me.email, "withdrawn", st.reference, { reason: safeText(str(b.reason, 300)), cohort: st.cohort_id });
    return { status: "withdrawn" };
  }

  if (a === "resend") {
    const st = await student(b.student_id);
    ownCollege(me, st.college_id);
    if (st.status === "withdrawn") throw new UserError("This student has withdrawn.");
    const [{ data: col }, c] = await Promise.all([db.from("colleges").select("*").eq("id", st.college_id).single(), getCohort(st.cohort_id)]);
    const m = emails.welcome(st, col, c, s);
    const status = await sendEmail("resend_welcome", st.email, m.subject, m.text, { student_id: st.id, college_id: st.college_id, cohort_id: c.id });
    await audit(me.email, "email_resent", st.reference);
    return { email: status };
  }

  // ------------------------------------------------ teams (admins), per cohort and college
  if (a === "save_teams") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const college = str(b.college_id, 40);
    const teams = Array.isArray(b.teams) ? b.teams : [];
    const { data: n, error } = await db.rpc("app_save_teams", { p_cohort: c.id, p_college: college, p_teams: teams });
    if (error) {
      if (error.code === "23505") throw new UserError("A team name is already used in this cohort. Generate again or rename.");
      if (error.code === "P0001") throw new UserError(error.message);
      throw error;
    }
    await audit(me.email, "teams_saved", `${c.id}/${college}`, { teams: n });
    return { teams: n };
  }

  if (a === "publish_teams") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const college = str(b.college_id, 40);
    const { data: drafts } = await db.from("teams").select("id, name").eq("cohort_id", c.id).eq("college_id", college).eq("status", "draft");
    if (!drafts?.length) throw new UserError("No draft teams to publish. Generate and save teams first.");
    const { data: dm } = await db.from("students").select("team_id").in("team_id", drafts.map((t) => t.id));
    const small = drafts.filter((t) => (dm ?? []).filter((m) => m.team_id === t.id).length < 2);
    if (small.length) throw new UserError(`These teams have fewer than 2 members: ${small.map((t) => t.name).join(", ")}`);
    // Claim the drafts first, so a second click or a parallel save can't email anyone twice or lose teams.
    const { data: teams } = await db.from("teams").update({ status: "published", published_at: new Date().toISOString() })
      .eq("cohort_id", c.id).eq("college_id", college).eq("status", "draft").select("*");
    if (!teams?.length) throw new UserError("These teams were just published by someone else. Reload.");
    const r = await emailTeams(teams, college, c, s);
    await audit(me.email, "teams_published", `${c.id}/${college}`, { teams: teams.length, ...r });
    return { teams: teams.length, ...r };
  }

  if (a === "resend_team_emails") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const college = str(b.college_id, 40);
    const { data: teams } = await db.from("teams").select("*").eq("cohort_id", c.id).eq("college_id", college).eq("status", "published");
    const { data: sentLog } = await db.from("email_log").select("student_id, team_id").eq("college_id", college).eq("kind", "team").eq("status", "sent");
    const done = new Set((sentLog ?? []).map((l) => `${l.student_id}|${l.team_id}`));
    const r = await emailTeams(teams ?? [], college, c, s, (m, t) => !done.has(`${m.id}|${t.id}`));
    await audit(me.email, "team_emails_resent", `${c.id}/${college}`, r);
    return r;
  }

  if (a === "set_key") {
    adminOnly(me);
    const key = str(b.key, 300);
    if (!/^sk-[A-Za-z0-9_\-]{20,}$/.test(key)) throw new UserError("That doesn't look like an OpenAI API key (it should start with sk-).");
    const { data: t } = await db.from("teams").select("id, name, status").eq("id", str(b.team_id, 40)).maybeSingle();
    if (!t) throw new UserError("Team not found.");
    if (t.status !== "published") throw new UserError("Publish the teams before adding keys.");
    const { error } = await db.rpc("app_store_team_key", { p_team: t.id, p_key: key });
    if (error) throw error;
    await audit(me.email, "key_saved", t.name, { last4: key.slice(-4) });
    return { last4: key.slice(-4) };
  }

  if (a === "send_keys") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const college = str(b.college_id, 40);
    const { data: teams } = await db.from("teams").select("*").eq("cohort_id", c.id).eq("college_id", college).eq("status", "published")
      .is("key_sent_at", null).not("key_secret_id", "is", null);
    let sent = 0;
    const failed: string[] = [];
    for (const t of teams ?? []) {
      const { data: ms } = await db.from("students").select("*").eq("team_id", t.id);
      const holder = (ms ?? []).find((m) => m.team_role === KEY_ROLE) ?? (ms ?? [])[0];
      const { data: key } = await db.rpc("app_get_team_key", { p_team: t.id });
      if (!holder || !key) { failed.push(t.name); continue; }
      const e = emails.key(holder, t, key as string, c, s);
      const st = await sendEmail("api_key", holder.email, e.subject, e.text, { student_id: holder.id, team_id: t.id, college_id: college, cohort_id: c.id });
      if (st === "sent") {
        sent++;
        await db.from("teams").update({ key_sent_at: new Date().toISOString() }).eq("id", t.id);
      } else failed.push(t.name);
    }
    const { count: missing } = await db.from("teams").select("id", { count: "exact", head: true })
      .eq("cohort_id", c.id).eq("college_id", college).eq("status", "published").is("key_secret_id", null);
    await audit(me.email, "keys_sent", `${c.id}/${college}`, { sent, failed });
    return { sent, failed, teams_without_key: missing ?? 0 };
  }

  if (a === "delete_keys") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const college = str(b.college_id, 40);
    const { data: n } = await db.rpc("app_delete_team_keys", { p_cohort: c.id, p_college: college });
    await audit(me.email, "keys_deleted", `${c.id}/${college}`, { keys: n });
    return { deleted: n };
  }

  // ------------------------------------------------ cohorts (admins)
  if (a === "save_cohort") {
    adminOnly(me);
    const row = check.cohort(b.cohort ?? {});
    const isNew = b.is_new === true;
    if (isNew) {
      const { data: exists } = await db.from("cohorts").select("id").eq("id", row.id).maybeSingle();
      if (exists) throw new UserError(`A cohort with the id ${row.id} already exists.`);
    }
    const { error } = await db.from("cohorts").upsert(row);
    if (error) throw error;
    await audit(me.email, isNew ? "cohort_created" : "cohort_saved", row.id, { status: row.status });
    return { id: row.id };
  }

  if (a === "set_cohort_status") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const status = str(b.status, 20);
    if (!(check.COHORT_STATUSES as readonly string[]).includes(status)) throw new UserError("Unknown status.");
    if (status === "open" && !c.starts_on) throw new UserError("Set a start date before opening registration.");
    await db.from("cohorts").update({ status }).eq("id", c.id);
    await audit(me.email, "cohort_status", c.id, { from: c.status, to: status });
    return { status };
  }

  // ------------------------------------------------ sessions and recordings (admins)
  if (a === "save_session") {
    adminOnly(me);
    const row = check.session(b.session ?? {});
    await getCohort(row.cohort_id);
    const id = str(b.session?.id, 40);
    if (id) {
      const old = await session(id);
      if (old.cohort_id !== row.cohort_id) throw new UserError("A session can't move to another cohort.");
      const { error } = await db.from("sessions").update(row).eq("id", id);
      if (error) throw error;
      await audit(me.email, "session_saved", id, { title: row.title });
      return { id };
    }
    const { data, error } = await db.from("sessions").insert(row).select("id").single();
    if (error) throw error;
    await audit(me.email, "session_added", data.id, { title: row.title, cohort: row.cohort_id });
    return { id: data.id };
  }

  if (a === "delete_session") {
    adminOnly(me);
    const se = await session(b.session_id);
    const { count } = await db.from("attendance").select("student_id", { count: "exact", head: true }).eq("session_id", se.id);
    if (count && b.force !== true) throw new UserError(`${count} students are marked as attending this session. Delete it anyway?`);
    await db.from("sessions").delete().eq("id", se.id);
    await audit(me.email, "session_deleted", se.id, { title: se.title, attendance: count ?? 0 });
    return {};
  }

  if (a === "plan_sessions") {
    // One live session a week from the outline, skipping weeks that already have one. Saved unpublished.
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    if (!c.starts_on) throw new UserError("Set the cohort's start date first.");
    let planned;
    try {
      planned = weeklySessions({ starts_on: c.starts_on, ends_on: c.ends_on, weekday: str(b.weekday, 10) || "sunday",
        time: str(b.time, 5) || "11:00", duration_min: Number(b.duration_min) || 60, outline: c.outline ?? [] });
    } catch (e) {
      throw new UserError((e as Error).message);
    }
    const { data: existing } = await db.from("sessions").select("week, starts_at").eq("cohort_id", c.id);
    const add = missingSessions(planned, existing ?? []);
    if (add.length) {
      const { error } = await db.from("sessions").insert(add.map((p) => ({ ...p, cohort_id: c.id, kind: "live", published: false })));
      if (error) throw error;
    }
    await audit(me.email, "sessions_planned", c.id, { added: add.length });
    return { added: add.length, skipped: planned.length - add.length };
  }

  if (a === "publish_sessions") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const ids = (Array.isArray(b.session_ids) ? b.session_ids : []).map((x: unknown) => str(x, 40)).filter(Boolean);
    let q = db.from("sessions").update({ published: b.published !== false }).eq("cohort_id", c.id);
    if (ids.length) q = q.in("id", ids);
    const { data, error } = await q.select("id");
    if (error) throw error;
    await audit(me.email, b.published === false ? "sessions_unpublished" : "sessions_published", c.id, { sessions: data?.length ?? 0 });
    return { sessions: data?.length ?? 0 };
  }

  if (a === "remind_session") {
    adminOnly(me);
    const se = await session(b.session_id);
    if (!se.published) throw new UserError("Publish the session before sending a reminder.");
    if (se.kind !== "live" || !se.starts_at) throw new UserError("Only live sessions get reminders.");
    if (Date.parse(se.starts_at) < Date.now()) throw new UserError("This session has already started.");
    if (se.reminded_at && b.again !== true) throw new UserError("A reminder was already sent for this session. Send it again?");
    const c = await getCohort(se.cohort_id);
    const r = await emailCohort(c, "session_reminder", (st) => emails.sessionReminder(st, se, c, s));
    await db.from("sessions").update({ reminded_at: new Date().toISOString() }).eq("id", se.id);
    await audit(me.email, "session_reminder", se.id, r);
    return r;
  }

  if (a === "announce_recording") {
    adminOnly(me);
    const se = await session(b.session_id);
    if (!se.published) throw new UserError("Publish the session first.");
    if (!se.recording_url) throw new UserError("Add the recording link first.");
    const c = await getCohort(se.cohort_id);
    const r = await emailCohort(c, "recording", (st) => emails.recording(st, se, c, s));
    await audit(me.email, "recording_announced", se.id, r);
    return r;
  }

  // ------------------------------------------------ attendance (admins)
  if (a === "match_attendance" || a === "save_attendance") {
    adminOnly(me);
    const se = await session(b.session_id);
    const people = await participants(se.cohort_id);
    const m = matchAttendance(multiline(b.pasted, 200000), people);
    if (a === "match_attendance") {
      const names = new Map(people.map((p) => [p.id, p.name]));
      return { matched: m.matched.map((x) => ({ ...x, name: names.get(x.id) })), unmatched: m.unmatched, ambiguous: m.ambiguous };
    }
    const extra = (Array.isArray(b.student_ids) ? b.student_ids : []).map((x: unknown) => str(x, 40)).filter(Boolean);
    const ids = [...new Set([...m.matched.map((x) => x.id), ...extra])];
    if (!ids.length) throw new UserError("Nobody on the list matched a registered student.");
    const { data: n, error } = await db.rpc("app_mark_attendance", { p_session: se.id, p_students: ids, p_by: me.email, p_source: "import" });
    if (error) throw error;
    await audit(me.email, "attendance_marked", se.id, { added: n, matched: ids.length, unmatched: m.unmatched.length });
    return { added: n, matched: ids.length, unmatched: m.unmatched.length };
  }

  if (a === "set_attendance") {
    adminOnly(me);
    const se = await session(b.session_id);
    const st = await student(b.student_id);
    if (st.cohort_id !== se.cohort_id) throw new UserError("That student is not in this session's cohort.");
    if (b.present === false) {
      await db.from("attendance").delete().eq("session_id", se.id).eq("student_id", st.id);
    } else {
      const { error } = await db.rpc("app_mark_attendance", { p_session: se.id, p_students: [st.id], p_by: me.email, p_source: "staff" });
      if (error) throw error;
    }
    await audit(me.email, b.present === false ? "attendance_removed" : "attendance_added", se.id, { student: st.reference });
    return {};
  }

  // ------------------------------------------------ announcements (admins)
  if (a === "post_announcement") {
    adminOnly(me);
    const row = check.announcement(b.announcement ?? {});
    const c = await getCohort(row.cohort_id);
    const { data, error } = await db.from("announcements").insert({ ...row, created_by: me.email }).select("*").single();
    if (error) throw error;
    let r = { emails_sent: 0, emails_failed: 0 };
    if (b.email === true) {
      r = await emailCohort(c, "announcement", (st) => emails.announcement(st, data, c, s));
      await db.from("announcements").update({ emailed_at: new Date().toISOString() }).eq("id", data.id);
    }
    await audit(me.email, "announcement_posted", c.id, { title: row.title, ...r });
    return { id: data.id, ...r };
  }

  if (a === "delete_announcement") {
    adminOnly(me);
    const id = str(b.announcement_id, 40);
    const { data } = await db.from("announcements").delete().eq("id", id).select("title, cohort_id").maybeSingle();
    if (!data) throw new UserError("Announcement not found.");
    await audit(me.email, "announcement_deleted", data.cohort_id, { title: data.title });
    return {};
  }

  // ------------------------------------------------ setup (admins)
  if (a === "save_college") {
    adminOnly(me);
    const c = b.college ?? {};
    const row = {
      id: str(c.id, 30).toLowerCase(), name: str(c.name, 120), seat_limit: Number(c.seat_limit) > 0 ? Number(c.seat_limit) : null,
      active: c.active !== false,
    };
    if (!/^[a-z0-9-]{2,30}$/.test(row.id)) throw new UserError("College id: 2 to 30 lowercase letters, digits or hyphens.");
    if (!row.name) throw new UserError("College name is required.");
    const { error } = await db.from("colleges").upsert(row);
    if (error) throw error;
    await audit(me.email, "college_saved", row.id, row);
    return { id: row.id };
  }

  if (a === "add_staff") {
    adminOnly(me);
    const row = {
      email: str(b.email, 120).toLowerCase(), name: str(b.name, 80) || null,
      role: b.role === "admin" ? "admin" : "coordinator", college_id: b.role === "admin" ? null : str(b.college_id, 40),
    };
    if (!isEmail(row.email)) throw new UserError("Enter a valid email.");
    if (row.role === "coordinator" && !row.college_id) throw new UserError("Choose the coordinator's college.");
    const { error } = await db.from("staff").upsert(row);
    if (error) throw error;
    await audit(me.email, "staff_added", row.email, row);
    return { email: row.email };
  }

  if (a === "remove_staff") {
    adminOnly(me);
    const email = str(b.email, 120).toLowerCase();
    if (email === me.email) throw new UserError("You can't remove yourself.");
    await db.from("staff").delete().eq("email", email);
    await audit(me.email, "staff_removed", email);
    return { email };
  }

  if (a === "save_settings") {
    // What every cohort shares. Dates, links and registration are set per cohort.
    adminOnly(me);
    const x = b.settings ?? {};
    const contact = str(x.contact, 120);
    if (contact && !isEmail(contact)) throw new UserError("Contact: enter a valid email.");
    const row = {
      contact: contact || s.contact,
      site_url: str(x.site_url, 200).replace(/\/$/, "") || null,
      retention_days: Number(x.retention_days) > 0 ? Math.min(3650, Math.floor(Number(x.retention_days))) : s.retention_days,
      updated_at: new Date().toISOString(),
    };
    await db.from("settings").update(row).eq("id", 1);
    await audit(me.email, "settings_saved", null, row);
    return {};
  }

  throw new UserError("Unknown action.");
});
