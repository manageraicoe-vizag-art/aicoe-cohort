// Team setup before week 1 (GitHub repository, OpenAI key) and weekly check-ins: the decisions, as pure
// functions. checks.ts does the network calls and the database writes; the unit tests run this file in Node.
import { UserError } from "./errors.ts";
import { weekOf } from "./cohorts.ts";
import { GITHUB_RE, str, todayIST } from "./text.ts";

export const KEY_ROLE = "Infra and testing";
export const KEY_RE = /^sk-[A-Za-z0-9_\-]{20,}$/;
/** The model the key check calls: the cheapest one the guide uses (one call costs a tiny fraction of a cent). */
export const KEY_CHECK_MODEL = "text-embedding-3-small";
/** Seconds between two checks of the same team's repository or key. */
export const RECHECK_SECONDS = 15;
export const MAX_IMAGE_BYTES = 1024 * 1024; // the page shrinks screenshots to under 400 KB (shrinkImage in web/js/setup.js)

export type RepoStatus = "ok" | "missing_members" | "no_access" | "not_found" | "error";
export type KeyStatus = "ok" | "no_credit" | "invalid" | "model_blocked" | "rate_limited" | "error";

/** A repository as people paste it ("owner/name", "github.com/owner/name", the clone URL, a link to a file). */
export function parseRepo(v: unknown): { owner: string; name: string; url: string } {
  const s = str(v, 300).replace(/^https?:\/\//i, "").replace(/^(www\.)?github\.com\//i, "").replace(/[?#].*$/, "");
  const [owner = "", raw = ""] = s.split("/");
  const name = raw.replace(/\.git$/i, "");
  if (!owner || !name) throw new UserError("Paste your repository's link, like https://github.com/your-name/your-repo.");
  if (!GITHUB_RE.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === "." || name === "..") {
    throw new UserError("That is not a GitHub repository link.");
  }
  return { owner, name, url: `https://github.com/${owner}/${name}` };
}

/**
 * Is every teammate on the repository? collaborators: the logins GitHub lists (the owner may or may not be among
 * them). members: the team, with the GitHub usernames they registered. A member without one can't be checked,
 * so they count as missing.
 */
export function repoVerdict(owner: string, collaborators: string[], members: { name: string; github: string | null }[]):
  { status: RepoStatus; missing: string[] } {
  const have = new Set([owner, ...collaborators].map((x) => x.toLowerCase()));
  const missing = members
    .filter((m) => !m.github || !have.has(m.github.toLowerCase()))
    .map((m) => m.github ?? `${m.name} (no GitHub username)`);
  return { status: missing.length ? "missing_members" : "ok", missing };
}

/** What an OpenAI API answer to the check call says about the key. */
export function keyVerdict(status: number, body: unknown): KeyStatus {
  const err = (body as { error?: { code?: string; type?: string; message?: string } } | null)?.error ?? {};
  const code = `${err.code ?? ""} ${err.type ?? ""}`;
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "invalid";
  if (status === 429) return /insufficient_quota/.test(code) ? "no_credit" : "rate_limited";
  if (status === 404 || (status === 403 && (/model/.test(code) || /model/i.test(err.message ?? "")))) return "model_blocked";
  return "error";
}

export const KEY_MESSAGES: Record<KeyStatus, string> = {
  ok: "The key works and has credit.",
  no_credit: "The key works, but its account has no credit. Add credit on platform.openai.com (Settings > Billing), then check again.",
  invalid: "OpenAI did not accept this key. Copy it again, without spaces, from platform.openai.com/api-keys.",
  model_blocked: `The key can't use ${KEY_CHECK_MODEL}. In the key's project, allow the models the guide uses, then check again.`,
  rate_limited: "OpenAI is busy (rate limit). The key itself looks fine: check again in a minute.",
  error: "We couldn't reach OpenAI to check the key. Try again in a minute.",
};

export const REPO_MESSAGES: Record<RepoStatus, string> = {
  ok: "Every teammate is a collaborator.",
  missing_members: "Some teammates are not collaborators yet. Invite them, and ask them to accept the invitation (github.com/notifications).",
  no_access: "We can't see the repository's collaborators. Add the RTIH checker account as a collaborator, then check again.",
  not_found: "We can't find this repository. Check the link, and add the RTIH checker account as a collaborator if it is private.",
  error: "We couldn't reach GitHub to check. Try again in a minute.",
};

/** Ready for week 1: the repository has the whole team and the key works with credit. */
export const teamReady = (t: { repo_status?: string | null; key_status?: string | null }): boolean =>
  t.repo_status === "ok" && t.key_status === "ok";

/** Seconds to wait before another check, or 0. */
export function waitBeforeCheck(lastIso: string | null | undefined, now = Date.now()): number {
  if (!lastIso) return 0;
  const left = RECHECK_SECONDS - (now - Date.parse(lastIso)) / 1000;
  return left > 0 ? Math.ceil(left) : 0;
}

type CohortWeeks = { status: string; starts_on?: string | null; ends_on?: string | null; outline?: { week: number }[] | null };

/**
 * The cohort's weeks for check-ins. total: from the outline, else from the dates. current: 0 before the cohort
 * starts, the week number while it runs, total after it ends. open: the weeks a team may upload for now, which is
 * week 1 (a team meets before week 1 too) up to the current week.
 */
export function checkinWeeks(c: CohortWeeks, today: string = todayIST()): { total: number; current: number; open: number[] } {
  const fromOutline = Math.max(0, ...(c.outline ?? []).map((o) => Number(o.week) || 0));
  const fromDates = c.starts_on && c.ends_on
    ? Math.floor((Date.parse(`${c.ends_on}T00:00:00Z`) - Date.parse(`${c.starts_on}T00:00:00Z`)) / (7 * 86400000)) + 1 : 0;
  const total = Math.min(52, fromOutline || fromDates);
  if (!total) return { total: 0, current: 0, open: [] };
  const current = !c.starts_on || today < c.starts_on ? 0 : Math.min(total, weekOf(c, today) ?? total);
  const last = Math.min(total, Math.max(1, current));
  return { total, current, open: Array.from({ length: last }, (_, i) => i + 1) };
}

/** The type of an uploaded image from its first bytes, or null when it is not a PNG, JPEG or WebP. */
export function sniffImage(b: Uint8Array): { ext: "png" | "jpg" | "webp"; type: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", type: "image/png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length > 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

export const checkinPath = (college: string, cohort: string, team: string, week: number, ext: string): string =>
  `${college}/${cohort}/${team}/week-${week}.${ext}`;

// ---------------------------------------------------------------- emails at each step

type SetupState = { repo_url?: string | null; repo_status?: string | null; repo_missing?: string[] | null; key_status?: string | null };

/** The emails one check calls for. Only changes count: checking again and finding the same thing sends nothing. */
export type SetupEmail =
  | { kind: "repo_ready" } //                     whole team
  | { kind: "repo_invite"; github: string[] } //  teammates newly found missing from the repository
  | { kind: "repo_problem" } //                   leader: the checker can't see the repository
  | { kind: "key_ready" } //                      whole team (never the key itself)
  | { kind: "key_problem" } //                    leader: no credit, refused, model not allowed
  | { kind: "team_ready" }; //                    whole team: both checks passed, instead of the step's own email

export function setupEmails(before: SetupState, after: SetupState): SetupEmail[] {
  const out: SetupEmail[] = [];
  const sameRepo = before.repo_url === after.repo_url;
  if (after.repo_status && (after.repo_status !== before.repo_status || !sameRepo || after.repo_status === "missing_members")) {
    if (after.repo_status === "ok") out.push({ kind: "repo_ready" });
    if (after.repo_status === "missing_members") {
      const known = new Set(sameRepo && before.repo_status === "missing_members" ? before.repo_missing ?? [] : []);
      const github = (after.repo_missing ?? []).filter((g) => !known.has(g) && !/\(no GitHub username\)$/.test(g));
      if (github.length) out.push({ kind: "repo_invite", github });
    }
    if ((after.repo_status === "no_access" || after.repo_status === "not_found") && (after.repo_status !== before.repo_status || !sameRepo)) {
      out.push({ kind: "repo_problem" });
    }
  }
  if (after.key_status && after.key_status !== before.key_status) {
    if (after.key_status === "ok") out.push({ kind: "key_ready" });
    if (["no_credit", "invalid", "model_blocked"].includes(after.key_status)) out.push({ kind: "key_problem" });
  }
  if (teamReady(after) && !teamReady(before)) {
    return [{ kind: "team_ready" }, ...out.filter((e) => e.kind !== "repo_ready" && e.kind !== "key_ready")];
  }
  return out;
}

/** What a team still has to do before week 1, in words for the reminder email. Empty when it is ready. */
export function setupStepsLeft(t: SetupState, names: Map<string, string> = new Map()): string[] {
  const left: string[] = [];
  if (!t.repo_url) left.push("Create the team's GitHub repository, invite every teammate and the RTIH checker account, and add its link on the cohort page.");
  else if (t.repo_status === "missing_members") {
    left.push(`Not on the repository yet: ${(t.repo_missing ?? []).map((g) => (names.has(g.toLowerCase()) ? `${names.get(g.toLowerCase())} (${g})` : g)).join(", ")}. Accept the invitation at github.com/notifications, then press Check again.`);
  } else if (t.repo_status !== "ok") left.push(REPO_MESSAGES[(t.repo_status ?? "error") as RepoStatus]);
  if (!t.key_status) left.push("Add the team's OpenAI API key on the cohort page.");
  else if (t.key_status !== "ok") left.push(KEY_MESSAGES[t.key_status as KeyStatus]);
  return left;
}

/** The hour in India now (0-23), for "send at 10 am" in the hourly reminder job. */
export const hourIST = (now = Date.now()): number => new Date(now + 5.5 * 3600 * 1000).getUTCHours();
/** Setup reminders go to teams that are not ready this many days before the cohort starts, from 10 am IST. */
export const SETUP_REMINDER_DAYS = [5, 3, 1];
export const REMINDER_HOUR = 10;

/** Is today an automatic setup-reminder day for this cohort? */
export function setupReminderDay(c: { starts_on?: string | null }, today: string = todayIST(), hour = hourIST()): boolean {
  if (!c.starts_on || hour < REMINDER_HOUR) return false;
  const days = Math.round((Date.parse(`${c.starts_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return SETUP_REMINDER_DAYS.includes(days);
}

/** The week whose screenshot is due: from 10 am IST on the 6th day of a cohort week (two days before it ends). */
export function checkinReminderWeek(c: CohortWeeks, today: string = todayIST(), hour = hourIST()): number | null {
  if (!c.starts_on || hour < REMINDER_HOUR) return null;
  const { total, current } = checkinWeeks(c, today);
  if (!current || current > total || (c.ends_on && today > c.ends_on)) return null;
  const day = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${c.starts_on}T00:00:00Z`)) / 86400000) % 7;
  return day >= 5 ? current : null;
}
