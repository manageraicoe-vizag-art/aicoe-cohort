// Checks for what students and staff send. The register page runs the same checks, but the page can be
// bypassed, so the server checks again here. Pure functions: no database, no Deno.
import { UserError } from "./errors.ts";
import { collegeKey, GITHUB_RE, githubUser, isDate, isEmail, mobile, multiline, RATINGS, safeText, SLUG_RE, str, url } from "./text.ts";

/** The college id students pick when theirs isn't listed; they type its name in college_other. */
export const OTHER_COLLEGE = "other";
export const YEARS = ["1st year", "2nd year", "3rd year", "4th year", "5th year", "PG"];
export const KINDS = ["live", "recorded"] as const;
export const COHORT_STATUSES = ["draft", "open", "running", "completed", "archived"] as const;

export type Registration = {
  cohort_id: string;
  college_id: string;
  college_other: string | null;
  name: string;
  student_id: string;
  email: string;
  phone: string;
  year: string;
  branch: string;
  github: string;
  knows: string | null;
  consent_share_phone: boolean;
  consent_startups: boolean;
  consent_data: boolean;
  coding: number;
  data: number;
  ui: number;
  writing: number;
  presenting: number;
  github_comfort: number;
};

/** The college name a student typed under "Other", cleaned. It must be a college's name, not the student's own. */
export function typedCollege(v: unknown, studentName: string): string {
  const name = safeText(str(v, 120)).replace(/\s+/g, " ");
  if (name.length < 2) throw new UserError("Enter the name of your college.");
  if (collegeKey(name) === collegeKey(studentName)) throw new UserError("That is your own name. Enter the name of your college.");
  return name;
}

/** Each detail of a student as an admin corrects it: the same rules as registration() below, worded for staff. */
const DETAIL = {
  name: (v: unknown) => {
    const name = safeText(str(v, 80));
    if (name.length < 2) throw new UserError("Enter the full name.");
    return name;
  },
  student_id: (v: unknown) => {
    const id = safeText(str(v, 30)).toUpperCase();
    if (!id) throw new UserError("Enter the college student ID.");
    return id;
  },
  email: (v: unknown) => {
    const email = str(v, 100).toLowerCase();
    if (!isEmail(email)) throw new UserError("Enter a valid email address.");
    return email;
  },
  phone: (v: unknown) => {
    const phone = mobile(v);
    if (!/^[6-9]\d{9}$/.test(phone)) throw new UserError("Enter a 10-digit Indian mobile number.");
    return phone;
  },
  year: (v: unknown) => {
    const year = str(v, 30);
    if (!YEARS.includes(year)) throw new UserError("Choose the year and branch.");
    return year;
  },
  branch: (v: unknown) => {
    const branch = safeText(str(v, 60));
    if (!branch) throw new UserError("Choose the year and branch.");
    return branch;
  },
  github: (v: unknown) => {
    const github = githubUser(v).slice(0, 39);
    if (!github) throw new UserError("Enter the GitHub username. Create one free at github.com.");
    if (!GITHUB_RE.test(github)) throw new UserError("That GitHub username is not valid.");
    return github;
  },
  knows: (v: unknown) => safeText(str(v, 300).toLowerCase()) || null,
};

/**
 * What an admin changes in a student's details: only the fields given, each with the registration form's checks.
 * The college is returned as given (the function knows the list). Consents are the student's own and can't be changed.
 */
export function studentEdit(b: Record<string, unknown>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, check] of Object.entries(DETAIL)) if (k in b) out[k] = check(b[k]);
  for (const k of RATINGS) {
    if (!(k in b)) continue;
    out[k] = Number(b[k]);
    if (![1, 2, 3].includes(out[k] as number)) throw new UserError("Each skill is 1, 2 or 3.");
  }
  if ("college_id" in b) {
    out.college_id = str(b.college_id, 40);
    if (!out.college_id) throw new UserError("Choose the college from the list.");
    out.college_other = out.college_id === OTHER_COLLEGE ? str(b.college_other, 120) : null;
  }
  if (!Object.keys(out).length) throw new UserError("Nothing has changed.");
  return out;
}

/** A registration form, cleaned and checked. Throws UserError with the first problem found. */
export function registration(b: Record<string, unknown>): Registration {
  const st: Registration = {
    cohort_id: str(b.cohort_id, 40),
    college_id: str(b.college_id, 40),
    college_other: null,
    name: safeText(str(b.name, 80)),
    student_id: safeText(str(b.student_id, 30)).toUpperCase(),
    email: str(b.email, 100).toLowerCase(),
    phone: mobile(b.phone),
    year: str(b.year, 30),
    branch: safeText(str(b.branch, 60)),
    github: githubUser(b.github).slice(0, 39),
    knows: safeText(str(b.knows, 300).toLowerCase()) || null,
    consent_share_phone: b.consent_share_phone === true,
    consent_startups: b.consent_startups === true,
    consent_data: b.consent_data === true,
    coding: 0, data: 0, ui: 0, writing: 0, presenting: 0, github_comfort: 0,
  };
  for (const k of RATINGS) st[k] = Number(b[k]);

  if (!SLUG_RE.test(st.cohort_id)) throw new UserError("Choose the cohort you are registering for.");
  if (!st.college_id) throw new UserError("Choose your college from the list.");
  if (st.name.length < 2) throw new UserError("Enter your full name.");
  if (st.college_id === OTHER_COLLEGE) st.college_other = typedCollege(b.college_other, st.name);
  if (!st.student_id) throw new UserError("Enter your college student ID.");
  if (!isEmail(st.email)) throw new UserError("Enter a valid email address.");
  if (!/^[6-9]\d{9}$/.test(st.phone)) throw new UserError("Enter a 10-digit Indian mobile number.");
  if (!YEARS.includes(st.year) || !st.branch) throw new UserError("Choose your year and branch.");
  if (!st.github) throw new UserError("Enter your GitHub username. Create one free at github.com.");
  if (!GITHUB_RE.test(st.github)) throw new UserError("That GitHub username is not valid.");
  if (RATINGS.some((k) => ![1, 2, 3].includes(st[k]))) throw new UserError("Rate yourself on every skill.");
  if (!st.consent_data) throw new UserError("Please agree to the data notice so we can process your registration.");
  return st;
}

export type OutlineWeek = { week: number; label: string; title: string };

export type CohortInput = {
  id: string;
  name: string;
  headline: string | null;
  summary: string | null;
  status: (typeof COHORT_STATUSES)[number];
  registration_deadline: string | null;
  starts_on: string | null;
  ends_on: string | null;
  outline: OutlineWeek[];
  session_info: string;
  session_link: string | null;
  guide_link: string | null;
  seat_limit: number | null;
  team_size: number;
  sort: number;
};

/** "1 | Data | Build a database" lines, or [{week,label,title}] objects, as a clean outline. */
export function outline(v: unknown): OutlineWeek[] {
  const rows: unknown[] = Array.isArray(v)
    ? v
    : typeof v === "string"
      ? v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [week, label, ...title] = l.split("|").map((x) => x.trim());
        return { week, label, title: title.join(" | ") };
      })
      : [];
  const out = rows.slice(0, 26).map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const week = Number(o.week) || i + 1;
    return { week, label: str(o.label, 20), title: str(o.title, 120) };
  });
  for (const w of out) {
    if (!Number.isInteger(w.week) || w.week < 1 || w.week > 52) throw new UserError("Outline: each week number must be between 1 and 52.");
    if (!w.title) throw new UserError(`Outline: week ${w.week} needs a title (write it as "week | label | title").`);
  }
  if (new Set(out.map((w) => w.week)).size !== out.length) throw new UserError("Outline: a week number is used twice.");
  return out.sort((a, b) => a.week - b.week);
}

const optDate = (v: unknown, label: string): string | null => {
  const s = str(v, 10);
  if (!s) return null;
  if (!isDate(s)) throw new UserError(`${label}: use a real date.`);
  return s;
};

const optUrl = (v: unknown, label: string): string | null => {
  const u = url(v);
  if (u === null) throw new UserError(`${label}: enter a full link starting with https://`);
  return u || null;
};

/** A cohort as an admin edits it. */
export function cohort(c: Record<string, unknown>): CohortInput {
  const row: CohortInput = {
    id: str(c.id, 40).toLowerCase(),
    name: str(c.name, 120),
    headline: str(c.headline, 120) || null,
    summary: multiline(c.summary, 600) || null,
    status: (COHORT_STATUSES as readonly string[]).includes(str(c.status, 20)) ? (str(c.status, 20) as CohortInput["status"]) : "draft",
    registration_deadline: optDate(c.registration_deadline, "Registration deadline"),
    starts_on: optDate(c.starts_on, "Start date"),
    ends_on: optDate(c.ends_on, "End date"),
    outline: outline(c.outline),
    session_info: str(c.session_info, 200) || "Sundays, 11:00 am to 12:00 pm IST (optional, recorded)",
    session_link: optUrl(c.session_link, "Session link"),
    guide_link: optUrl(c.guide_link, "Guide link"),
    seat_limit: Number(c.seat_limit) > 0 ? Math.floor(Number(c.seat_limit)) : null,
    team_size: [2, 3, 4, 5, 6].includes(Number(c.team_size)) ? Number(c.team_size) : 4,
    sort: Number.isFinite(Number(c.sort)) ? Math.trunc(Number(c.sort)) : 0,
  };
  if (!SLUG_RE.test(row.id)) throw new UserError("Cohort id: 3 to 40 lowercase letters, digits or hyphens, e.g. ai-builders-mar-2027.");
  if (row.name.length < 3) throw new UserError("Cohort name is required.");
  if (row.starts_on && row.ends_on && row.ends_on < row.starts_on) throw new UserError("The end date is before the start date.");
  if (row.registration_deadline && row.ends_on && row.registration_deadline > row.ends_on) {
    throw new UserError("Registration can't close after the cohort ends.");
  }
  if (row.status === "open" && !row.starts_on) throw new UserError("Set a start date before opening registration.");
  return row;
}

export type SessionInput = {
  cohort_id: string;
  week: number | null;
  title: string;
  kind: (typeof KINDS)[number];
  starts_at: string | null;
  duration_min: number;
  join_url: string | null;
  recording_url: string | null;
  resources_url: string | null;
  summary: string | null;
  published: boolean;
};

/** "2027-01-10T11:00" typed in the admin (India time), or a full ISO time, as an ISO timestamp. */
export function istDateTime(v: unknown): string | null {
  const s = str(v, 40);
  if (!s) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/.exec(s);
  const iso = local ? `${local[1]}T${local[2]}:${local[3]}:00+05:30` : s;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || (local && !isDate(local[1]))) throw new UserError("Session time: use a real date and time.");
  return d.toISOString();
}

export function session(b: Record<string, unknown>): SessionInput {
  const kind = b.kind === "recorded" ? "recorded" : "live";
  const week = str(String(b.week ?? ""), 3);
  const row: SessionInput = {
    cohort_id: str(b.cohort_id, 40),
    week: week ? Number(week) : null,
    title: str(b.title, 140),
    kind,
    starts_at: istDateTime(b.starts_at),
    duration_min: Number(b.duration_min) || 60,
    join_url: optUrl(b.join_url, "Meeting link"),
    recording_url: optUrl(b.recording_url, "Recording link"),
    resources_url: optUrl(b.resources_url, "Resources link"),
    summary: multiline(b.summary, 2000) || null,
    published: b.published === true,
  };
  if (!SLUG_RE.test(row.cohort_id)) throw new UserError("Choose a cohort first.");
  if (row.week !== null && (!Number.isInteger(row.week) || row.week < 1 || row.week > 52)) throw new UserError("Week: a number from 1 to 52, or empty.");
  if (row.title.length < 3) throw new UserError("Give the session a title.");
  if (row.kind === "live" && !row.starts_at) throw new UserError("A live session needs a date and time.");
  if (row.kind === "recorded" && !row.recording_url) throw new UserError("A recorded session needs its recording link.");
  if (row.duration_min < 10 || row.duration_min > 480) throw new UserError("Duration: 10 to 480 minutes.");
  return row;
}

export function announcement(b: Record<string, unknown>) {
  const row = {
    cohort_id: str(b.cohort_id, 40),
    title: str(b.title, 140),
    body: multiline(b.body, 4000),
    pinned: b.pinned === true,
  };
  if (!SLUG_RE.test(row.cohort_id)) throw new UserError("Choose a cohort first.");
  if (row.title.length < 3) throw new UserError("Give the announcement a title.");
  if (!row.body) throw new UserError("Write the announcement.");
  return row;
}

/** An email an admin writes to students: a subject and the message. */
export function message(b: Record<string, unknown>) {
  const m = { subject: str(b.subject, 140), body: multiline(b.body, 4000) };
  if (m.subject.length < 3) throw new UserError("Give the email a subject.");
  if (!m.body) throw new UserError("Write the message.");
  return m;
}

export type ParticipantChange =
  | { action: "update_github"; github: string }
  | { action: "update_college"; college_id: string; college_other: unknown }
  | { action: "withdraw"; reason: string | null };

/** What a signed-in participant may change about their own registration. */
export function participantChange(b: Record<string, unknown>): ParticipantChange {
  if (!SLUG_RE.test(str(b.cohort_id, 40))) throw new UserError("Choose a cohort first.");
  if (b.action === "update_github") {
    const github = githubUser(b.github).slice(0, 39);
    if (!github) throw new UserError("Enter your GitHub username.");
    if (!GITHUB_RE.test(github)) throw new UserError("That GitHub username is not valid.");
    return { action: "update_github", github };
  }
  // the typed name is checked against the student's own name by the function, which knows it (typedCollege)
  if (b.action === "update_college") {
    const college_id = str(b.college_id, 40);
    if (!college_id) throw new UserError("Choose your college from the list.");
    return { action: "update_college", college_id, college_other: college_id === OTHER_COLLEGE ? b.college_other : null };
  }
  if (b.action === "withdraw") {
    if (b.confirm !== true) throw new UserError("Please confirm that you want to withdraw.");
    return { action: "withdraw", reason: safeText(str(b.reason, 300)) || null };
  }
  throw new UserError("Unknown action.");
}
