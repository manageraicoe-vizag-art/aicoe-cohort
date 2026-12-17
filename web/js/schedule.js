// Session lists for the participant page and the admin: what is next, what has a recording, attendance.

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun 10 Jan, 11:00 am IST", whatever the viewer's own time zone. */
export function istLabel(iso) {
  const d = new Date(Date.parse(iso) + 5.5 * 3600e3);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'} IST`;
}

const end = (s) => Date.parse(s.starts_at) + (s.duration_min ?? 60) * 60e3;

/** live now, upcoming (soonest first), past (latest first), and recordings-only sessions. */
export function split(sessions, now = Date.now()) {
  const out = { live: [], upcoming: [], past: [], recorded: [] };
  for (const s of sessions) {
    if (!s.starts_at) { out.recorded.push(s); continue; }
    const t = Date.parse(s.starts_at);
    if (t <= now && now < end(s)) out.live.push(s);
    else if (t > now) out.upcoming.push(s);
    else out.past.push(s);
  }
  out.upcoming.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  out.past.sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
  out.recorded.sort((a, b) => (a.week ?? 99) - (b.week ?? 99) || a.title.localeCompare(b.title));
  return out;
}

/** The join button opens 15 minutes before the start and closes at the end. */
export function canJoin(s, now = Date.now()) {
  if (!s.starts_at) return false;
  const t = Date.parse(s.starts_at);
  return now >= t - 15 * 60e3 && now < end(s);
}

/** "in 3 days", "in 2 hours", "in 12 minutes", "now" */
export function until(iso, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return 'now';
  const min = Math.round(ms / 60e3);
  if (min < 60) return `in ${min} minute${min === 1 ? '' : 's'}`;
  const h = Math.round(min / 60);
  if (h < 36) return `in ${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `in ${d} day${d === 1 ? '' : 's'}`;
}

/** Group sessions by week number; sessions without a week go last under null. */
export function byWeek(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const k = s.week ?? null;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(s);
  }
  return [...map.entries()].sort(([a], [b]) => (a ?? 1e9) - (b ?? 1e9));
}

/**
 * Attendance for one student: live sessions that have ended, how many they attended, and the share.
 * attendance: [{session_id, student_id}]
 */
export function attendanceSummary(sessions, attendance, studentId, now = Date.now()) {
  const held = sessions.filter((s) => s.kind === 'live' && s.starts_at && end(s) <= now);
  const mine = new Set(attendance.filter((a) => a.student_id === studentId).map((a) => a.session_id));
  const attended = held.filter((s) => mine.has(s.id)).length;
  return { held: held.length, attended, share: held.length ? attended / held.length : null };
}

/** Per session: how many of the cohort's participants attended. */
export function attendanceBySession(sessions, attendance, participants) {
  const ids = new Set(participants.map((p) => p.id));
  const count = new Map();
  for (const a of attendance) if (ids.has(a.student_id)) count.set(a.session_id, (count.get(a.session_id) ?? 0) + 1);
  return sessions.map((s) => ({ id: s.id, attended: count.get(s.id) ?? 0, of: participants.length }));
}

/** A YouTube or Drive link turned into an embeddable player link, or null when it can't be embedded. */
export function embedUrl(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(u.pathname.slice(1))}`;
  if (host === 'youtube.com') {
    const id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|live|shorts)\/([^/?]+)/) || [])[1];
    return id ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}` : null;
  }
  if (host === 'drive.google.com') {
    const id = (u.pathname.match(/\/file\/d\/([^/]+)/) || [])[1];
    return id ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview` : null;
  }
  return null;
}

/** A spreadsheet cell: quoted when needed, and never read as a formula. */
export const csvCell = (v) => {
  const t = String(v ?? '').replace(/^[=+\-@]/, "'$&");
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/**
 * One row per participant, one column per live session that has started (1 = attended), then the totals.
 * people: [{id, reference, name, email, college, team}]
 */
export function attendanceCsv(sessions, attendance, people, now = Date.now()) {
  const held = sessions.filter((s) => s.kind === 'live' && s.starts_at && Date.parse(s.starts_at) <= now)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const present = new Set(attendance.map((a) => `${a.session_id}|${a.student_id}`));
  const head = ['reference', 'name', 'email', 'college', 'team', ...held.map((s) => (s.week ? `week ${s.week}: ${s.title}` : s.title)), 'attended', 'of'];
  const rows = people.map((p) => {
    const marks = held.map((s) => (present.has(`${s.id}|${p.id}`) ? 1 : 0));
    return [p.reference, p.name, p.email, p.college, p.team, ...marks, marks.reduce((a, b) => a + b, 0), held.length];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
