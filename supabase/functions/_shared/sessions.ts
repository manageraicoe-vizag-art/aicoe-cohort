// Live sessions: building a cohort's weekly schedule, and matching a meeting's participant list to the
// registered students for attendance. Pure functions, tested in tests/unit/sessions.test.ts.
import type { OutlineWeek } from "./validate.ts";

export type Planned = { week: number; title: string; starts_at: string; duration_min: number };

const DAY = 86400000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * One live session a week, on `weekday` at `time` India time, from the cohort's start date to its end date.
 * Titles come from the outline ("Week 2 live: RAG") when it has that week.
 */
export function weeklySessions(opts: {
  starts_on: string;
  ends_on?: string | null;
  weeks?: number;
  weekday?: string;
  time?: string;
  duration_min?: number;
  outline?: OutlineWeek[];
}): Planned[] {
  const weekday = WEEKDAYS.indexOf((opts.weekday ?? "sunday").toLowerCase());
  if (weekday < 0) throw new Error(`Unknown weekday: ${opts.weekday}`);
  const time = opts.time ?? "11:00";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`Time must be HH:MM, got ${time}`);
  const start = Date.parse(`${opts.starts_on}T00:00:00Z`);
  if (Number.isNaN(start)) throw new Error(`Bad start date: ${opts.starts_on}`);
  // first matching weekday on or after the start date
  const first = start + ((weekday - new Date(start).getUTCDay() + 7) % 7) * DAY;
  const end = opts.ends_on ? Date.parse(`${opts.ends_on}T00:00:00Z`) : null;
  const max = opts.weeks ?? (end !== null ? Math.floor((end - first) / (7 * DAY)) + 1 : 4);
  const out: Planned[] = [];
  for (let i = 0; i < Math.min(max, 52); i++) {
    const day = first + i * 7 * DAY;
    if (end !== null && day > end) break;
    const week = Math.floor((day - start) / (7 * DAY)) + 1;
    const plan = opts.outline?.find((w) => w.week === week);
    const date = new Date(day).toISOString().slice(0, 10);
    out.push({
      week,
      title: plan ? `Week ${week} live: ${plan.label || plan.title}` : `Week ${week} live session`,
      starts_at: new Date(`${date}T${time}:00+05:30`).toISOString(),
      duration_min: opts.duration_min ?? 60,
    });
  }
  return out;
}

/** Leave out planned sessions that already exist (same week, or the same start time). */
export function missingSessions(planned: Planned[], existing: { week: number | null; starts_at: string | null }[]): Planned[] {
  const weeks = new Set(existing.map((e) => e.week).filter((w) => w !== null));
  const times = new Set(existing.map((e) => (e.starts_at ? new Date(e.starts_at).getTime() : null)).filter((t) => t !== null));
  return planned.filter((p) => !weeks.has(p.week) && !times.has(new Date(p.starts_at).getTime()));
}

export type Person = { id: string; name: string; email: string; github?: string | null };
export type AttendanceMatch = { matched: { id: string; line: string; by: "email" | "github" | "name" }[]; unmatched: string[]; ambiguous: string[] };

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9@.+\- ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Match a pasted participant list (Google Meet / Zoom export, or one name or email per line) to students.
 * Emails match exactly; otherwise a GitHub username; otherwise a full name that only one student has.
 * Lines that are clearly not people (headers, the host, blank lines) are skipped quietly.
 */
export function matchAttendance(pasted: string, people: Person[]): AttendanceMatch {
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p]));
  const byGithub = new Map(people.filter((p) => p.github).map((p) => [p.github!.toLowerCase(), p]));
  const byName = new Map<string, Person[]>();
  for (const p of people) {
    const k = norm(p.name);
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const res: AttendanceMatch = { matched: [], unmatched: [], ambiguous: [] };
  const seen = new Set<string>();
  const add = (p: Person, line: string, by: "email" | "github" | "name") => {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    res.matched.push({ id: p.id, line, by });
  };

  for (const raw of pasted.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^(name|participant|full name|attendee)s?\b/i.test(line) || /\((host|me|guest)\)/i.test(line)) continue;
    const cells = line.split(/\t|,|;/).map((c) => c.trim()).filter(Boolean);
    const emails = cells.flatMap((c) => c.match(/[^\s<>()"']+@[^\s<>()"']+\.[a-z]{2,}/gi) ?? []).map((e) => e.toLowerCase());
    const byMail = emails.map((e) => byEmail.get(e)).find(Boolean);
    if (byMail) { add(byMail, line, "email"); continue; }

    const handle = cells.map((c) => c.replace(/^@/, "").toLowerCase()).map((c) => byGithub.get(c)).find(Boolean);
    if (handle) { add(handle, line, "github"); continue; }

    // the name is usually the first cell; Meet adds " (Presenting)" and similar
    const name = norm((cells[0] ?? line).replace(/\(.*?\)/g, ""));
    const hits = byName.get(name) ?? [];
    if (hits.length === 1) add(hits[0], line, "name");
    else if (hits.length > 1) res.ambiguous.push(line);
    else res.unmatched.push(line);
  }
  return res;
}

/** Sessions that start within the next `hours` and have not had a reminder yet. */
export function dueForReminder<T extends { starts_at: string | null; reminded_at: string | null; published: boolean }>(
  sessions: T[], now: number = Date.now(), hours = 24,
): T[] {
  return sessions.filter((s) => {
    if (!s.published || s.reminded_at || !s.starts_at) return false;
    const t = Date.parse(s.starts_at);
    return t > now && t - now <= hours * 3600000;
  });
}

/** "Sun 10 Jan, 11:00 am IST" */
export function istLabel(iso: string): string {
  const d = new Date(Date.parse(iso) + 5.5 * 3600000);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${hh}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"} IST`;
}
