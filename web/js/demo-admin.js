// The admin without Supabase (js/config.js still has placeholders): no sign-in, sample data kept in memory, and
// every admin action carried out on it the way supabase/functions/staff does it. Nothing is emailed; emails are
// only written to the Emails tab. Reloading the page starts again from the sample data.
// Never used once the site is configured.
import { DEMO_ANNOUNCEMENTS, DEMO_COHORTS, DEMO_SESSIONS } from './demo.js';
import { KEY_ROLE, ROLES, TEAM_NAMES } from './teams.js';

const DAY = 86400e3;
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const ist = (date, time = '11:00') => new Date(`${date}T${time}:00+05:30`).toISOString();
const fail = (msg) => { throw new Error(msg); };

export const DEMO_STAFF = {
  admin: { email: 'admin@demo.test', name: 'Demo Admin', role: 'admin', college_id: null },
  coordinator: { email: 'coord@demo-a.test', name: 'Demo Coordinator', role: 'coordinator', college_id: 'demo-a' },
};

// ------------------------------------------------------------ sample data
function sampleData() {
  const colleges = [
    { id: 'demo-a', name: 'Demo Engineering College', seat_limit: 120, active: true },
    { id: 'demo-b', name: 'Sample Institute of Technology', seat_limit: null, active: true },
  ];
  const first = ['Aarav', 'Diya', 'Kiran', 'Meera', 'Rahul', 'Sai', 'Priya', 'Vikram', 'Ananya', 'Rohit', 'Lakshmi', 'Arjun'];
  const years = ['1st year', '2nd year', '3rd year', '4th year'];
  const branches = ['CSE', 'ECE', 'IT', 'EEE', 'Mechanical'];
  let ref = 1;
  const tag = (cohort) => cohort.split('-').at(-2); // jan, mar, nov
  const student = (cohort, college, i, extra = {}) => ({
    id: uid(), reference: `AB-${String(ref++).padStart(5, '0')}`, cohort_id: cohort, college_id: college,
    name: `${first[i % first.length]} ${['Rao', 'Reddy', 'Varma', 'Naidu', 'Sharma', 'Kumar'][(i + Math.floor(i / first.length)) % 6]}`, // unique for i < 72
    student_id: `${college.slice(-1).toUpperCase()}${String(21000 + i)}`, email: `student${i}.${tag(cohort)}@example.test`,
    phone: `9${String(100000000 + i * 7919).slice(-9)}`, year: years[i % 4], branch: branches[i % 5],
    github: i % 9 === 4 ? null : `demo-${tag(cohort)}-${i}`,
    coding: 1 + (i % 3), data: 1 + (Math.floor(i / 2) % 3), ui: 1 + (Math.floor(i / 3) % 3), writing: 1 + (Math.floor(i / 5) % 3),
    presenting: 1 + (Math.floor(i / 7) % 3), github_comfort: 1 + ((i + 1) % 3), knows: i === 3 ? `student5.${tag(cohort)}@example.test` : null,
    consent_share_phone: i % 3 !== 0, consent_startups: i % 2 === 0, status: 'confirmed', team_id: null, team_role: null,
    created_at: new Date(Date.parse('2026-12-01T09:00:00Z') + i * 3.3 * 3600e3).toISOString(), ...extra,
  });

  // January: registering. 16 + 8 students, one withdrawn, no teams yet: generate them under Teams and keys.
  const jan = 'ai-builders-jan-2027';
  const students = [
    ...Array.from({ length: 16 }, (_, i) => student(jan, 'demo-a', i)),
    ...Array.from({ length: 8 }, (_, i) => student(jan, 'demo-b', 16 + i)),
  ];
  students[7].status = 'withdrawn';
  // March: a few early registrations.
  students.push(...Array.from({ length: 5 }, (_, i) => student('agents-mar-2027', i < 3 ? 'demo-a' : 'demo-b', i)));

  // November: completed. 12 students at one college in 3 published teams with keys, 5 sessions held, attendance taken.
  const nov = 'ai-foundations-nov-2026';
  const novStudents = Array.from({ length: 12 }, (_, i) => student(nov, 'demo-a', i, { created_at: '2026-10-20T10:00:00Z' }));
  const teams = [0, 1, 2].map((t) => ({
    id: uid(), cohort_id: nov, college_id: 'demo-a', number: t + 1, name: TEAM_NAMES[t], status: 'published',
    key_last4: t < 2 ? ['a1F9', '7kQ2'][t] : null, key_sent_at: t === 0 ? '2026-10-30T06:00:00Z' : null,
    published_at: '2026-10-28T06:00:00Z', created_at: '2026-10-27T06:00:00Z', has_key: t < 2,
  }));
  novStudents.forEach((s, i) => { s.team_id = teams[i % 3].id; s.team_role = ROLES[Math.floor(i / 3) % 4]; });
  students.push(...novStudents);

  const sessions = [];
  for (const [cohortId, list] of Object.entries(DEMO_SESSIONS)) {
    for (const s of list) sessions.push({ ...s, id: uid(), cohort_id: cohortId, join_url: null, reminded_at: null });
  }
  // Week 3 is still a draft, so Publish all has something to do.
  const w3 = sessions.find((s) => s.cohort_id === jan && s.week === 3); if (w3) w3.published = false;
  const attendance = [];
  ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'].forEach((d, w) => {
    const s = { id: uid(), cohort_id: nov, week: w + 1, title: `Week ${w + 1} live session`, kind: 'live', starts_at: ist(d), duration_min: 60,
      recording_url: w < 3 ? `https://example.com/recordings/foundations-week-${w + 1}` : null, resources_url: null, join_url: null,
      summary: ['Python basics', 'Working with data', 'Your first model', 'Evaluating a model', 'Showcase'][w], published: true, reminded_at: ist(d, '09:00') };
    sessions.push(s);
    novStudents.forEach((st, i) => { if ((i + w) % 4 !== 0) attendance.push({ session_id: s.id, student_id: st.id, source: 'import', created_at: s.starts_at }); });
  });

  const announcements = [];
  for (const [cohortId, list] of Object.entries(DEMO_ANNOUNCEMENTS)) {
    for (const a of list) announcements.push({ ...a, id: uid(), cohort_id: cohortId, created_by: DEMO_STAFF.admin.email, emailed_at: null });
  }
  announcements.push({ id: uid(), cohort_id: nov, title: 'Certificates are on the way', body: 'Thank you for a great cohort. Certificates go out this week.',
    pinned: false, created_at: '2026-12-01T10:00:00Z', created_by: DEMO_STAFF.admin.email, emailed_at: '2026-12-01T10:00:00Z' });

  const email_log = students.filter((s) => s.cohort_id === jan).map((s, i) => ({
    id: i + 1, student_id: s.id, team_id: null, college_id: s.college_id, cohort_id: s.cohort_id, kind: 'welcome', to_email: s.email,
    status: i === 5 ? 'failed' : 'sent', error: i === 5 ? 'Mailbox not found' : null, created_at: s.created_at,
  }));

  return {
    cohorts: DEMO_COHORTS.map((c) => ({ ...c, seat_limit: null, guide_link: null })),
    colleges, students, teams, sessions, attendance, announcements, email_log,
    staff: [DEMO_STAFF.admin, DEMO_STAFF.coordinator, { email: 'coord@demo-b.test', name: 'Second Coordinator', role: 'coordinator', college_id: 'demo-b' }],
    settings: [{ id: 1, contact: 'head.aicoe-vizag@rtih.co.in', site_url: 'https://cohort.aicoe-vizag.rtih.co.in', retention_days: 90 }],
  };
}

// ------------------------------------------------------------ a stand-in for supabase-js's query builder
class Query {
  constructor(db, table) { this.db = db; this.table = table; this.filters = []; this.orders = []; this.mode = 'many'; this.slice = null; }
  select() { return this; }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this; }
  or(expr) { // "cohort_id.eq.x,cohort_id.is.null"
    const parts = expr.split(',').map((p) => {
      const [k, op, ...rest] = p.split('.'); const v = rest.join('.');
      return (r) => (op === 'eq' ? String(r[k]) === v : op === 'is' && v === 'null' ? r[k] == null : false);
    });
    this.filters.push((r) => parts.some((f) => f(r))); return this;
  }
  order(k, { ascending = true, nullsFirst = !ascending } = {}) { this.orders.push({ k, ascending, nullsFirst }); return this; }
  range(a, b) { this.slice = [a, b + 1]; return this; }
  limit(n) { this.slice = [0, n]; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }
  run() {
    let rows = (this.db[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)));
    rows = rows.map((r, i) => [r, i]).sort(([a, ia], [b, ib]) => {
      for (const { k, ascending, nullsFirst } of this.orders) {
        const x = a[k], y = b[k];
        if (x == null && y == null) continue;
        if (x == null) return nullsFirst ? -1 : 1;
        if (y == null) return nullsFirst ? 1 : -1;
        if (x < y) return ascending ? -1 : 1;
        if (x > y) return ascending ? 1 : -1;
      }
      return ia - ib;
    }).map(([r]) => r);
    if (this.slice) rows = rows.slice(...this.slice);
    rows = structuredClone(rows);
    if (this.mode === 'many') return { data: rows, error: null };
    if (this.mode === 'single' && rows.length !== 1) return { data: null, error: { message: 'Not found' } };
    return { data: rows[0] ?? null, error: null };
  }
  then(ok, err) { return Promise.resolve().then(() => this.run()).then(ok, err); }
}

// ------------------------------------------------------------ the staff function, on the sample data
function weeklySessions({ starts_on, ends_on, weekday = 'sunday', time = '11:00', duration_min = 60, outline = [] }) {
  const wd = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(weekday);
  if (wd < 0) fail(`Unknown weekday: ${weekday}`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(`Time must be HH:MM, got ${time}`);
  const start = Date.parse(`${starts_on}T00:00:00Z`);
  const firstDay = start + ((wd - new Date(start).getUTCDay() + 7) % 7) * DAY;
  const end = ends_on ? Date.parse(`${ends_on}T00:00:00Z`) : firstDay + 3 * 7 * DAY;
  const out = [];
  for (let day = firstDay; day <= end && out.length < 52; day += 7 * DAY) {
    const week = Math.floor((day - start) / (7 * DAY)) + 1;
    const plan = outline.find((w) => w.week === week);
    out.push({ week, title: plan ? `Week ${week} live: ${plan.label || plan.title}` : `Week ${week} live session`,
      starts_at: ist(new Date(day).toISOString().slice(0, 10), time), duration_min });
  }
  return out;
}

function matchAttendance(pasted, people) {
  const norm = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9@.+\- ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p]));
  const byGithub = new Map(people.filter((p) => p.github).map((p) => [p.github.toLowerCase(), p]));
  const byName = new Map();
  for (const p of people) byName.set(norm(p.name), [...(byName.get(norm(p.name)) ?? []), p]);
  const res = { matched: [], unmatched: [], ambiguous: [] }, seen = new Set();
  const add = (p, line, by) => { if (!seen.has(p.id)) { seen.add(p.id); res.matched.push({ id: p.id, name: p.name, line, by }); } };
  for (const raw of pasted.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^(name|participant|full name|attendee)s?\b/i.test(line) || /\((host|me|guest)\)/i.test(line)) continue;
    const cells = line.split(/\t|,|;/).map((c) => c.trim()).filter(Boolean);
    const mail = cells.flatMap((c) => c.match(/[^\s<>()"']+@[^\s<>()"']+\.[a-z]{2,}/gi) ?? []).map((e) => byEmail.get(e.toLowerCase())).find(Boolean);
    if (mail) { add(mail, line, 'email'); continue; }
    const gh = cells.map((c) => byGithub.get(c.replace(/^@/, '').toLowerCase())).find(Boolean);
    if (gh) { add(gh, line, 'github'); continue; }
    const hits = byName.get(norm((cells[0] ?? line).replace(/\(.*?\)/g, ''))) ?? [];
    if (hits.length === 1) add(hits[0], line, 'name'); else if (hits.length > 1) res.ambiguous.push(line); else res.unmatched.push(line);
  }
  return res;
}

function staffActions(db, me) {
  const adminOnly = () => { if (me.role !== 'admin') fail('Only an RTIH admin can do this.'); };
  const ownCollege = (college) => { if (me.role !== 'admin' && me.college_id !== college) fail('That student is not at your college.'); };
  const find = (table, id, what) => db[table].find((r) => r.id === id) ?? fail(`${what} not found.`);
  const cohort = (id) => find('cohorts', id, 'Cohort');
  const optUrl = (v, label) => { const s = String(v ?? '').trim(); if (!s) return null; if (!/^https:\/\/\S+\.\S+/.test(s)) fail(`${label}: enter a full link starting with https://`); return s; };
  const participants = (cohortId) => db.students.filter((s) => s.cohort_id === cohortId && s.status !== 'withdrawn');
  const log = (kind, people, extra = {}) => {
    for (const p of people) {
      db.email_log.push({ id: db.email_log.length + 1, student_id: p.id, team_id: p.team_id ?? null, college_id: p.college_id, cohort_id: p.cohort_id,
        kind, to_email: p.email, status: 'skipped', error: 'Demo: logged, not sent', created_at: nowIso(), ...extra });
    }
    return { emails_sent: people.length, emails_failed: 0 };
  };
  const mark = (sessionId, ids, source) => {
    let n = 0;
    for (const id of ids) {
      if (db.attendance.some((a) => a.session_id === sessionId && a.student_id === id)) continue;
      db.attendance.push({ session_id: sessionId, student_id: id, source, created_at: nowIso() }); n++;
    }
    return n;
  };

  return {
    withdraw({ student_id }) {
      const st = find('students', student_id, 'Student'); ownCollege(st.college_id);
      if (st.team_id && db.teams.find((t) => t.id === st.team_id)?.status === 'published') fail('This student is in a published team. Ask an RTIH admin.');
      Object.assign(st, { status: 'withdrawn', team_id: null, team_role: null });
      return { status: 'withdrawn' };
    },
    resend({ student_id }) {
      const st = find('students', student_id, 'Student'); ownCollege(st.college_id);
      if (st.status === 'withdrawn') fail('This student has withdrawn.');
      log('resend_welcome', [st]);
      return { email: 'logged under Emails (demo: nothing is sent)' };
    },
    save_teams({ cohort_id, college_id, teams }) {
      adminOnly(); cohort(cohort_id);
      const old = db.teams.filter((t) => t.cohort_id === cohort_id && t.college_id === college_id && t.status === 'draft');
      const taken = new Set(db.teams.filter((t) => t.cohort_id === cohort_id && !old.includes(t)).map((t) => t.name));
      if (teams.some((t) => taken.has(t.name))) fail('A team name is already used in this cohort. Generate again or rename.');
      for (const s of db.students) if (old.some((t) => t.id === s.team_id)) Object.assign(s, { team_id: null, team_role: null });
      db.teams = db.teams.filter((t) => !old.includes(t));
      for (const t of teams) {
        const row = { id: uid(), cohort_id, college_id, number: t.number, name: t.name, status: 'draft', key_last4: null, key_sent_at: null, published_at: null, created_at: nowIso(), has_key: false };
        db.teams.push(row);
        for (const m of t.members) Object.assign(find('students', m.student, 'Student'), { team_id: row.id, team_role: m.role });
      }
      return { teams: teams.length };
    },
    publish_teams({ cohort_id, college_id }) {
      adminOnly();
      const drafts = db.teams.filter((t) => t.cohort_id === cohort_id && t.college_id === college_id && t.status === 'draft');
      if (!drafts.length) fail('No draft teams to publish. Generate and save teams first.');
      const small = drafts.filter((t) => db.students.filter((s) => s.team_id === t.id).length < 2);
      if (small.length) fail(`These teams have fewer than 2 members: ${small.map((t) => t.name).join(', ')}`);
      let r = { emails_sent: 0, emails_failed: 0 };
      for (const t of drafts) {
        Object.assign(t, { status: 'published', published_at: nowIso() });
        const x = log('team', db.students.filter((s) => s.team_id === t.id), { team_id: t.id }); r.emails_sent += x.emails_sent;
      }
      return { teams: drafts.length, ...r };
    },
    resend_team_emails({ cohort_id, college_id }) {
      adminOnly();
      const ids = new Set(db.teams.filter((t) => t.cohort_id === cohort_id && t.college_id === college_id && t.status === 'published').map((t) => t.id));
      return log('team', db.students.filter((s) => ids.has(s.team_id)));
    },
    set_key({ team_id, key }) {
      adminOnly();
      if (!/^sk-[A-Za-z0-9_\-]{20,}$/.test(key)) fail("That doesn't look like an OpenAI API key (it should start with sk-).");
      const t = find('teams', team_id, 'Team');
      if (t.status !== 'published') fail('Publish the teams before adding keys.');
      Object.assign(t, { key_last4: key.slice(-4), key_sent_at: null, has_key: true });
      return { last4: key.slice(-4) };
    },
    send_keys({ cohort_id, college_id }) {
      adminOnly();
      const pub = db.teams.filter((t) => t.cohort_id === cohort_id && t.college_id === college_id && t.status === 'published');
      let sent = 0;
      for (const t of pub.filter((x) => x.has_key && !x.key_sent_at)) {
        const ms = db.students.filter((s) => s.team_id === t.id);
        const holder = ms.find((s) => s.team_role === KEY_ROLE) ?? ms[0];
        if (!holder) continue;
        log('api_key', [holder], { team_id: t.id }); t.key_sent_at = nowIso(); sent++;
      }
      return { sent, failed: [], teams_without_key: pub.filter((t) => !t.has_key).length };
    },
    delete_keys({ cohort_id, college_id }) {
      adminOnly();
      const ts = db.teams.filter((t) => t.cohort_id === cohort_id && t.college_id === college_id && t.has_key);
      for (const t of ts) Object.assign(t, { has_key: false, key_last4: null, key_sent_at: null });
      return { deleted: ts.length };
    },
    save_cohort({ cohort: c, is_new }) {
      adminOnly();
      const outline = String(c.outline ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [week, label, ...title] = l.split('|').map((x) => x.trim());
        const w = { week: Number(week), label: title.length ? label : '', title: title.length ? title.join(' | ') : label };
        if (!Number.isInteger(w.week) || w.week < 1 || w.week > 52) fail('Outline: each week number must be between 1 and 52.');
        if (!w.title) fail(`Outline: week ${w.week} needs a title (write it as "week | label | title").`);
        return w;
      }).sort((a, b) => a.week - b.week);
      const row = {
        id: String(c.id ?? '').trim().toLowerCase(), name: String(c.name ?? '').trim(), headline: c.headline || null, summary: c.summary || null,
        status: ['draft', 'open', 'running', 'completed', 'archived'].includes(c.status) ? c.status : 'draft',
        registration_deadline: c.registration_deadline || null, starts_on: c.starts_on || null, ends_on: c.ends_on || null, outline,
        session_info: c.session_info || 'Sundays, 11:00 am to 12:00 pm IST (optional, recorded)',
        session_link: optUrl(c.session_link, 'Session link'), guide_link: optUrl(c.guide_link, 'Guide link'),
        seat_limit: Number(c.seat_limit) > 0 ? Math.floor(Number(c.seat_limit)) : null,
        team_size: [2, 3, 4, 5, 6].includes(Number(c.team_size)) ? Number(c.team_size) : 4, sort: Math.trunc(Number(c.sort) || 0),
      };
      if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(row.id)) fail('Cohort id: 3 to 40 lowercase letters, digits or hyphens, e.g. ai-builders-mar-2027.');
      if (row.name.length < 3) fail('Cohort name is required.');
      if (row.starts_on && row.ends_on && row.ends_on < row.starts_on) fail('The end date is before the start date.');
      if (row.registration_deadline && row.ends_on && row.registration_deadline > row.ends_on) fail("Registration can't close after the cohort ends.");
      if (row.status === 'open' && !row.starts_on) fail('Set a start date before opening registration.');
      const old = db.cohorts.find((x) => x.id === row.id);
      if (is_new && old) fail(`A cohort with the id ${row.id} already exists.`);
      if (old) Object.assign(old, row); else db.cohorts.push(row);
      return { id: row.id };
    },
    save_session({ session: b }) {
      adminOnly(); cohort(b.cohort_id);
      const row = {
        cohort_id: b.cohort_id, title: String(b.title ?? '').trim(), kind: b.kind === 'recorded' ? 'recorded' : 'live',
        week: Number(b.week) > 0 ? Math.floor(Number(b.week)) : null,
        starts_at: b.starts_at ? new Date(`${b.starts_at}:00+05:30`).toISOString() : null,
        duration_min: Number(b.duration_min) || 60, join_url: optUrl(b.join_url, 'Meeting link'),
        recording_url: optUrl(b.recording_url, 'Recording link'), resources_url: optUrl(b.resources_url, 'Resources link'),
        summary: b.summary || null, published: b.published === true,
      };
      if (row.title.length < 3) fail('Give the session a title.');
      if (row.kind === 'live' && !row.starts_at) fail('A live session needs a date and time.');
      if (row.kind === 'recorded' && !row.recording_url) fail('A recorded session needs its recording link.');
      if (b.id) { Object.assign(find('sessions', b.id, 'Session'), row); return { id: b.id }; }
      const id = uid(); db.sessions.push({ id, reminded_at: null, ...row }); return { id };
    },
    delete_session({ session_id }) {
      adminOnly(); find('sessions', session_id, 'Session');
      db.sessions = db.sessions.filter((s) => s.id !== session_id);
      db.attendance = db.attendance.filter((a) => a.session_id !== session_id);
      return {};
    },
    plan_sessions({ cohort_id, weekday, time, duration_min }) {
      adminOnly();
      const c = cohort(cohort_id);
      if (!c.starts_on) fail("Set the cohort's start date first.");
      const planned = weeklySessions({ starts_on: c.starts_on, ends_on: c.ends_on, weekday: weekday || 'sunday', time: time || '11:00', duration_min: Number(duration_min) || 60, outline: c.outline ?? [] });
      const existing = db.sessions.filter((s) => s.cohort_id === c.id);
      const weeks = new Set(existing.map((e) => e.week).filter((w) => w != null));
      const times = new Set(existing.map((e) => (e.starts_at ? Date.parse(e.starts_at) : null)).filter((t) => t != null));
      const add = planned.filter((p) => !weeks.has(p.week) && !times.has(Date.parse(p.starts_at)));
      for (const p of add) db.sessions.push({ id: uid(), cohort_id: c.id, kind: 'live', published: false, recording_url: null, resources_url: null, join_url: null, summary: null, reminded_at: null, ...p });
      return { added: add.length, skipped: planned.length - add.length };
    },
    publish_sessions({ cohort_id, session_ids = [], published = true }) {
      adminOnly();
      const list = db.sessions.filter((s) => s.cohort_id === cohort_id && (!session_ids.length || session_ids.includes(s.id)));
      for (const s of list) s.published = published !== false;
      return { sessions: list.length };
    },
    remind_session({ session_id, again }) {
      adminOnly();
      const se = find('sessions', session_id, 'Session');
      if (!se.published) fail('Publish the session before sending a reminder.');
      if (se.kind !== 'live' || !se.starts_at) fail('Only live sessions get reminders.');
      if (Date.parse(se.starts_at) < Date.now()) fail('This session has already started.');
      if (se.reminded_at && again !== true) fail('A reminder was already sent for this session. Send it again?');
      const r = log('session_reminder', participants(se.cohort_id)); se.reminded_at = nowIso();
      return r;
    },
    announce_recording({ session_id }) {
      adminOnly();
      const se = find('sessions', session_id, 'Session');
      if (!se.published) fail('Publish the session first.');
      if (!se.recording_url) fail('Add the recording link first.');
      return log('recording', participants(se.cohort_id));
    },
    match_attendance({ session_id, pasted }) {
      adminOnly();
      const se = find('sessions', session_id, 'Session');
      return matchAttendance(String(pasted ?? ''), participants(se.cohort_id));
    },
    save_attendance({ session_id, pasted }) {
      adminOnly();
      const se = find('sessions', session_id, 'Session');
      const m = matchAttendance(String(pasted ?? ''), participants(se.cohort_id));
      if (!m.matched.length) fail('Nobody on the list matched a registered student.');
      return { added: mark(se.id, m.matched.map((x) => x.id), 'import'), matched: m.matched.length, unmatched: m.unmatched.length };
    },
    set_attendance({ session_id, student_id, present }) {
      adminOnly();
      if (present === false) db.attendance = db.attendance.filter((a) => !(a.session_id === session_id && a.student_id === student_id));
      else mark(session_id, [student_id], 'staff');
      return {};
    },
    post_announcement({ announcement: a, email }) {
      adminOnly();
      const c = cohort(a.cohort_id);
      if (String(a.title ?? '').trim().length < 3) fail('Give the announcement a title.');
      if (!String(a.body ?? '').trim()) fail('Write the announcement.');
      const row = { id: uid(), cohort_id: c.id, title: a.title.trim(), body: a.body.trim(), pinned: a.pinned === true, created_by: me.email, created_at: nowIso(), emailed_at: null };
      db.announcements.push(row);
      let r = { emails_sent: 0, emails_failed: 0 };
      if (email === true) { r = log('announcement', participants(c.id)); row.emailed_at = nowIso(); }
      return { id: row.id, ...r };
    },
    delete_announcement({ announcement_id }) {
      adminOnly(); find('announcements', announcement_id, 'Announcement');
      db.announcements = db.announcements.filter((a) => a.id !== announcement_id);
      return {};
    },
    save_college({ college: c }) {
      adminOnly();
      const row = { id: String(c.id ?? '').trim().toLowerCase(), name: String(c.name ?? '').trim(), seat_limit: Number(c.seat_limit) > 0 ? Number(c.seat_limit) : null, active: c.active !== false };
      if (!/^[a-z0-9-]{2,30}$/.test(row.id)) fail('College id: 2 to 30 lowercase letters, digits or hyphens.');
      if (!row.name) fail('College name is required.');
      const old = db.colleges.find((x) => x.id === row.id);
      if (old) Object.assign(old, row); else db.colleges.push(row);
      return { id: row.id };
    },
    add_staff(b) {
      adminOnly();
      const row = { email: String(b.email ?? '').trim().toLowerCase(), name: String(b.name ?? '').trim() || null, role: b.role === 'admin' ? 'admin' : 'coordinator', college_id: b.role === 'admin' ? null : b.college_id || null };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) fail('Enter a valid email.');
      if (row.role === 'coordinator' && !row.college_id) fail("Choose the coordinator's college.");
      db.staff = db.staff.filter((s) => s.email !== row.email).concat(row);
      return { email: row.email };
    },
    remove_staff({ email }) {
      adminOnly();
      if (email === me.email) fail("You can't remove yourself.");
      db.staff = db.staff.filter((s) => s.email !== email);
      return { email };
    },
    save_settings({ settings: x }) {
      adminOnly();
      const s = db.settings[0];
      if (x.contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.contact)) fail('Contact: enter a valid email.');
      Object.assign(s, { contact: x.contact || s.contact, site_url: String(x.site_url ?? '').replace(/\/$/, '') || null,
        retention_days: Number(x.retention_days) > 0 ? Math.min(3650, Math.floor(Number(x.retention_days))) : s.retention_days });
      return {};
    },
  };
}

/** A pretend Supabase client and staff function for the admin, signed in as the sample admin or coordinator. */
export function demoAdmin(as) {
  const me = as === 'coordinator' ? DEMO_STAFF.coordinator : DEMO_STAFF.admin;
  const db = sampleData();
  const actions = staffActions(db, me);
  const session = { access_token: 'demo', user: { email: me.email } };
  const sb = {
    from: (table) => new Query(db, table),
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: (cb) => { setTimeout(() => cb('SIGNED_IN', session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
      signInWithOtp: async () => ({ error: null }),
      signOut: async () => ({ error: null }),
    },
  };
  /** The staff function's answer, or an Error with its message, like callFn. */
  async function staff(body) {
    const fn = actions[body.action] ?? fail('Unknown action.');
    return { ok: true, ...fn(structuredClone(body)) };
  }
  return { sb, staff, me };
}
