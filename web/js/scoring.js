// Team and individual scores, worked out from what the scoring job saves (scoring/run.ts: team_weeks and
// member_weeks every week, and the AI's final judging in team_judging after week 3) plus any staff changes
// (team_judging, member_judging). Pure: the admin, the cohort page and the scoring job's automatic selection get
// the same numbers because all three use this file. Weights live in settings.scoring.
//
// A part that can't be scored yet (no AI rating, no live session held) is left out and the rest is scaled up to
// 100, so nobody loses points for something that hasn't happened.

/** The judging criteria from the student guide: [key, label, points]. The AI's final judging marks them. */
export const CRITERIA = [
  ['usefulness', 'Usefulness and data', 25],
  ['answer_quality', 'Answer quality: sourced answers and refusals', 25],
  ['improvement', 'Evidence of improvement', 20],
  ['engineering', 'Engineering and safety', 15],
  ['demo', 'Demo video', 15],
];

/** Each week's deliverables, as file names (or globs like team-*.json) found anywhere in the repository. */
export const DEFAULT_DELIVERABLES = {
  1: ['prepare.py', 'build_db.py', 'check_db.py', 'DATA.md'],
  2: ['search.py', 'prompt.md', 'rag.py', 'app.py', 'evaluate.py'],
  3: ['make_demo.py', 'team-*.json'],
};

export const DEFAULT_WEIGHTS = {
  team: { judging: 80, delivery: 10, contribution: 5, calls: 3, attendance: 2 },
  member: { substance: 35, rule: 30, role: 15, reviews: 10, attendance: 5, consistency: 5 },
  select_pct: 25,         // share of all teams selected to present at RTIH
  auto_select: true,      // the scoring job selects the top teams itself once every team has its final judging
  judge_runs: 3,          // the final judging runs this many times; each criterion takes the middle mark
  team_out_after: 2,      // missed weeks that take a team out of the selection (student guide)
  member_out_after: 2,    // weeks without 1 merged PR + 1 review that rule a member out of the Distinction
};

export const TEAM_PARTS = [
  ['judging', 'Project, judged on the guide\'s criteria'],
  ['delivery', 'Weekly deliverables on time'],
  ['contribution', 'Everyone: 1 merged PR + 1 review a week'],
  ['calls', 'Weekly team call screenshots'],
  ['attendance', 'Live-session attendance'],
];
export const MEMBER_PARTS = [
  ['substance', 'Substance of merged work'],
  ['rule', '1 merged PR + 1 review each week'],
  ['role', 'Did their role'],
  ['reviews', 'Quality of reviews'],
  ['attendance', 'Live-session attendance'],
  ['consistency', 'Steady across the weeks'],
];

export const DELIVERY = { on_time: 'on time', late: 'late (fixed by Wednesday)', pending: 'missing: fix by Wednesday', missing: 'missed' };
const DELIVERY_POINTS = { on_time: 1, late: 0.5, pending: 0, missing: 0 };

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x) => Math.round(x * 10) / 10;

/** settings.scoring merged over the defaults, so a partial or old setting still works. */
export function weights(scoring) {
  const s = scoring && typeof scoring === 'object' ? scoring : {};
  const pick = (base, over) => Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Math.max(0, num(over?.[k], v))]));
  return {
    team: pick(DEFAULT_WEIGHTS.team, s.team),
    member: pick(DEFAULT_WEIGHTS.member, s.member),
    select_pct: Math.min(100, Math.max(0, num(s.select_pct, DEFAULT_WEIGHTS.select_pct))),
    team_out_after: Math.max(1, num(s.team_out_after, DEFAULT_WEIGHTS.team_out_after)),
    member_out_after: Math.max(1, num(s.member_out_after, DEFAULT_WEIGHTS.member_out_after)),
    auto_select: typeof s.auto_select === 'boolean' ? s.auto_select : DEFAULT_WEIGHTS.auto_select,
    judge_runs: Math.min(5, Math.max(1, Math.round(num(s.judge_runs, DEFAULT_WEIGHTS.judge_runs)))),
  };
}

/** Each part as {key, label, points, max}; null fractions are left out; total scaled to 100. */
function total(parts, w, labels) {
  const used = labels.map(([key, label]) => ({ key, label, frac: parts[key], max: w[key] }))
    .filter((p) => p.frac !== null && p.frac !== undefined && p.max > 0);
  const out = used.map((p) => ({ key: p.key, label: p.label, points: round1(p.frac * p.max), max: p.max }));
  const maxSum = out.reduce((a, p) => a + p.max, 0);
  return { total: maxSum ? round1((100 * out.reduce((a, p) => a + p.points, 0)) / maxSum) : null, parts: out };
}

/** The share of held live sessions a student attended (0..1), or null when none has been held. */
export function attendanceRate(studentId, heldIds, attendance) {
  if (!heldIds.length) return null;
  const held = new Set(heldIds);
  return attendance.filter((a) => a.student_id === studentId && held.has(a.session_id)).length / heldIds.length;
}

/**
 * The judging marks in use, per criterion: a mark staff entered (panel), else the AI's final judging after week 3
 * (final: team_judging.ai_marks), else the AI's running estimate from the latest week. from: 'staff', 'final',
 * 'weekly' or null. judged: every criterion has a final mark (staff or the final judging).
 */
export function judgingMarks(weeks, panel = {}, final = null) {
  const latest = [...weeks].filter((w) => w.judging).sort((a, b) => b.week - a.week)[0]?.judging ?? null;
  const marks = CRITERIA.map(([key, label, max]) => {
    const p = panel?.[key], f = final?.[key]?.points, a = latest?.[key]?.points;
    const from = typeof p === 'number' ? 'staff' : typeof f === 'number' ? 'final' : typeof a === 'number' ? 'weekly' : null;
    const value = from === 'staff' ? p : from === 'final' ? f : from === 'weekly' ? a : null;
    return { key, label, max, value: value === null ? null : Math.min(max, Math.max(0, value)),
      ai: typeof f === 'number' ? f : typeof a === 'number' ? a : null,
      why: (typeof f === 'number' ? final?.[key]?.why : latest?.[key]?.why) ?? '', from };
  });
  return { marks, any: marks.some((m) => m.value !== null), judged: marks.every((m) => m.from === 'staff' || m.from === 'final') };
}

/**
 * A team's score. weeks: its team_weeks rows; memberWeeks: member_weeks rows of its current members;
 * checkinWeeks: weeks with a call screenshot; attendance: each member's rate (null when no session was held);
 * judging: its team_judging row. aiOnly: the AI's marks only, without any staff mark or override.
 */
export function teamScore({ weeks = [], memberWeeks = [], checkinWeeks = [], attendance = [], judging = null, scoring = null, aiOnly = false }) {
  const w = weights(scoring);
  const scored = weeks.filter((x) => x.delivery);
  const j = judgingMarks(scored, aiOnly ? {} : judging?.panel, judging?.ai_marks);
  const missed = scored.filter((x) => x.delivery === 'missing').length;
  const rates = attendance.filter((r) => r !== null && r !== undefined);
  const weekSet = new Set(scored.map((x) => x.week));
  const mw = memberWeeks.filter((m) => weekSet.has(m.week));
  const r = total({
    judging: j.any ? j.marks.reduce((a, m) => a + (m.value ?? 0), 0) / 100 : null,
    delivery: scored.length ? avg(scored.map((x) => DELIVERY_POINTS[x.delivery] ?? 0)) : null,
    contribution: mw.length ? mw.filter((m) => m.rule_met).length / mw.length : null,
    calls: scored.length ? scored.filter((x) => checkinWeeks.includes(x.week)).length / scored.length : null,
    attendance: rates.length ? avg(rates) : null,
  }, w.team, TEAM_PARTS);
  const override = !aiOnly && typeof judging?.override_score === 'number' ? judging.override_score : null;
  return { ...r, computed: r.total, total: override ?? r.total, override, missed, eligible: missed < w.team_out_after, judging: j, weeks: scored.length };
}

/** One member's score. weeks: their member_weeks rows; attendance: their rate or null; judging: member_judging row. */
export function memberScore({ weeks = [], attendance = null, judging = null, scoring = null }) {
  const w = weights(scoring);
  const ai = (k) => { const xs = weeks.map((x) => x[k]).filter((v) => typeof v === 'number'); return xs.length ? avg(xs) / 4 : null; };
  const misses = weeks.filter((x) => !x.rule_met).length;
  const r = total({
    substance: ai('substance'),
    rule: weeks.length ? (weeks.length - misses) / weeks.length : null,
    role: ai('role_fit'),
    reviews: ai('review_quality'),
    attendance,
    consistency: weeks.length ? weeks.filter((x) => (x.merged_prs ?? 0) > 0).length / weeks.length : null,
  }, w.member, MEMBER_PARTS);
  const override = typeof judging?.override_score === 'number' ? judging.override_score : null;
  return { ...r, computed: r.total, total: override ?? r.total, override, misses, ruledOut: misses >= w.member_out_after, weeks: weeks.length };
}

const count = (n, pct) => (n ? Math.max(1, Math.ceil((n * pct) / 100)) : 0);

/**
 * The proposed selection. results: [{id, score}] for every team in the cohort, where score is teamScore(...). The
 * best final scores (select_pct of all teams) among eligible teams, teams with their final judging first.
 * ready: every eligible team has its final judging, so the selection can be made.
 */
export function selection(results, scoring = null) {
  const w = weights(scoring);
  const eligible = results.filter((r) => r.score.eligible && r.score.total !== null);
  const ranked = [...eligible].sort((a, b) =>
    Number(b.score.judging.judged) - Number(a.score.judging.judged) || (b.score.total ?? 0) - (a.score.total ?? 0));
  const selectCount = count(results.length, w.select_pct);
  return {
    proposed: new Set(ranked.slice(0, selectCount).map((r) => r.id)),
    selectCount,
    ready: eligible.length > 0 && eligible.every((r) => r.score.judging.judged),
  };
}

/**
 * Every published team of a cohort with its weeks, members and scores. The admin and the scoring job both use it.
 * held: ids of the live sessions held so far; the rest are the database rows (any extra rows are ignored).
 */
export function cohortResults({ teams, students, teamWeeks, memberWeeks, checkins, attendance, held, teamJudging, memberJudging, scoring }) {
  return teams.filter((t) => t.status === 'published').map((t) => {
    const weeks = teamWeeks.filter((w) => w.team_id === t.id).sort((a, b) => a.week - b.week);
    const members = students.filter((st) => st.team_id === t.id && st.status !== 'withdrawn');
    const ids = new Set(members.map((m) => m.id));
    const mws = memberWeeks.filter((m) => m.team_id === t.id && ids.has(m.student_id));
    const checkinWeeks = checkins.filter((x) => x.team_id === t.id).map((x) => x.week);
    const rates = new Map(members.map((m) => [m.id, attendanceRate(m.id, held, attendance)]));
    const judging = teamJudging.find((j) => j.team_id === t.id) ?? null;
    const input = { weeks, memberWeeks: mws, checkinWeeks, attendance: [...rates.values()], scoring };
    const people = members.map((m) => {
      const mj = memberJudging.find((x) => x.student_id === m.id) ?? null;
      const mine = mws.filter((x) => x.student_id === m.id);
      const score = memberScore({ weeks: mine, attendance: rates.get(m.id), judging: mj, scoring });
      return { m, mj, score, weeks: mine, distinction: distinction(judging?.selected, score, mj) };
    });
    return { id: t.id, t, weeks, people, judging, ai: teamScore({ ...input, judging, aiOnly: true }), score: teamScore({ ...input, judging }) };
  });
}

/** Whether a member of a team gets the Distinction: the team is selected and they weren't ruled out (or staff say so). */
export function distinction(teamSelected, member, judging = null) {
  if (judging?.distinction === 'include') return teamSelected;
  if (judging?.distinction === 'exclude') return false;
  return Boolean(teamSelected) && !member.ruledOut;
}
