// The scoring job. Runs every morning (.github/workflows/scoring.yml) and does whatever is due, with no one
// having to step in:
//   1. For each cohort week whose Saturday deadline has passed, every published team is scored once ("deadline":
//      rules, AI review, feedback), and checked again once the Wednesday late window has closed ("final":
//      deliverables only).
//   2. Once the last week's late window has closed, the AI judges every team's whole project on the guide's
//      criteria, judge_runs times, keeping each criterion's middle mark (team_judging.ai_marks).
//   3. Once every eligible team is judged, it selects the top teams (settings.scoring.auto_select), once per
//      cohort. The hourly reminders function emails the feedback and the selection.
// Safe to run again: what is done is skipped, unless --force.
//
//   node scoring/run.ts                          everything due
//   node scoring/run.ts --cohort ai-builders-jan-2027 --week 1 --force [--team <uuid>] [--dry-run]
//   node scoring/run.ts --cohort ai-builders-jan-2027 --judge [--force] [--team <uuid>] [--dry-run]
//                                                the final judging only (--force: judge again)
import { parseRepo } from "../supabase/functions/_shared/setup.ts";
import { aiConfigured, aiModel, askAI, checkEnv, db, fileText, filesAt, pullRequests, type Repo, repoInfo, usage, usageLine } from "./io.ts";
import {
  buildJudgePrompt, buildPrompt, checkDeliverables, type Cohort, deliverablesFor, duePasses, findFile, JUDGE_FILES, type Judging,
  judgingDue, KEY_FILES, memberActivity, middleMarks, parseJudging, parseVerdict, plainFeedback, RUBRIC, totalWeeks, type Verdict,
  weekWindow,
} from "./rules.ts";
import { cohortResults, selection, weights } from "../web/js/scoring.js";

type Row = Record<string, any>;

function args() {
  const a = process.argv.slice(2), get = (k: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : undefined; };
  const week = get("week") ? Number(get("week")) : undefined;
  if (week !== undefined && !(week >= 1 && week <= 52)) throw new Error("--week must be a week number.");
  return { cohort: get("cohort"), week, team: get("team"), force: a.includes("--force"), dry: a.includes("--dry-run"), judge: a.includes("--judge") };
}

const inList = (ids: string[]) => `in.(${ids.map((x) => `"${x}"`).join(",")})`;

async function main() {
  const missing = checkEnv();
  if (missing.length) throw new Error(`Set ${missing.join(", ")}.`);
  const opt = args();
  if (!aiConfigured()) console.log("No AI_API_KEY/AI_MODEL: checking the rules only, without AI ratings or feedback.");
  const [settings] = await db.select("settings", "id=eq.1&select=*");
  let q = "select=*&starts_on=not.is.null&status=in.(open,running,completed)";
  if (opt.cohort) q = `select=*&id=eq.${encodeURIComponent(opt.cohort)}`;
  const cohorts: Cohort[] = await db.select("cohorts", q);
  if (opt.cohort && !cohorts.length) throw new Error(`No cohort ${opt.cohort}.`);

  let done = 0, failed = 0;
  for (const c of cohorts) {
    let tq = `select=*&cohort_id=eq.${encodeURIComponent(c.id)}&status=eq.published&order=number`;
    if (opt.team) tq += `&id=eq.${opt.team}`;
    const teams: Row[] = await db.select("teams", tq);
    if (!teams.length) continue;
    if (opt.judge) {
      // The final judging only.
      if (!judgingDue(c) && !opt.force) throw new Error(`${c.id}: the last week's late window has not closed yet (--force to judge anyway).`);
      const r = await judgeCohort(c, teams, settings, opt);
      done += r.done; failed += r.failed;
      continue;
    }
    const rows: Row[] = await db.select("team_weeks", `select=team_id,week,pass,released_at,delivery_note,delivery,deliverables&cohort_id=eq.${encodeURIComponent(c.id)}`);
    for (const t of teams) {
      const mine = rows.filter((r) => r.team_id === t.id);
      const had = new Map(mine.map((r) => [r.week, r.pass]));
      let weeks = duePasses(c, had).map((d) => d.week);
      if (opt.week) {
        if (Date.now() <= Date.parse(weekWindow(c, opt.week).deadline)) throw new Error(`Week ${opt.week}'s deadline has not passed yet.`);
        weeks = weeks.includes(opt.week) || opt.force ? [opt.week] : [];
      } else if (opt.force) {
        weeks = [...new Set([...had.keys(), ...weeks])].sort((a, b) => a - b);
      }
      const due = weeks.map((week) => ({ week }));
      for (const d of due) {
        // A forced run of a week does it all again; otherwise a final pass on a scored week only rechecks files.
        const full = opt.force || !had.has(d.week);
        try {
          console.log(`${c.id} · ${t.name} · week ${d.week} · ${full ? "score" : "late check"}`);
          await scoreWeek(c, t, d.week, full, settings, mine.find((r) => r.week === d.week) ?? null, opt.dry);
          done++;
        } catch (e) {
          failed++;
          console.error(`  failed: ${(e as Error).message}`);
        }
      }
    }
    // After the last week: the final judging, then the selection. A run for one week or team leaves the cohort's
    // selection alone.
    if (!opt.week && judgingDue(c)) {
      const r = await judgeCohort(c, teams, { ...settings }, { ...opt, force: false });
      done += r.done; failed += r.failed;
      if (!opt.team) await autoSelect(c, settings, opt.dry);
    }
  }
  console.log(`Done: ${done} scored or judged, ${failed} failed.`);
  if (usage.calls) console.log(usageLine());
  if (failed) process.exitCode = 1;
}

// ------------------------------------------------------------------ the final judging and the selection

/** Judges each team that has no final judging yet (all of them with --force). */
async function judgeCohort(c: Cohort, teams: Row[], settings: Row, opt: { force: boolean; dry: boolean }) {
  let done = 0, failed = 0;
  if (!aiConfigured()) { console.log(`${c.id}: no AI configured, so no final judging.`); return { done, failed }; }
  const had: Row[] = await db.select("team_judging", `select=team_id,ai_judged_at&cohort_id=eq.${encodeURIComponent(c.id)}`);
  const judged = new Set(had.filter((j) => j.ai_judged_at).map((j) => j.team_id));
  for (const t of teams.filter((x) => opt.force || !judged.has(x.id))) {
    try {
      console.log(`${c.id} · ${t.name} · final judging`);
      await judgeTeam(c, t, settings, opt.dry);
      done++;
    } catch (e) {
      failed++;
      console.error(`  failed: ${(e as Error).message}`);
    }
  }
  return { done, failed };
}

/** The cohort week a pull request merged at `at` falls in (after the last deadline: the last week). */
function weekOf(c: Cohort, at: string): number {
  const n = totalWeeks(c);
  for (let w = 1; w <= n; w++) if (at <= weekWindow(c, w).deadline) return w;
  return n;
}

async function judgeTeam(c: Cohort, t: Row, settings: Row, dry: boolean) {
  const n = totalWeeks(c);
  const until = weekWindow(c, n).late;
  const runs = weights(settings.scoring).judge_runs;
  const members: Row[] = await db.select("students", `select=id,github,email,team_role&team_id=eq.${t.id}&status=neq.withdrawn&order=created_at`);
  const githubs = members.filter((m) => m.github).map((m) => m.github as string);
  const weeks: Row[] = await db.select("team_weeks", `select=week,delivery,deliverables,feedback&team_id=eq.${t.id}&order=week`);
  const row = (x: Row) => ({ team_id: t.id, cohort_id: t.cohort_id, college_id: t.college_id, updated_by: "scoring", updated_at: new Date().toISOString(), ...x });

  let repo: Repo | null = null;
  try { repo = t.repo_url ? parseRepo(t.repo_url) : null; } catch { repo = null; }
  const info = repo ? await repoInfo(repo) : null;
  const end = info ? await filesAt(repo!, info.branch, until) : { sha: null, paths: [] };
  if (!info || !end.sha) {
    // Nothing to judge: every criterion is 0. (A network failure throws above instead, and is tried again next run.)
    const why = repo ? "The repository could not be read, or main is empty." : "No repository was linked.";
    const marks = Object.fromEntries(RUBRIC.map(([k]) => [k, { points: 0, why }]));
    console.log(`  ${why} All marks 0.`);
    if (!dry) await db.upsert("team_judging", [row({ ai_marks: marks, ai_runs: [], ai_summary: why, ai_model: null, ai_error: null, ai_flags: [], ai_judged_at: new Date().toISOString() })], "team_id");
    return;
  }

  const files: { path: string; content: string }[] = [];
  for (const pat of JUDGE_FILES) {
    const path = findFile(pat, end.paths);
    if (path && !files.some((f) => f.path === path)) files.push({ path, content: await fileText(repo!, path, end.sha) });
  }
  const prs = (await pullRequests(repo!, info.branch, null, until, members, { light: true }))
    .map((p) => ({ number: p.number, title: p.title, body: p.body, author: p.author, week: weekOf(c, p.merged_at!) }))
    .sort((a, b) => a.number - b.number);
  const p = buildJudgePrompt({
    cohort: c, team: t.name, paths: end.paths, files, prs,
    members: members.filter((m) => m.github).map((m) => ({ github: m.github, role: m.team_role })),
    weeks: weeks.map((w) => ({ week: w.week, delivery: w.delivery, summary: w.feedback?.summary ?? "", deliverables: w.deliverables ?? [] })),
  });

  const ok: Judging[] = [], errors: string[] = [];
  for (let i = 0; i < runs; i++) {
    try { ok.push(parseJudging(await askAI(p.system, p.user), githubs)); } catch (e) { errors.push((e as Error).message.slice(0, 200)); }
  }
  if (ok.length < Math.ceil(runs / 2)) {
    // Too few runs worked to trust the marks: keep the error and judge again on the next run.
    const err = `Only ${ok.length} of ${runs} judging runs worked: ${errors[0] ?? ""}`;
    console.error(`  ${err}`);
    if (!dry) await db.upsert("team_judging", [row({ ai_error: err })], "team_id");
    throw new Error(err);
  }
  const marks = middleMarks(ok);
  const total = (j: Judging["marks"]) => Object.values(j).reduce((a, m) => a + m.points, 0);
  const mid = total(marks);
  const closest = [...ok].sort((a, b) => Math.abs(total(a.marks) - mid) - Math.abs(total(b.marks) - mid))[0];
  console.log(`  ${RUBRIC.map(([k, max]) => `${k} ${marks[k].points}/${max}`).join(", ")}; ${ok.length} runs (totals ${ok.map((r) => total(r.marks)).join(", ")})`);
  const out = row({
    ai_marks: marks, ai_runs: ok.map((r) => Object.fromEntries(Object.entries(r.marks).map(([k, m]) => [k, m.points]))),
    ai_summary: closest.summary || null, ai_flags: closest.flags, ai_model: aiModel(),
    ai_error: errors.length ? `${errors.length} of ${runs} runs failed: ${errors[0]}` : null, ai_judged_at: new Date().toISOString(),
  });
  if (dry) { console.log(JSON.stringify(out, null, 2)); return; }
  await db.upsert("team_judging", [out], "team_id");
  await db.insert("audit_log", [{ actor: "scoring", action: "team_judged", target: t.name, detail: { cohort: t.cohort_id, marks: out.ai_runs, model: aiModel() } }]);
}

/**
 * Selects the top teams once every eligible team has its final judging, with the same scores the admin shows
 * (web/js/scoring.js). Once per cohort: the cohort is claimed first, so staff or a second run can't select twice.
 */
async function autoSelect(c: Cohort, settings: Row, dry: boolean) {
  const scoring = settings.scoring;
  if (!weights(scoring).auto_select) { console.log(`${c.id}: automatic selection is off; staff confirm it in the admin.`); return; }
  const [cohort] = await db.select("cohorts", `select=selection_at&id=eq.${encodeURIComponent(c.id)}`);
  if (cohort?.selection_at) return;
  const id = encodeURIComponent(c.id), now = new Date().toISOString();
  const [teams, students, teamWeeks, memberWeeks, checkins, sessions, teamJudging, memberJudging] = await Promise.all([
    db.select("teams", `select=id,name,status,cohort_id,college_id&cohort_id=eq.${id}`),
    db.select("students", `select=id,team_id,status&cohort_id=eq.${id}&team_id=not.is.null`),
    db.select("team_weeks", `select=team_id,week,delivery&cohort_id=eq.${id}`),
    db.select("member_weeks", `select=student_id,team_id,week,rule_met,merged_prs,substance,role_fit,review_quality&cohort_id=eq.${id}`),
    db.select("team_checkins", `select=team_id,week&cohort_id=eq.${id}`),
    db.select("sessions", `select=id&cohort_id=eq.${id}&kind=eq.live&published=is.true&starts_at=lt.${encodeURIComponent(now)}`),
    db.select("team_judging", `select=*&cohort_id=eq.${id}`),
    db.select("member_judging", `select=*&cohort_id=eq.${id}`),
  ]);
  const held = sessions.map((s: Row) => s.id);
  const attendance = held.length ? await db.select("attendance", `select=student_id,session_id&session_id=${inList(held)}`) : [];
  const results = cohortResults({ teams, students, teamWeeks, memberWeeks, checkins, attendance, held, teamJudging, memberJudging, scoring });
  const sel = selection(results, scoring);
  if (!sel.ready) {
    const waiting = results.filter((r) => r.score.eligible && !r.score.judging.judged).map((r) => r.t.name);
    console.log(`${c.id}: selection waits for the final judging of ${waiting.join(", ") || "the teams"}.`);
    return;
  }
  const chosen = results.filter((r) => sel.proposed.has(r.id));
  console.log(`${c.id}: selected ${chosen.map((r) => `${r.t.name} (${r.score.total})`).join(", ")}`);
  if (dry) return;
  const claimed = await db.claim("cohorts", `id=eq.${id}&selection_at=is.null`, { selection_at: now, selection_by: "ai" });
  if (!claimed) return;
  await db.upsert("team_judging", results.map((r) => ({
    team_id: r.id, cohort_id: r.t.cohort_id, college_id: r.t.college_id, selected: sel.proposed.has(r.id),
    selected_at: sel.proposed.has(r.id) ? now : null, selected_by: sel.proposed.has(r.id) ? "ai" : null, updated_by: "scoring", updated_at: now,
  })), "team_id");
  await db.insert("audit_log", [{ actor: "scoring", action: "teams_selected", target: c.id,
    detail: { teams: chosen.map((r) => ({ name: r.t.name, score: r.score.total })), of: results.length } }]);
}

async function scoreWeek(c: Cohort, t: Row, week: number, full: boolean, settings: Row, existing: Row | null, dry: boolean) {
  const now = Date.now();
  const w = weekWindow(c, week);
  const lateOver = now > Date.parse(w.late);
  const required = deliverablesFor(week, settings.scoring);
  const members: Row[] = await db.select("students",
    `select=id,name,email,github,team_role&team_id=eq.${t.id}&status=neq.withdrawn&order=created_at`);
  const names = new Map(members.map((m) => [m.id, m.name]));
  const flags: Verdict["flags"] = [];
  for (const m of members.filter((x) => !x.github)) flags.push({ github: null, text: `${m.name} has no GitHub username, so their work can't be counted.`, evidence: [] });

  let repo: Repo | null = null;
  try { repo = t.repo_url ? parseRepo(t.repo_url) : null; } catch { repo = null; }
  const info = repo ? await repoInfo(repo) : null;
  if (!info) flags.push({ github: null, text: repo ? "The repository could not be read: is the checker account still a collaborator?" : "No repository linked.", evidence: [] });

  // Deliverables: main at the deadline, and at the end of the late window (or now, while it is open).
  const atDeadline = info ? await filesAt(repo!, info.branch, w.deadline) : { sha: null, paths: [] };
  const atLate = info ? await filesAt(repo!, info.branch, lateOver ? w.late : new Date(now).toISOString()) : null;
  const check = checkDeliverables(required, atDeadline.paths, atLate?.paths ?? null, lateOver);
  const base = {
    team_id: t.id, week, cohort_id: t.cohort_id, college_id: t.college_id, pass: lateOver ? "final" : "deadline",
    delivery: check.delivery, deliverables: check.items, final_at: lateOver ? new Date(now).toISOString() : null,
  };

  // A delivery staff set by hand stays.
  if (existing?.delivery_note) Object.assign(base, { delivery: existing.delivery, deliverables: existing.deliverables });
  if (!full) {
    // The late window closed: only the deliverables can change.
    const patch = { pass: base.pass, final_at: base.final_at, delivery: base.delivery, deliverables: base.deliverables };
    console.log(`  delivery: ${existing?.delivery_note ? "kept (set by staff)" : check.delivery}`);
    if (!dry) await db.update("team_weeks", `team_id=eq.${t.id}&week=eq.${week}`, patch);
    return;
  }

  const prs = info ? await pullRequests(repo!, info.branch, w.start, w.deadline, members) : [];
  const merged = prs.filter((p) => p.base === info?.branch && p.merged_at && (!w.start || p.merged_at > w.start) && p.merged_at <= w.deadline);
  const activity = memberActivity(members.map((m) => ({ id: m.id, github: m.github, role: m.team_role })), prs, w, info?.branch ?? "main");

  const ours = new Set(members.filter((m) => m.github).map((m) => m.github.toLowerCase()));
  const outsiders = merged.filter((p) => !ours.has(p.author.toLowerCase()));
  if (outsiders.length) flags.push({ github: null, text: `Merged PRs by someone outside the team: ${[...new Set(outsiders.map((p) => p.author))].join(", ")}.`, evidence: outsiders.map((p) => p.number) });
  if (info && settings.starter_repo && (info.template ?? "").toLowerCase() !== String(settings.starter_repo).toLowerCase()) {
    flags.push({ github: null, text: `The repository was not created from the starter repository ${settings.starter_repo}${info.template ? ` (it came from ${info.template})` : ""}.`, evidence: [] });
  }

  // The AI review: the week's merged PRs and the key files on main at the deadline. No merged PRs, nothing to
  // review: the rules' feedback says so, and the project estimate stays the previous week's.
  let verdict: Verdict | null = null, aiError: string | null = null;
  const githubs = members.filter((m) => m.github).map((m) => m.github as string);
  if (aiConfigured() && info && githubs.length && merged.length) {
    try {
      const files: { path: string; content: string }[] = [];
      for (const pat of KEY_FILES) {
        const path = findFile(pat, atDeadline.paths);
        if (path && atDeadline.sha && !files.some((f) => f.path === path)) files.push({ path, content: await fileText(repo!, path, atDeadline.sha) });
      }
      const p = buildPrompt({ cohort: c, week, deliverables: check.items, prs: merged, files,
        members: members.filter((m) => m.github).map((m) => ({ github: m.github, role: m.team_role })) });
      verdict = parseVerdict(await askAI(p.system, p.user), githubs);
    } catch (e) {
      aiError = (e as Error).message.slice(0, 500);
      console.error(`  AI: ${aiError}`);
    }
  } else if (aiConfigured() && info && merged.length) aiError = "No member has a GitHub username.";

  const teamRow = {
    ...base,
    main_sha: atDeadline.sha,
    prs: merged.map((p) => ({ number: p.number, title: p.title.slice(0, 200), url: p.url, author: p.author })),
    judging: verdict && Object.keys(verdict.judging).length ? verdict.judging : null,
    feedback: verdict?.feedback.summary ? verdict.feedback : plainFeedback(check.items, activity, names),
    flags: [...flags, ...(verdict?.flags ?? [])],
    model: verdict ? aiModel() : null,
    ai_error: aiError,
    delivery_note: existing?.delivery_note ?? null,
    scored_at: new Date(now).toISOString(),
    // New feedback is shown to the team at once, unless staff review it first. A re-run keeps what was released.
    released_at: existing?.released_at ?? (settings.hold_feedback ? null : new Date(now).toISOString()),
  };
  const byGithub = new Map((verdict?.members ?? []).map((m) => [m.github.toLowerCase(), m]));
  const memberRows = activity.map((a) => {
    const m = members.find((x) => x.id === a.student_id)!;
    const v = m.github ? byGithub.get(m.github.toLowerCase()) : undefined;
    return {
      ...a, week, team_id: t.id, cohort_id: t.cohort_id, college_id: t.college_id,
      substance: v?.substance ?? null, role_fit: v?.role_fit ?? null, review_quality: v?.review_quality ?? null,
      summary: v?.summary ?? null, evidence: v?.evidence ?? [], scored_at: new Date(now).toISOString(),
    };
  });

  console.log(`  ${check.delivery}; ${merged.length} merged PRs; rule met by ${activity.filter((a) => a.rule_met).length}/${activity.length}` +
    `${verdict ? `; AI ${aiModel()}` : ""}${flags.length ? `; ${flags.length} flags` : ""}`);
  if (dry) { console.log(JSON.stringify({ team: teamRow, members: memberRows }, null, 2)); return; }
  await db.upsert("team_weeks", [teamRow], "team_id,week");
  await db.upsert("member_weeks", memberRows, "student_id,week");
  await db.insert("audit_log", [{ actor: "scoring", action: "week_scored", target: t.name, detail: { cohort: t.cohort_id, week, delivery: check.delivery, model: teamRow.model, ai_error: aiError } }]);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
