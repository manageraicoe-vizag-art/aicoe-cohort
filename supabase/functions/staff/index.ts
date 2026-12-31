// Signed-in staff only. Every change in the admin UI comes through here, so the role is checked on the
// server, the change is written to the audit log, and the right email goes out.
import { audit, db, getCohort, getSettings, safeText, serve, str, UserError } from "../_shared/common.ts";
import { checkRepo, recheckKey, submitKey } from "../_shared/checks.ts";
import { deliver, emails, emailService, previewHtml, sendBatch, sendEmail } from "../_shared/email.ts";
import { notifyLeaderChanged, notifySelected, notifyWithdrawn, remindCheckins, remindSetup, sendFeedback } from "../_shared/notify.ts";
import { DELIVERY, override, panelMarks, parseDeliverables, scoringSettings } from "../_shared/scoring.ts";
import { matchAttendance, missingSessions, weeklySessions } from "../_shared/sessions.ts";
import { checkinWeeks, KEY_ROLE } from "../_shared/setup.ts";
import { collegeKey, GITHUB_RE, githubUser, isEmail, multiline } from "../_shared/text.ts";
import * as check from "../_shared/validate.ts";
// Supabase's runtime: keeps the function running for work that carries on after the answer has gone out.
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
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

async function publishedTeam(id: unknown) {
  const { data } = await db.from("teams").select("*").eq("id", str(id, 40)).maybeSingle();
  if (!data) throw new UserError("Team not found.");
  if (data.status !== "published") throw new UserError("Publish the teams first.");
  return data;
}

/** The team leader; teams saved before leaders existed fall back to the key holder, then the first member. */
const leaderOf = (t: any, ms: any[]) => ms.find((m) => m.id === t.leader_id) ?? ms.find((m) => m.team_role === KEY_ROLE) ?? ms[0];

async function session(id: string) {
  const { data } = await db.from("sessions").select("*").eq("id", str(id, 40)).maybeSingle();
  if (!data) throw new UserError("Session not found.");
  return data;
}

/** Everyone registered for a cohort and not withdrawn. */
async function participants(cohort: string) {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("students").select("id, reference, name, email, github, college_id, status")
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
    const leader = leaderOf(t, ms);
    for (const m of ms) {
      if (!only(m, t)) continue;
      const e = emails.team(m, t, ms, leader, c, s);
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
    await notifyWithdrawn(st);
    return { status: "withdrawn" };
  }

  // An admin corrects a student's details: only the fields sent change (see app_edit_student). No email is sent.
  if (a === "edit_student") {
    adminOnly(me);
    const st = await student(b.student_id);
    const set = check.studentEdit(b.changes ?? {});
    const name = String(set.name ?? st.name);
    let college = "that college";
    if ("college_id" in set) {
      const { data: cols, error } = await db.from("colleges").select("id, name");
      if (error) throw error;
      let col = (cols ?? []).find((x) => x.id === set.college_id);
      if (!col) throw new UserError("Choose the college from the list.");
      if (col.id === check.OTHER_COLLEGE) {
        // a typed name that is on the list, however it is spelled, is that college
        if (set.college_other && collegeKey(set.college_other) === collegeKey(name)) throw new UserError("That is the student's own name. Enter the name of the college.");
        const typed = check.typedCollege(set.college_other, name);
        const listed = (cols ?? []).find((x) => x.id !== check.OTHER_COLLEGE && collegeKey(x.name) === collegeKey(typed));
        if (listed) col = listed;
        set.college_id = col.id;
        set.college_other = listed ? null : typed;
      }
      college = String(set.college_other ?? col.name);
    }
    const changed = Object.keys(set).filter((k) => set[k] !== st[k]);
    if (!changed.length) return { changed };
    const { error } = await db.rpc("app_edit_student", { p_student: st.id, p_set: Object.fromEntries(changed.map((k) => [k, set[k]])) });
    if (error) {
      if (error.code === "23505" && error.message.includes("students_email_uq")) throw new UserError("Another registration in this cohort already uses that email.");
      if (error.code === "23505" && error.message.includes("students_sid_uq")) {
        throw new UserError(`That student ID is already registered at ${"college_id" in set ? college : "this student's college"} in this cohort.`);
      }
      if (error.code === "23514") throw new UserError("Some details are not valid. Please check them.");
      if (error.code === "P0001") throw new UserError(error.message);
      throw error;
    }
    await audit(me.email, "student_edited", st.reference, Object.fromEntries(changed.map((k) => [k, { from: st[k], to: set[k] }])));
    return { changed };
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

  // The welcome email to every registered student of the cohort (and college) who never got one: the email
  // service wasn't set up yet, or it failed or reached its daily limit when they registered.
  if (a === "resend_welcome_missing") {
    const c = await getCohort(str(b.cohort_id, 40));
    const college = me.role === "admin" ? str(b.college_id, 40) : me.college_id!;
    const got = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("email_log").select("student_id").eq("cohort_id", c.id).eq("status", "sent")
        .in("kind", ["registered", "registered_again", "resend_welcome"]).not("student_id", "is", null).range(from, from + 999);
      if (error) throw error;
      for (const l of data ?? []) got.add(l.student_id);
      if ((data ?? []).length < 1000) break;
    }
    const people = (await participants(c.id)).filter((st) => (!college || st.college_id === college) && !got.has(st.id));
    if (!people.length) return { students: 0, emails_sent: 0, emails_failed: 0 };
    const { data: cols } = await db.from("colleges").select("*");
    const colOf = new Map((cols ?? []).map((x) => [x.id, x]));
    const res = await sendBatch(people.map((st) => {
      const m = emails.welcome(st, colOf.get(st.college_id) ?? { id: st.college_id, name: "your college" }, c, s);
      return { kind: "resend_welcome", to: st.email, subject: m.subject, text: m.text, who: { student_id: st.id, college_id: st.college_id, cohort_id: c.id } };
    }));
    const r = { students: people.length, emails_sent: res.filter((x) => x === "sent").length, emails_failed: res.filter((x) => x !== "sent").length };
    await audit(me.email, "welcome_emails_resent", `${c.id}/${college || "all"}`, r);
    return r;
  }

  // A test email to the signed-in staff member: shows whether email works and, if not, why.
  if (a === "test_email") {
    const [r] = await deliver([{ kind: "test", to: me.email, subject: "RTIH AI CoE: test email",
      text: `This is a test email from the cohort admin page, sent ${new Date().toISOString()}.\n\nIf you can read this, email is working.` }]);
    return { service: emailService(), status: r.status, error: r.error };
  }

  // An email an admin writes, to the students given (all in one cohort): one email each, starting "Hi <first name>,".
  // mode "preview" returns the email as the first of them will get it, "test" sends that one to the admin, and
  // "send" sends them all. Students who have withdrawn are left out, unless the email is to one student only.
  // With `background`, a send to several students answers at once with a batch id and carries on; the admin page
  // follows it in email_log, where each email is logged under that id as it goes out.
  if (a === "send_message") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const msg = check.message(b.message ?? {});
    const ids = Array.isArray(b.student_ids) ? [...new Set(b.student_ids.map((x: unknown) => str(x, 40)))] as string[] : [];
    if (!ids.length) throw new UserError("Choose who to email.");
    if (ids.length > 5000 || ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) throw new UserError("Student not found.");
    const people: any[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from("students").select("id, reference, name, email, college_id, status").eq("cohort_id", c.id).in("id", ids.slice(i, i + 100));
      if (error) throw error;
      people.push(...(data ?? []));
    }
    const to = people.filter((st) => st.status !== "withdrawn" || ids.length === 1).sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
    if (!to.length) throw new UserError("None of these students can be emailed: they have withdrawn or are not in this cohort. Reload the page.");
    const first = emails.message(to[0], msg, c, s);
    if (b.mode === "preview") return { students: to.length, as: to[0].name, subject: first.subject, text: first.text, html: previewHtml(first.subject, first.text) };
    if (b.mode === "test") {
      const [r] = await deliver([{ kind: "message_test", to: me.email, subject: first.subject, text: first.text, who: { cohort_id: c.id } }]);
      return { service: emailService(), status: r.status, error: r.error };
    }
    if (b.mode !== "send") throw new UserError("Unknown action.");
    const send = async (batch?: string) => {
      const res = await sendBatch(to.map((st) => {
        const m = emails.message(st, msg, c, s);
        return { kind: "message", to: st.email, subject: m.subject, text: m.text, who: { student_id: st.id, college_id: st.college_id, cohort_id: c.id } };
      }), batch);
      const failed = to.filter((_, i) => res[i] !== "sent");
      const r = { students: to.length, emails_sent: to.length - failed.length, emails_failed: failed.length };
      await audit(me.email, "message_sent", to.length === 1 ? to[0].reference : c.id, { subject: msg.subject, ...r });
      return { ...r, failed: failed.map((st) => st.id) };
    };
    if (b.background !== true || to.length === 1) return await send();
    const batch = crypto.randomUUID();
    EdgeRuntime.waitUntil(send(batch).catch((e) => console.error("background send failed", batch, e)));
    return { students: to.length, batch, student_ids: to.map((st) => st.id) };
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
    // A key RTIH set up for the team. Checked like a key the team gives us; emailed later with "send_keys".
    adminOnly(me);
    const t = await publishedTeam(b.team_id);
    const r = await submitKey(t, str(b.key, 300), me.email, { emailed: false });
    if (!r.stored) throw new UserError(r.message);
    await audit(me.email, "key_saved", t.name, { last4: r.last4, status: r.key_status });
    return r;
  }

  if (a === "check_repo") {
    adminOnly(me);
    const t = await publishedTeam(b.team_id);
    const r = await checkRepo(t, { throttle: false });
    await audit(me.email, "repo_checked", t.name, { status: r.repo_status });
    return r;
  }

  if (a === "check_key") {
    adminOnly(me);
    const t = await publishedTeam(b.team_id);
    const r = await recheckKey(t, { throttle: false });
    await audit(me.email, "key_checked", t.name, { status: r.key_status });
    return r;
  }

  if (a === "set_leader") {
    adminOnly(me);
    const t = await publishedTeam(b.team_id);
    const st = await student(b.student_id);
    if (st.team_id !== t.id || st.status === "withdrawn") throw new UserError("That student is not in this team.");
    if (t.leader_id === st.id) return { leader_id: st.id };
    await db.from("teams").update({ leader_id: st.id }).eq("id", t.id);
    await audit(me.email, "leader_set", t.name, { leader: st.reference });
    await notifyLeaderChanged({ ...t, leader_id: st.id });
    return { leader_id: st.id };
  }

  if (a === "remind_setup") {
    // Every team of the college that is not ready for week 1: each member is told what is left.
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const { data: teams } = await db.from("teams").select("*").eq("cohort_id", c.id).eq("college_id", str(b.college_id, 40)).eq("status", "published");
    const r = await remindSetup(teams ?? []);
    await audit(me.email, "setup_reminder", `${c.id}/${b.college_id}`, r);
    return r;
  }

  if (a === "remind_checkins") {
    // Every team of the college without a screenshot for the week (default: the latest open week).
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const { open } = checkinWeeks(c);
    const week = Number(b.week) || open.at(-1) || 0;
    if (!open.includes(week)) throw new UserError(open.length ? `Check-ins are open for week ${open.join(", ")}.` : "Check-ins are not open for this cohort yet.");
    const { data: teams } = await db.from("teams").select("*").eq("cohort_id", c.id).eq("college_id", str(b.college_id, 40)).eq("status", "published");
    const r = await remindCheckins(teams ?? [], week);
    await audit(me.email, "checkin_reminder", `${c.id}/${b.college_id}`, { week, ...r });
    return { week, ...r };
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
      const holder = leaderOf(t, ms ?? []);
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

  // Students who typed their college under "Other" move to a college on the list, or to a new one (see app_group_other).
  if (a === "group_other") {
    adminOnly(me);
    const ids = Array.isArray(b.student_ids) ? [...new Set(b.student_ids.map((x: unknown) => str(x, 40)))] : [];
    if (!ids.length) throw new UserError("Tick at least one college.");
    if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x as string))) throw new UserError("Student not found.");
    const { data: r, error } = await db.rpc("app_group_other", { p_students: ids, p_college: str(b.college_id, 40), p_name: safeText(str(b.name, 120)).replace(/\s+/g, " ") });
    if (error?.code === "P0001") throw new UserError(error.message);
    if (error) throw error;
    await audit(me.email, "other_grouped", r.college, r);
    return { college: r.college, name: r.name, created: r.created, moved: r.moved.length, skipped: r.skipped };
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

  // ------------------------------------------------ scoring (admins). The weekly job writes team_weeks and
  // member_weeks; staff release and correct feedback, fix a delivery the job got wrong, change the AI's judging marks,
  // override a score with a reason, and confirm which teams are selected. Coordinators only read.
  const weekArg = (v: unknown) => {
    const w = Number(v);
    if (!Number.isInteger(w) || w < 1 || w > 52) throw new UserError("Choose a week.");
    return w;
  };
  const teamWeek = async (teamId: unknown, week: number) => {
    const t = await publishedTeam(teamId);
    const { data } = await db.from("team_weeks").select("team_id, week, delivery").eq("team_id", t.id).eq("week", week).maybeSingle();
    if (!data) throw new UserError(`${t.name} has not been scored for week ${week} yet.`);
    return t;
  };

  if (a === "release_feedback") {
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const week = weekArg(b.week);
    const { data: rows, error } = await db.from("team_weeks").update({ released_at: new Date().toISOString() })
      .eq("cohort_id", c.id).eq("week", week).is("released_at", null).select("team_id, week, cohort_id");
    if (error) throw error;
    const r = await sendFeedback(rows ?? []);
    await audit(me.email, "feedback_released", c.id, { week, released: rows?.length ?? 0, ...r });
    return { released: rows?.length ?? 0, ...r };
  }

  if (a === "edit_feedback") {
    adminOnly(me);
    const week = weekArg(b.week);
    const t = await teamWeek(b.team_id, week);
    const f = b.feedback ?? {};
    const lines = (v: unknown) => (Array.isArray(v) ? v : String(v ?? "").split("\n")).map((x) => safeText(str(x, 300))).filter(Boolean).slice(0, 5);
    const feedback = { summary: safeText(multiline(f.summary, 600)), good: lines(f.good), missing: lines(f.missing), next: lines(f.next) };
    const { error } = await db.from("team_weeks").update({ feedback }).eq("team_id", t.id).eq("week", week);
    if (error) throw error;
    await audit(me.email, "feedback_edited", t.name, { week });
    return { feedback };
  }

  if (a === "set_delivery") {
    adminOnly(me);
    const week = weekArg(b.week);
    const t = await teamWeek(b.team_id, week);
    const delivery = str(b.delivery, 20);
    if (!(DELIVERY as readonly string[]).includes(delivery)) throw new UserError("Choose on time, late, pending or missed.");
    const note = safeText(multiline(b.note, 500));
    if (note.length < 3) throw new UserError("Say why: the reason is kept with the change.");
    const { error } = await db.from("team_weeks").update({ delivery, delivery_note: note }).eq("team_id", t.id).eq("week", week);
    if (error) throw error;
    await audit(me.email, "delivery_set", t.name, { week, delivery, note });
    return { delivery };
  }

  if (a === "save_judging") {
    adminOnly(me);
    const t = await publishedTeam(b.team_id);
    const row = {
      team_id: t.id, cohort_id: t.cohort_id, college_id: t.college_id, panel: panelMarks(b.panel),
      panel_note: safeText(multiline(b.panel_note, 2000)) || null, ...override(b.override_score, b.override_reason),
      updated_by: me.email, updated_at: new Date().toISOString(),
    };
    const { error } = await db.from("team_judging").upsert(row, { onConflict: "team_id" });
    if (error) throw error;
    await audit(me.email, "judging_saved", t.name, { panel: row.panel, override_score: row.override_score, override_reason: row.override_reason });
    return {};
  }

  if (a === "save_member_judging") {
    adminOnly(me);
    const st = await student(b.student_id);
    const distinction = b.distinction === "include" || b.distinction === "exclude" ? b.distinction : null;
    const ov = override(b.override_score, b.reason);
    if (!distinction && ov.override_score === null) {
      await db.from("member_judging").delete().eq("student_id", st.id);
      await audit(me.email, "member_judging_cleared", st.reference);
      return {};
    }
    const reason = safeText(multiline(b.reason, 1000));
    if (reason.length < 3) throw new UserError("Say why: the reason is kept with the change.");
    const row = { student_id: st.id, cohort_id: st.cohort_id, college_id: st.college_id, override_score: ov.override_score, distinction, reason,
      updated_by: me.email, updated_at: new Date().toISOString() };
    const { error } = await db.from("member_judging").upsert(row, { onConflict: "student_id" });
    if (error) throw error;
    await audit(me.email, "member_judging_saved", st.reference, { override_score: row.override_score, distinction, reason });
    return {};
  }

  if (a === "select_teams") {
    // Staff choose the teams that present at RTIH, in place of (or after) the scoring job's automatic selection.
    // Everyone else in the cohort is unselected. Each newly selected team is emailed once (a team unselected and
    // selected again is not emailed twice). The cohort is marked as selected, so the job never selects over it.
    adminOnly(me);
    const c = await getCohort(str(b.cohort_id, 40));
    const ids = new Set((Array.isArray(b.team_ids) ? b.team_ids : []).map((x: unknown) => str(x, 40)).slice(0, 500));
    const { data: teams, error } = await db.from("teams").select("id, name, college_id").eq("cohort_id", c.id).eq("status", "published");
    if (error) throw error;
    const unknown = [...ids].filter((id) => !(teams ?? []).some((t) => t.id === id));
    if (unknown.length) throw new UserError("Some of those teams are not published teams of this cohort.");
    const now = new Date().toISOString();
    const { data: had } = await db.from("team_judging").select("team_id, selected, selected_at, selected_by").eq("cohort_id", c.id);
    const before = new Map((had ?? []).map((x) => [x.team_id, x]));
    const rows = (teams ?? []).map((t) => ({
      team_id: t.id, cohort_id: c.id, college_id: t.college_id, selected: ids.has(t.id),
      selected_at: ids.has(t.id) ? (before.get(t.id)?.selected ? before.get(t.id)!.selected_at : now) : null,
      selected_by: ids.has(t.id) ? (before.get(t.id)?.selected ? before.get(t.id)!.selected_by ?? "staff" : "staff") : null,
      updated_by: me.email, updated_at: now,
    }));
    const { error: e2 } = await db.from("team_judging").upsert(rows, { onConflict: "team_id" });
    if (e2) throw e2;
    await db.from("cohorts").update({ selection_at: now, selection_by: "staff" }).eq("id", c.id);
    const mail = await notifySelected([...ids]);
    await audit(me.email, "teams_selected", c.id, { teams: (teams ?? []).filter((t) => ids.has(t.id)).map((t) => t.name), ...mail });
    return { selected: ids.size, ...mail };
  }

  if (a === "save_settings") {
    // What every cohort shares. Dates, links and registration are set per cohort.
    adminOnly(me);
    const x = b.settings ?? {};
    const contact = str(x.contact, 120);
    if (contact && !isEmail(contact)) throw new UserError("Contact: enter a valid email.");
    const checker = githubUser(x.github_checker).slice(0, 39);
    if (checker && !GITHUB_RE.test(checker)) throw new UserError("GitHub checker account: that username is not valid.");
    const starter = str(x.starter_repo, 140).replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
    if (starter && !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(starter)) throw new UserError("Starter repository: write it as owner/name.");
    let scoring = s.scoring ?? {};
    if (x.scoring !== undefined) {
      const sc = { ...(x.scoring ?? {}) };
      if (typeof sc.deliverables === "string") sc.deliverables = parseDeliverables(sc.deliverables);
      scoring = scoringSettings(sc);
    }
    const row = {
      contact: contact || s.contact,
      github_checker: checker || null,
      starter_repo: x.starter_repo === undefined ? s.starter_repo : starter || null,
      hold_feedback: x.hold_feedback === undefined ? s.hold_feedback : Boolean(x.hold_feedback),
      scoring,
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
