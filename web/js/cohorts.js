// Cohort phases and dates for the public pages. The same rules as supabase/functions/_shared/cohorts.ts,
// which the register function uses: keep the two in step (tests/unit/cohorts.test.ts checks they agree).

export const todayIST = (now = Date.now()) => new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10);

/** draft | registering | starting | running | completed | archived */
export function phase(c, today = todayIST()) {
  if (c.status === 'draft') return 'draft';
  if (c.status === 'archived') return 'archived';
  if (c.status === 'completed') return 'completed';
  if (c.ends_on && today > c.ends_on) return 'completed';
  if (c.status === 'open' && !(c.registration_deadline && today > c.registration_deadline)) return 'registering';
  if (c.starts_on && today < c.starts_on) return 'starting';
  return 'running';
}

export const PHASE_LABEL = {
  registering: 'Registration open', starting: 'Starting soon', running: 'Running now',
  completed: 'Completed', archived: 'Archived', draft: 'Draft',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-10" -> "10 Jan 2027" */
export function fmtDay(d) {
  if (!d) return 'To be announced';
  const [y, m, day] = d.split('-').map(Number);
  return `${day} ${MONTHS[m - 1]} ${y}`;
}

/** "10 Jan to 31 Jan 2027", shortened when both dates share a year. */
export function fmtRange(a, b) {
  if (!a) return 'Dates to be announced';
  if (!b) return `From ${fmtDay(a)}`;
  const [ya] = a.split('-'), [yb] = b.split('-');
  return ya === yb ? `${fmtDay(a).replace(/ \d{4}$/, '')} to ${fmtDay(b)}` : `${fmtDay(a)} to ${fmtDay(b)}`;
}

/** Number of weeks from start to end, rounded up; null without both dates. */
export function weeks(c) {
  if (!c.starts_on || !c.ends_on) return null;
  const days = (Date.parse(`${c.ends_on}T00:00:00Z`) - Date.parse(`${c.starts_on}T00:00:00Z`)) / 86400e3 + 1;
  return Math.max(1, Math.ceil(days / 7));
}

/** Cohorts for the landing page, in the order they are shown: open first, then running, then the rest. */
export function forLanding(cohorts, today = todayIST()) {
  const order = { registering: 0, starting: 1, running: 2, completed: 3 };
  return cohorts
    .map((c) => ({ ...c, phase: phase(c, today) }))
    .filter((c) => c.phase in order)
    .sort((a, b) => order[a.phase] - order[b.phase] || (a.sort ?? 0) - (b.sort ?? 0) ||
      (a.phase === 'completed' ? String(b.starts_on).localeCompare(String(a.starts_on)) : String(a.starts_on).localeCompare(String(b.starts_on))));
}

/** The countdown target for a cohort page: registration close, then the start. */
export function countdownTarget(c, now = Date.now()) {
  const p = phase(c, todayIST(now));
  if (p === 'registering' && c.registration_deadline) return { label: 'Registration closes in', at: Date.parse(`${c.registration_deadline}T23:59:59+05:30`) };
  if ((p === 'registering' || p === 'starting') && c.starts_on) {
    const at = Date.parse(`${c.starts_on}T00:00:00+05:30`);
    if (at > now) return { label: 'Cohort starts in', at };
  }
  return null;
}

/** Days, hours, minutes and seconds until `at`, never negative. */
export function remaining(at, now = Date.now()) {
  const t = Math.max(0, Math.floor((at - now) / 1000));
  return { d: Math.floor(t / 86400), h: Math.floor(t / 3600) % 24, m: Math.floor(t / 60) % 60, s: t % 60 };
}

/** The cohort week that `today` falls in (1 = the week starting on starts_on), or null outside the cohort. */
export function currentWeek(c, today = todayIST()) {
  if (!c.starts_on || today < c.starts_on || (c.ends_on && today > c.ends_on)) return null;
  return Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${c.starts_on}T00:00:00Z`)) / (7 * 86400e3)) + 1;
}
