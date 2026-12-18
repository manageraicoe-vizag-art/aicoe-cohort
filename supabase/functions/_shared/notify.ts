// Emails about team setup and weekly check-ins: after each check, upload or change, and the reminders.
// The decisions (who gets what, and when) are in setup.ts; the texts are in templates.ts. Sending an email
// never makes the action fail: a failure is logged in email_log (and the console) and the action carries on.
import { db, getCohort, getSettings } from "./common.ts";
import { emails, sendBatch } from "./email.ts";
import { distinctionFor } from "./scoring.ts";
import { KEY_MESSAGES, KEY_ROLE, type KeyStatus, REPO_MESSAGES, type RepoStatus, setupEmails, setupStepsLeft, teamReady } from "./setup.ts";

type Row = Record<string, any>;
type Item = Parameters<typeof sendBatch>[0][number];

async function people(teamId: string): Promise<Row[]> {
  const { data, error } = await db.from("students").select("id, name, email, github, team_role, college_id, cohort_id")
    .eq("team_id", teamId).neq("status", "withdrawn").order("created_at");
  if (error) throw error;
  return data ?? [];
}

const leaderOf = (t: Row, ms: Row[]) => ms.find((m) => m.id === t.leader_id) ?? ms.find((m) => m.team_role === KEY_ROLE) ?? ms[0];

const item = (kind: string, to: Row, mail: { subject: string; text: string }, t: Row): Item => ({
  kind, to: to.email, subject: mail.subject, text: mail.text,
  who: { student_id: to.id, team_id: t.id, college_id: t.college_id, cohort_id: t.cohort_id },
});

const count = (res: string[]) => ({ emails_sent: res.filter((x) => x === "sent").length, emails_failed: res.filter((x) => x !== "sent").length });

async function quietly(what: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { console.error(`${what} emails failed:`, (e as Error).message); }
}

/** After a repository or key check: email whoever the change concerns. before/after: the team row. */
export function notifySetup(before: Row, after: Row) {
  const list = setupEmails(before, after);
  if (!list.length) return Promise.resolve();
  return quietly("setup", async () => {
    const [ms, c, s] = await Promise.all([people(after.id), getCohort(after.cohort_id), getSettings()]);
    const leader = leaderOf(after, ms);
    const items: Item[] = [];
    for (const e of list) {
      if (e.kind === "team_ready") for (const m of ms) items.push(item("team_ready", m, emails.teamReady(m, after, c, s), after));
      if (e.kind === "repo_ready") for (const m of ms) items.push(item("repo_ready", m, emails.repoReady(m, after, c, s), after));
      if (e.kind === "key_ready") for (const m of ms) items.push(item("key_ready", m, emails.keyReady(m, after, c, s), after));
      if (e.kind === "repo_invite") {
        const want = new Set(e.github.map((g) => g.toLowerCase()));
        for (const m of ms.filter((x) => x.github && want.has(x.github.toLowerCase()))) items.push(item("repo_invite", m, emails.repoInvite(m, after, c, s), after));
      }
      if (e.kind === "repo_problem" && leader) {
        items.push(item("repo_problem", leader, emails.repoProblem(leader, after, REPO_MESSAGES[after.repo_status as RepoStatus], s.github_checker ?? null, c, s), after));
      }
      if (e.kind === "key_problem" && leader) {
        items.push(item("key_problem", leader, emails.keyProblem(leader, after, KEY_MESSAGES[after.key_status as KeyStatus], c, s), after));
      }
    }
    if (items.length) await sendBatch(items);
  });
}

/** The first screenshot for a week: tell the whole team it is in. */
export function notifyCheckin(team: Row, week: number, by: string) {
  return quietly("check-in", async () => {
    const [ms, c, s] = await Promise.all([people(team.id), getCohort(team.cohort_id), getSettings()]);
    await sendBatch(ms.map((m) => item("checkin_received", m, emails.checkinReceived(m, team, week, by, c, s), team)));
  });
}

export function notifyLeaderChanged(team: Row) {
  return quietly("leader", async () => {
    const [ms, c, s] = await Promise.all([people(team.id), getCohort(team.cohort_id), getSettings()]);
    const leader = leaderOf(team, ms);
    if (leader) await sendBatch(ms.map((m) => item("leader_changed", m, emails.leaderChanged(m, team, leader, c, s), team)));
  });
}

export function notifyWithdrawn(st: Row) {
  return quietly("withdrawal", async () => {
    const [c, s] = await Promise.all([getCohort(st.cohort_id), getSettings()]);
    const m = emails.withdrawn(st, c, s);
    await sendBatch([{ kind: "withdrawn", to: st.email, subject: m.subject, text: m.text, who: { student_id: st.id, college_id: st.college_id, cohort_id: st.cohort_id } }]);
  });
}

/**
 * Remind every member of each team that is not ready for week 1 what is left. Teams that are ready are
 * skipped. claimBefore: only teams not reminded since then (the hourly job uses it so a team gets at most
 * one reminder a day); each team is claimed before it is emailed, so two runs can't both send.
 */
export async function remindSetup(teams: Row[], { claimBefore }: { claimBefore?: string } = {}) {
  let reminded = 0, sent = 0, failed = 0;
  const s = await getSettings();
  for (const t of teams.filter((x) => x.status === "published" && !teamReady(x))) {
    const ms = await people(t.id);
    const names = new Map(ms.filter((m) => m.github).map((m) => [m.github.toLowerCase(), m.name]));
    const left = setupStepsLeft(t, names);
    const leader = leaderOf(t, ms);
    if (!left.length || !leader) continue;
    let q = db.from("teams").update({ setup_reminded_at: new Date().toISOString() }).eq("id", t.id);
    if (claimBefore) q = q.or(`setup_reminded_at.is.null,setup_reminded_at.lt."${claimBefore}"`);
    const { data: claimed } = await q.select("id");
    if (!claimed?.length) continue;
    const c = await getCohort(t.cohort_id);
    const r = count(await sendBatch(ms.map((m) => item("setup_reminder", m, emails.setupReminder(m, t, leader, left, c, s), t))));
    reminded++; sent += r.emails_sent; failed += r.emails_failed;
  }
  return { teams: reminded, emails_sent: sent, emails_failed: failed };
}

/**
 * Remind the teams with no screenshot for `week`. once: skip teams already reminded for this week (the hourly
 * job); an admin's button sends again.
 */
export async function remindCheckins(teams: Row[], week: number, { once = false }: { once?: boolean } = {}) {
  let reminded = 0, sent = 0, failed = 0;
  const pub = teams.filter((x) => x.status === "published");
  if (!pub.length) return { teams: 0, emails_sent: 0, emails_failed: 0 };
  const { data: done, error } = await db.from("team_checkins").select("team_id").eq("week", week).in("team_id", pub.map((t) => t.id));
  if (error) throw error;
  const have = new Set((done ?? []).map((x) => x.team_id));
  const s = await getSettings();
  for (const t of pub.filter((x) => !have.has(x.id))) {
    let q = db.from("teams").update({ checkin_reminded_week: week }).eq("id", t.id);
    if (once) q = q.lt("checkin_reminded_week", week);
    const { data: claimed } = await q.select("id");
    if (!claimed?.length) continue;
    const [ms, c] = await Promise.all([people(t.id), getCohort(t.cohort_id)]);
    const r = count(await sendBatch(ms.map((m) => item("checkin_reminder", m, emails.checkinReminder(m, t, week, c, s), t))));
    reminded++; sent += r.emails_sent; failed += r.emails_failed;
  }
  return { teams: reminded, emails_sent: sent, emails_failed: failed };
}

/**
 * Email each team its released weekly feedback, once. rows: team_weeks rows (released, not yet emailed); each
 * is claimed (emailed_at set) before its team is emailed, so two runs can't both send.
 */
export async function sendFeedback(rows: Row[]) {
  let teams = 0, sent = 0, failed = 0;
  if (!rows.length) return { teams, emails_sent: sent, emails_failed: failed };
  const s = await getSettings();
  for (const tw of rows) {
    const { data: claimed } = await db.from("team_weeks").update({ emailed_at: new Date().toISOString() })
      .eq("team_id", tw.team_id).eq("week", tw.week).is("emailed_at", null).not("released_at", "is", null).select("*");
    if (!claimed?.length) continue;
    const row = claimed[0];
    const [{ data: team }, ms, { data: mine }, c] = await Promise.all([
      db.from("teams").select("id, name, cohort_id, college_id").eq("id", row.team_id).single(),
      people(row.team_id),
      db.from("member_weeks").select("student_id, rule_met, merged_prs, reviews").eq("team_id", row.team_id).eq("week", row.week),
      getCohort(row.cohort_id),
    ]);
    if (!team) continue;
    const by = new Map((mine ?? []).map((m) => [m.student_id, m]));
    const r = count(await sendBatch(ms.map((m) => item("weekly_feedback", m, emails.weeklyFeedback(m, team, row, by.get(m.id) ?? null, c, s), team))));
    teams++; sent += r.emails_sent; failed += r.emails_failed;
  }
  return { teams, emails_sent: sent, emails_failed: failed };
}

/**
 * Email each member of newly selected teams: presenting at RTIH, and whether they get the Distinction. Each team
 * is claimed (selected_emailed_at) first, so a team is emailed once even if the selection is saved again.
 */
export async function notifySelected(teamIds: string[]) {
  let teams = 0, sent = 0, failed = 0;
  if (!teamIds.length) return { teams, emails_sent: sent, emails_failed: failed };
  const s = await getSettings();
  for (const id of teamIds) {
    const { data: claimed } = await db.from("team_judging").update({ selected_emailed_at: new Date().toISOString() })
      .eq("team_id", id).eq("selected", true).is("selected_emailed_at", null).select("team_id");
    if (!claimed?.length) continue;
    const ms = await people(id);
    const [{ data: team }, { data: weeks }, { data: decided }] = await Promise.all([
      db.from("teams").select("id, name, cohort_id, college_id").eq("id", id).single(),
      db.from("member_weeks").select("student_id, rule_met").eq("team_id", id),
      db.from("member_judging").select("student_id, distinction").in("student_id", ms.map((m) => m.id)),
    ]);
    if (!team) continue;
    const c = await getCohort(team.cohort_id);
    const misses = (sid: string) => (weeks ?? []).filter((w) => w.student_id === sid && !w.rule_met).length;
    const pick = (sid: string) => (decided ?? []).find((d) => d.student_id === sid)?.distinction ?? null;
    const r = count(await sendBatch(ms.map((m) => item("selected", m,
      emails.selected(m, team, ms, distinctionFor(misses(m.id), s.scoring, pick(m.id)), c, s), team))));
    teams++; sent += r.emails_sent; failed += r.emails_failed;
  }
  return { teams, emails_sent: sent, emails_failed: failed };
}
