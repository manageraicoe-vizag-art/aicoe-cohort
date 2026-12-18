// Checking what staff send about scoring: the weights and deliverables (settings.scoring), the marks staff
// enter in place of the AI's, and overrides. Pure and unit-tested; the scores themselves are worked out in web/js/scoring.js.
import { UserError } from "./errors.ts";
import { multiline, safeText } from "./text.ts";

export const TEAM_KEYS = ["judging", "delivery", "contribution", "calls", "attendance"] as const;
export const MEMBER_KEYS = ["substance", "rule", "role", "reviews", "attendance", "consistency"] as const;
/** The judging criteria and their maximum points (the student guide). */
export const CRITERIA: Record<string, number> = { usefulness: 25, answer_quality: 25, improvement: 20, engineering: 15, demo: 15 };
export const DELIVERY = ["on_time", "late", "pending", "missing"] as const;

const FILE_RE = /^[A-Za-z0-9_.*\/-]{1,100}$/;

function bounded(v: unknown, lo: number, hi: number, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < lo || n > hi) throw new UserError(`${what}: enter a number from ${lo} to ${hi}.`);
  return Math.round(n * 10) / 10;
}

/** settings.scoring from the Settings form. Missing parts are left out, so the defaults apply. */
export function scoringSettings(x: unknown): Record<string, unknown> {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, any>;
  const out: Record<string, unknown> = {};
  for (const [group, keys] of [["team", TEAM_KEYS], ["member", MEMBER_KEYS]] as const) {
    if (!o[group]) continue;
    const g: Record<string, number> = {};
    for (const k of keys) if (o[group][k] !== undefined && o[group][k] !== "") g[k] = bounded(o[group][k], 0, 100, `Weight for ${k}`);
    if (Object.keys(g).length) {
      if (Object.values(g).reduce((a, b) => a + b, 0) <= 0) throw new UserError(`The ${group} weights can't all be 0.`);
      out[group] = g;
    }
  }
  if (o.select_pct !== undefined && o.select_pct !== "") out.select_pct = bounded(o.select_pct, 1, 100, "Selected");
  if (o.team_out_after !== undefined && o.team_out_after !== "") out.team_out_after = Math.round(bounded(o.team_out_after, 1, 10, "Missed weeks"));
  if (o.member_out_after !== undefined && o.member_out_after !== "") out.member_out_after = Math.round(bounded(o.member_out_after, 1, 10, "Weeks without the rule"));
  if (typeof o.auto_select === "boolean") out.auto_select = o.auto_select;
  if (o.judge_runs !== undefined && o.judge_runs !== "") out.judge_runs = Math.round(bounded(o.judge_runs, 1, 5, "Final judging runs"));
  if (o.deliverables && typeof o.deliverables === "object") {
    const d: Record<string, string[]> = {};
    for (const [week, list] of Object.entries(o.deliverables)) {
      const n = Number(week);
      if (!Number.isInteger(n) || n < 1 || n > 52) throw new UserError(`Deliverables: "${week}" is not a week number.`);
      const files = (Array.isArray(list) ? list : String(list).split(",")).map((f) => String(f).trim()).filter(Boolean);
      const bad = files.find((f) => !FILE_RE.test(f) || f.includes(".."));
      if (bad) throw new UserError(`Deliverables: "${bad}" is not a file name.`);
      if (files.length > 20) throw new UserError(`Deliverables: at most 20 files for week ${n}.`);
      d[String(n)] = files;
    }
    out.deliverables = d;
  }
  return out;
}

/** "Week: file, file" lines (the Settings form) as {week: [files]}. */
export function parseDeliverables(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(?:week\s*)?(\d{1,2})\s*[:=-]\s*(.*)$/i);
    if (!m) throw new UserError(`Deliverables: write each line as "1: prepare.py, build_db.py" ("${line.slice(0, 40)}").`);
    out[m[1]] = m[2].split(",").map((f) => f.trim()).filter(Boolean);
  }
  return out;
}

/** Marks staff enter in place of the AI's: each criterion empty (the AI's mark stands) or 0 to its maximum. */
export function panelMarks(x: unknown): Record<string, number> {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const [k, max] of Object.entries(CRITERIA)) {
    if (o[k] === undefined || o[k] === null || o[k] === "") continue;
    out[k] = bounded(o[k], 0, max, k.replace("_", " "));
  }
  return out;
}

/**
 * Whether a member of a selected team gets the Distinction: not when they missed the 1 PR + 1 review rule in
 * member_out_after weeks or more (2 by default), unless staff decided otherwise. Same rule as web/js/scoring.js.
 */
export function distinctionFor(misses: number, scoring: { member_out_after?: unknown } | null | undefined, decided: string | null | undefined): boolean {
  if (decided === "include") return true;
  if (decided === "exclude") return false;
  const n = Number(scoring?.member_out_after);
  const outAfter = Number.isFinite(n) && n >= 1 ? n : 2;
  return misses < outAfter;
}

/** An override: a score from 0 to 100 needs a reason; an empty score clears it. */
export function override(score: unknown, reason: unknown): { override_score: number | null; override_reason: string | null } {
  if (score === undefined || score === null || score === "") return { override_score: null, override_reason: null };
  const why = safeText(multiline(reason, 1000));
  if (why.length < 3) throw new UserError("Say why the score is changed: the reason is kept with it.");
  return { override_score: bounded(score, 0, 100, "Score"), override_reason: why };
}
