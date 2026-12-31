import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { callFn, configured, esc, linkError, NOT_CONFIGURED } from './api.js';
import { KEY_ROLE, makeTeams, pickNames, refreshTeam } from './teams.js';
import { fmtRange, phase, PHASE_LABEL } from './cohorts.js';
import { attendanceBySession, attendanceCsv, istLabel } from './schedule.js';
import { keyBadge, repoBadge, teamReady } from './setup.js';
import { collegeKey, OTHER, typedColleges } from './colleges.js';
import { mailGroups, plural, sendProgress, startTicks } from './mail.js';
import { BRANCHES, changedDetails, RATINGS, YEARS } from './student.js';
import { cohortResults, DEFAULT_DELIVERABLES, DELIVERY, MEMBER_PARTS, selection, TEAM_PARTS, weights } from './scoring.js';

// Until js/config.js is filled in, the admin only says so (see the end of this file).
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const STUDENT_COLS = 'id, reference, cohort_id, college_id, college_other, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, knows, consent_share_phone, consent_startups, status, team_id, team_role, created_at';
// Registration is free, so a registration is a place: "confirmed" is shown as Registered.
const STATUS = { confirmed: 'Registered', withdrawn: 'Withdrawn' };
const SKILLS = [['coding', 'Code'], ['data', 'Data'], ['ui', 'UI'], ['writing', 'Write'], ['presenting', 'Present'], ['github_comfort', 'Git']];

const TEAM_COLS = 'id, cohort_id, college_id, number, name, status, key_last4, key_sent_at, published_at, created_at, ' +
  'leader_id, repo_url, repo_status, repo_missing, repo_checked_at, key_status, key_checked_at, key_submitted_by, setup_reminded_at, checkin_reminded_week';

const state = { me: null, cohorts: [], colleges: [], students: [], teams: [], sessions: [], attendance: [], checkins: [], settings: null,
  teamWeeks: [], memberWeeks: [], teamJudging: [], memberJudging: [],
  cohort: localStorage.getItem('admin.cohort') || '', college: '', typed: '', ticked: new Set(), tab: 'overview', draft: null, draftDirty: false, draftSaved: false, started: false };

// ------------------------------------------------------------ helpers
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
}
async function token() { return (await sb.auth.getSession()).data.session?.access_token; }
async function staffCall(body) { return callFn('staff', body, await token()); }
const collegeName = (id) => state.colleges.find((c) => c.id === id)?.name ?? id;
/** A student's college: the typed name when they chose "Other". */
const studentCollege = (s) => (s.college_other ? `Other: ${s.college_other}` : collegeName(s.college_id));
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const statusLabel = (s) => STATUS[s] ?? s;
const isAdmin = () => state.me?.role === 'admin';
const cohort = () => state.cohorts.find((c) => c.id === state.cohort);

/** A dialog with buttons; resolves with the chosen button's value, or null. */
function dialog(title, bodyHtml, buttons = [{ label: 'Close', value: null, ghost: true }], { wide = false } = {}) {
  const d = $('#dlg');
  if (d.open) d.close(); // one dialog at a time: a dialog opened from another replaces it
  d.classList.toggle('dialog-wide', wide);
  $('#dlgTitle').textContent = title;
  $('#dlgBody').innerHTML = bodyHtml;
  $('#dlgFoot').innerHTML = '';
  return new Promise((resolve) => {
    const done = (v) => { d.close(); resolve(v); };
    for (const b of buttons) {
      const el = document.createElement('button');
      el.type = 'button'; el.textContent = b.label;
      if (b.ghost) el.className = 'ghost'; if (b.danger) el.className = 'danger';
      el.addEventListener('click', () => (b.onClick ? b.onClick(done) : done(b.value)));
      $('#dlgFoot').appendChild(el);
    }
    $('#dlgClose').onclick = () => done(null);
    // The close event of a dialog that opened this one arrives after showModal(); it must not cancel this one.
    d.onclose = () => { if (!d.open) resolve(null); };
    d.showModal();
  });
}
async function confirmAction(title, text, label = 'Confirm', danger = false) {
  return (await dialog(title, `<p>${text}</p>`, [{ label: 'Cancel', value: false, ghost: true }, { label, value: true, danger }])) === true;
}
async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
}

// ------------------------------------------------------------ sign-in
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#loginEmail').value.trim().toLowerCase();
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  $('#loginMsg').textContent = error ? linkError(error) : `Check ${email} for a sign-in link. You can close this tab.`;
});
$('#signOut').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function onSession(session) {
  if (!session) { $('#login').hidden = false; $('#app').hidden = true; $('#who').hidden = true; $('#account').hidden = true; return; }
  if (state.started) return;
  const email = session.user.email.toLowerCase();
  const { data: me } = await sb.from('staff').select('*').eq('email', email).maybeSingle();
  if (!me) {
    $('#login').hidden = false;
    $('#loginMsg').textContent = `${email} is not on the staff list. Ask an RTIH admin to add you.`;
    await sb.auth.signOut();
    return;
  }
  state.started = true;
  state.me = me;
  state.college = me.role === 'coordinator' ? me.college_id : '';
  $('#login').hidden = true; $('#app').hidden = false; $('#who').hidden = false; $('#account').hidden = false;
  $('#meLabel').textContent = `${email} · ${me.role === 'admin' ? 'RTIH admin' : 'Coordinator'}`;
  buildTabs();
  $('#writeEmail').hidden = !isAdmin(); $('#emailList').hidden = !isAdmin();
  await loadAll();
}
if (configured) sb.auth.onAuthStateChange((_e, session) => { setTimeout(() => onSession(session), 0); });
else { $('#notConnected').textContent = NOT_CONFIGURED; $('#notConnected').hidden = false; }

// ------------------------------------------------------------ data
async function fetchAll(table, cols, order) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).order(order, { ascending: false }).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
async function loadAll() {
  try {
    const [cohorts, cols, studs, teams, settings, sessions, attendance, checkins, teamWeeks, memberWeeks, teamJudging, memberJudging] = await Promise.all([
      sb.from('cohorts').select('*').order('sort').order('starts_on', { ascending: false }),
      sb.from('colleges').select('*').order('name'),
      fetchAll('students', STUDENT_COLS, 'created_at'),
      sb.from('teams').select(TEAM_COLS).order('number'),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('sessions').select('*').order('starts_at', { nullsFirst: true }),
      fetchAll('attendance', 'session_id, student_id, source, created_at', 'created_at'),
      sb.from('team_checkins').select('team_id, week, cohort_id, college_id, image_path, note, uploaded_by, updated_at'),
      fetchAll('team_weeks', '*', 'scored_at'),
      fetchAll('member_weeks', '*', 'scored_at'),
      sb.from('team_judging').select('*'),
      sb.from('member_judging').select('*'),
    ]);
    for (const r of [cohorts, cols, teams, sessions, checkins, teamJudging, memberJudging]) if (r.error) throw r.error;
    state.teamWeeks = teamWeeks; state.memberWeeks = memberWeeks; state.teamJudging = teamJudging.data ?? []; state.memberJudging = memberJudging.data ?? [];
    state.checkins = checkins.data ?? [];
    state.cohorts = cohorts.data ?? []; state.students = studs; state.teams = teams.data ?? [];
    state.colleges = (cols.data ?? []).sort((a, b) => (a.id === 'other') - (b.id === 'other')); // "Other" last, the rest by name
    state.settings = settings.data; state.sessions = sessions.data ?? []; state.attendance = attendance;
  } catch (e) { toast(e.message); }
  if (!cohort()) state.cohort = (state.cohorts.find((c) => ['registering', 'starting', 'running'].includes(phase(c))) ?? state.cohorts[0])?.id ?? '';
  $('#cohortPick').innerHTML = state.cohorts.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.status === 'draft' ? ' (draft)' : ''}</option>`).join('') ||
    '<option value="">No cohorts yet</option>';
  $('#cohortPick').value = state.cohort;
  fillCollegePick();
  $('#staffCollege').innerHTML = state.colleges.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  render();
}
/** The colleges typed under "Other" in this cohort. */
const typedHere = () => typedColleges(state.students.filter(inCohort));
/** The college list at the top. Admins also get each college typed under "Other"; its value is "other:" and its key. */
function fillCollegePick() {
  const pick = $('#collegePick');
  const typed = isAdmin() ? typedHere() : [];
  if (state.typed && !typed.some((g) => g.key === state.typed)) { state.typed = ''; state.college = ''; } // grouped, or not in this cohort
  const opts = (isAdmin() ? [['', 'All colleges']] : []).concat(state.colleges.filter((c) => isAdmin() || c.id === state.me.college_id).map((c) => [c.id, c.id === OTHER && typed.length ? 'Other (all)' : c.name]));
  const html = (list) => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  pick.innerHTML = html(opts) + (typed.length ? `<optgroup label="Typed under Other">${html(typed.map((g) => [`${OTHER}:${g.key}`, g.name]))}</optgroup>` : '');
  pick.value = state.typed ? `${OTHER}:${state.typed}` : state.college;
  pick.disabled = !isAdmin();
}
function pickCollege(value) {
  const typed = value.startsWith(`${OTHER}:`);
  state.college = typed ? OTHER : value;
  state.typed = typed ? value.slice(OTHER.length + 1) : '';
  state.draft = null;
  $('#collegePick').value = value;
  render();
}
$('#collegePick').addEventListener('change', (e) => pickCollege(e.target.value));
$('#cohortPick').addEventListener('change', (e) => {
  state.cohort = e.target.value; state.draft = null;
  localStorage.setItem('admin.cohort', state.cohort);
  fillCollegePick();
  render();
});

// ------------------------------------------------------------ tabs
function buildTabs() {
  const tabs = [['overview', 'Overview'], ['students', 'Students']];
  if (isAdmin()) tabs.push(['teams', 'Teams and keys']);
  tabs.push(['scores', 'Scores']);
  tabs.push(['sessions', 'Sessions'], ['news', 'Announcements']);
  if (isAdmin()) tabs.push(['cohorts', 'Cohorts'], ['colleges', 'Colleges'], ['staff', 'Staff']);
  tabs.push(['emails', 'Emails']);
  if (isAdmin()) tabs.push(['settings', 'Settings']);
  $('#tabs').innerHTML = tabs.map(([k, l]) => `<button type="button" role="tab" data-t="${k}">${l}</button>`).join('');
  $$('#tabs button').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.t; render(); }));
}
function render() {
  $$('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === state.tab)));
  $$('[data-tab]').forEach((p) => { p.hidden = p.dataset.tab !== state.tab; });
  ({ overview: renderOverview, students: renderStudents, teams: renderTeams, scores: renderScores, sessions: renderSessions, news: renderNews, cohorts: renderCohorts,
    colleges: renderColleges, staff: renderStaff, emails: renderEmails, settings: renderSettings })[state.tab]();
}
const inCohort = (s) => s.cohort_id === state.cohort;
const inScope = (s) => inCohort(s) && (!state.college || s.college_id === state.college) && (!state.typed || collegeKey(s.college_other) === state.typed);

// ------------------------------------------------------------ overview
function renderOverview() {
  const cols = state.colleges.filter((c) => !state.college || c.id === state.college);
  const count = (c, ss) => {
    const pub = state.teams.filter((t) => t.cohort_id === state.cohort && t.college_id === c.id && t.status === 'published');
    const active = ss.filter((s) => s.status !== 'withdrawn');
    return { c, registered: active.length, withdrawn: ss.length - active.length, noGithub: active.filter((s) => !s.github).length,
      inTeam: active.filter((s) => s.team_id).length, teams: Math.floor(active.length / (cohort()?.team_size ?? 4)),
      published: pub.length, ready: pub.filter(teamReady).length };
  };
  const rows = cols.map((c) => count(c, state.students.filter((s) => inScope(s) && s.college_id === c.id)));
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const c = cohort();
  const held = state.sessions.filter((se) => se.cohort_id === state.cohort && se.kind === 'live' && se.starts_at && Date.parse(se.starts_at) < Date.now());
  const ids = new Set(state.students.filter((s) => inScope(s) && s.status !== 'withdrawn').map((s) => s.id));
  const avg = held.length && ids.size
    ? Math.round(100 * state.attendance.filter((a) => ids.has(a.student_id) && held.some((h) => h.id === a.session_id)).length / (held.length * ids.size)) : null;
  $('#stats').innerHTML = [['Registered', sum('registered')], ['In a team', sum('inTeam')], ['Teams possible', sum('teams')], ['Withdrawn', sum('withdrawn')],
    ['Teams ready for week 1', sum('published') ? `${sum('ready')} / ${sum('published')}` : '–'], ['Live sessions held', held.length], ['Average attendance', avg === null ? '–' : `${avg}%`],
    ['Cohort page views', '…', 'pvViews'], ['People who viewed it', '…', 'pvPeople']]
    .map(([l, v, id]) => `<div class="stat"${id ? ` id="${id}"` : ''}><b>${v}</b><span>${l}</span></div>`).join('') +
    (c ? `<p class="hint full" style="grid-column:1/-1">${esc(c.name)} · ${esc(PHASE_LABEL[phase(c)] ?? c.status)} · ${esc(fmtRange(c.starts_on, c.ends_on))}</p>` : '<p class="hint">Add a cohort under Cohorts to start.</p>');
  $('#overviewTable').innerHTML = `<thead><tr><th>College</th><th class="num">Registered</th><th class="num">No GitHub</th><th class="num">In a team</th><th class="num">Teams of ${cohort()?.team_size ?? 4}</th><th class="num">Ready for week 1</th><th class="num">Withdrawn</th></tr></thead><tbody>` +
    rows.map((r) => {
      const line = (x, name, ready) => `<td>${name}</td><td class="num">${x.registered}</td><td class="num">${x.noGithub}</td><td class="num">${x.inTeam}</td><td class="num">${x.teams}</td><td class="num">${ready}</td><td class="num">${x.withdrawn}</td>`;
      const ready = r.published ? `${r.ready} / ${r.published}` : '<span class="hint">no teams</span>';
      // under Other, the colleges students typed; they count in the Other line, so they aren't added again
      const typed = r.c.id === OTHER ? typedColleges(state.students.filter(inScope)) : [];
      const group = typed.length && isAdmin() ? ' <button class="small ghost" id="groupOther" style="margin-left:10px">Group these</button>' : '';
      return `<tr>${line(r, `${esc(r.c.name)}${r.c.active ? '' : ' <span class="badge">inactive</span>'}${group}`, ready)}</tr>` +
        typed.map((g) => `<tr class="typed">${line(count(r.c, g.students), esc(g.name), '')}</tr>`).join('');
    }).join('') + '</tbody>';
  $('#groupOther')?.addEventListener('click', () => openGroup(state.typed));
  loadViews();
}

// Views of the public cohort page (cohort.html counts them; see the page_views migration).
async function loadViews() {
  const id = state.cohort;
  const set = (el, label, value, today) => {
    const box = document.getElementById(el);
    if (!box) return;
    box.querySelector('b').textContent = value;
    box.querySelector('span').textContent = today === undefined ? label : `${label} · ${today} today`;
  };
  const { data, error } = id ? await sb.rpc('page_view_stats', { p_page: `cohort:${id}` }) : { data: null };
  if (id !== state.cohort) return;
  if (error || !data) { set('pvViews', 'Cohort page views', '–'); set('pvPeople', 'People who viewed it', '–'); return; }
  set('pvViews', 'Cohort page views', data.views, data.today_views);
  set('pvPeople', 'People who viewed it', data.visitors, data.today_visitors);
}

// ------------------------------------------------------------ students
function filteredStudents() {
  const st = $('#fStatus').value, q = $('#fSearch').value.trim().toLowerCase();
  return state.students.filter((s) => inScope(s) && (!st || s.status === st) &&
    (!q || [s.name, s.email, s.student_id, s.reference, s.github, s.phone, s.college_other].some((v) => String(v ?? '').toLowerCase().includes(q))));
}
function renderStudents() {
  const list = filteredStudents();
  const shown = list.slice(0, 500);
  $('#studentTable').innerHTML = `<thead><tr><th>Ref</th><th>Name</th>${state.college ? '' : '<th>College</th>'}<th>Student ID</th><th>Year · branch</th><th>GitHub</th><th>Status</th><th>Team</th><th></th></tr></thead><tbody>` +
    shown.map((s) => `<tr><td>${esc(s.reference)}</td><td>${esc(s.name)}<br><span class="hint">${esc(s.email)}</span></td>${state.college ? '' : `<td>${esc(studentCollege(s))}</td>`}
      <td>${esc(s.student_id)}</td><td>${esc(s.year)} · ${esc(s.branch)}</td><td>${s.github ? esc(s.github) : '<span class="hint">none</span>'}</td><td><span class="badge ${s.status}">${esc(statusLabel(s.status))}</span></td>
      <td>${esc(state.teams.find((t) => t.id === s.team_id)?.name ?? '')}</td>
      <td><button class="small ghost" data-open="${s.id}">Open</button></td></tr>`).join('') + '</tbody>';
  $('#studentCount').textContent = `${list.length} students${list.length > 500 ? ' (first 500 shown; search to narrow)' : ''}.`;
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => openStudent(b.dataset.open)));
}
$('#fStatus').addEventListener('change', renderStudents);
$('#fSearch').addEventListener('input', () => { clearTimeout(renderStudents.t); renderStudents.t = setTimeout(renderStudents, 200); });

async function openStudent(id) {
  const s = state.students.find((x) => x.id === id);
  const col = state.colleges.find((c) => c.id === s.college_id);
  const team = state.teams.find((t) => t.id === s.team_id);
  const body = `<dl class="kv">
    <dt>Reference</dt><dd>${esc(s.reference)} <span class="badge ${s.status}">${esc(statusLabel(s.status))}</span></dd>
    <dt>College</dt><dd>${esc(s.college_other ? `Other: ${s.college_other}` : col?.name)}</dd><dt>Student ID</dt><dd>${esc(s.student_id)}</dd>
    <dt>Email</dt><dd>${esc(s.email)}</dd><dt>Mobile</dt><dd>+91 ${esc(s.phone)}</dd>
    <dt>Year · branch</dt><dd>${esc(s.year)} · ${esc(s.branch)}</dd><dt>GitHub</dt><dd>${s.github ? `<a href="https://github.com/${encodeURIComponent(s.github)}" target="_blank" rel="noopener">${esc(s.github)}</a>` : 'not given'}</dd>
    <dt>Skills</dt><dd>${SKILLS.map(([k, l]) => `${l} ${s[k]}`).join(' · ')}</dd>
    <dt>Knows</dt><dd>${esc(s.knows ?? '')}</dd>
    <dt>Consents</dt><dd>Phone to team: ${s.consent_share_phone ? 'yes' : 'no'} · Startups: ${s.consent_startups ? 'yes' : 'no'}</dd>
    <dt>Registered</dt><dd>${fmtDate(s.created_at)}</dd>
    <dt>Team</dt><dd>${esc(team ? `${team.name} (${s.team_role ?? ''})` : 'none')}</dd>
    <dt>Cohort</dt><dd>${esc(state.cohorts.find((c) => c.id === s.cohort_id)?.name ?? s.cohort_id)}</dd>
    <dt>Attendance</dt><dd>${state.attendance.filter((a) => a.student_id === s.id).length} sessions</dd>
  </dl>`;
  const buttons = [{ label: 'Close', value: null, ghost: true }];
  if (s.status !== 'withdrawn') buttons.push({ label: 'Resend welcome email', ghost: true, onClick: (done) => run(null, async () => { const r = await staffCall({ action: 'resend', student_id: s.id }); toast(`Email ${r.email}`); done(null); }) });
  if (isAdmin()) buttons.push({ label: 'Edit details', ghost: true, onClick: () => editStudent(s) });
  if (isAdmin()) buttons.push({ label: 'Email', ghost: true, onClick: (done) => { done(null); writeEmail({ one: s }); } });
  if (s.status !== 'withdrawn' && !(team && team.status === 'published')) {
    buttons.push({ label: 'Withdraw', ghost: true, onClick: async (done) => {
      done(null);
      if (await confirmAction('Withdraw student', `${esc(s.name)} will be removed from teams and lists. This can't be undone here.`, 'Withdraw', true)) {
        await run(null, async () => { await staffCall({ action: 'withdraw', student_id: s.id }); toast('Withdrawn'); await loadAll(); });
      }
    } });
  }
  const p = dialog(`${s.name}`, body, buttons);
  await p;
}

/** Correct a student's details (admins). The server checks them as the registration form does. */
async function editStudent(s) {
  const team = state.teams.find((t) => t.id === s.team_id), published = team?.status === 'published';
  const opts = (list, now) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(now) ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const text = (k, label, hint = '', attrs = '', cls = 'f') => `<label class="${cls}">${label}${hint ? ` <small>${hint}</small>` : ''}<input type="text" name="${k}" value="${esc(s[k] ?? '')}" autocomplete="off" ${attrs}></label>`;
  const years = YEARS.includes(s.year) ? YEARS : [s.year, ...YEARS];
  const body = `<form id="stForm" class="grid">
    ${text('name', 'Full name', 'As it should appear on the certificate', 'maxlength="80"', 'f full')}
    <label class="f full">College${published ? ' <small>Can\'t change: the team is published</small>' : team ? ' <small>Another college takes them out of their draft team</small>' : ''}
      <select name="college_id"${published ? ' disabled' : ''}>${opts(state.colleges.map((c) => [c.id, c.id === OTHER ? 'Other (not listed)' : `${c.name}${c.active ? '' : ' (inactive)'}`]), s.college_id)}</select></label>
    <div class="full" id="stOther" style="display:grid">${text('college_other', 'Name of the college', '', 'maxlength="120"')}</div>
    ${text('student_id', 'Student ID', '', 'maxlength="30" autocapitalize="characters"')}
    ${text('phone', 'Mobile number', '', 'maxlength="16" inputmode="tel"')}
    ${text('email', 'Email', 'They sign in with it, and every email goes to it', 'maxlength="100" inputmode="email" autocapitalize="none" spellcheck="false"', 'f full')}
    <label class="f">Year <select name="year">${opts(years.map((y) => [y, y]), s.year)}</select></label>
    ${text('branch', 'Branch', '', 'maxlength="60" list="stBranches"')}<datalist id="stBranches">${BRANCHES.filter((b) => b !== 'Other').map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
    ${text('github', 'GitHub username', team?.repo_url ? 'If it changes, invite the new one to the team\'s repository' : '', 'maxlength="100" autocapitalize="none" spellcheck="false"', 'f full')}
    ${RATINGS.map(([k, l]) => `<label class="f">${esc(l)} <select name="${k}">${opts([[1, '1: new to it'], [2, '2: some experience'], [3, '3: confident']], s[k])}</select></label>`).join('')}
    ${text('knows', 'Knows', 'Emails of friends, separated by commas: they go in different teams', 'maxlength="300" autocapitalize="none" spellcheck="false"', 'f full')}
    <p class="hint full" id="stNote" role="status" style="margin:0"></p></form>`;
  const saved = dialog(`Edit ${s.name}`, body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: async (done) => {
    const form = Object.fromEntries([...$('#stForm').elements].filter((el) => el.name).map((el) => [el.name, el.value]));
    if (form.college_id !== OTHER) form.college_other = '';
    const note = (t) => { $('#stNote').textContent = t; $('#stNote').scrollIntoView({ block: 'nearest' }); };
    const changes = changedDetails(s, form);
    if (!Object.keys(changes).length) { note('Nothing has changed.'); return; }
    const buttons = $$('#dlgFoot button'); buttons.forEach((x) => { x.disabled = true; });
    note('Saving…');
    try { done((await staffCall({ action: 'edit_student', student_id: s.id, changes })).changed); }
    catch (e) { note(e.message); buttons.forEach((x) => { x.disabled = false; }); }
  } }]);
  const form = $('#stForm');
  form.addEventListener('submit', (e) => e.preventDefault());
  const sync = () => { $('#stOther').hidden = form.college_id.value !== OTHER; $('#stOther').style.display = $('#stOther').hidden ? 'none' : 'grid'; };
  form.college_id.addEventListener('change', sync); sync();
  const changed = await saved;
  if (!changed) return;
  if (changed.includes('college_id')) state.draft = null; // unsaved teams may still have them under the old college
  toast(changed.length ? 'Details saved' : 'Nothing has changed');
  await loadAll();
  // A corrected address has usually never had the welcome email, with the reference and how to sign in.
  if (changed.includes('email') && s.status !== 'withdrawn' && !published) {
    const now = state.students.find((x) => x.id === s.id);
    if (now && await confirmAction('Send the welcome email?', `The email is now <strong>${esc(now.email)}</strong>. Send the welcome email there, with the reference and how to sign in?`, 'Send')) {
      await run(null, async () => { const r = await staffCall({ action: 'resend', student_id: s.id }); toast(`Email ${r.email}`); });
    }
  }
}

$('#exportCsv').addEventListener('click', () => {
  const cols = ['registered_at', 'reference', 'college', 'name', 'student_id', 'email', 'phone', 'year', 'branch', 'github', 'coding', 'data', 'ui', 'writing', 'presenting', 'github_comfort', 'knows', 'consent_share_phone', 'consent_startups', 'status', 'team', 'team_role'];
  const rows = filteredStudents().map((s) => ({ ...s, registered_at: s.created_at, college: studentCollege(s), status: statusLabel(s.status),
    consent_share_phone: s.consent_share_phone ? 'yes' : 'no', consent_startups: s.consent_startups ? 'yes' : 'no', team: state.teams.find((t) => t.id === s.team_id)?.name ?? '' }));
  const cell = (v) => { const t = String(v ?? '').replace(/^[=+\-@]/, "'$&"); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `students-${state.cohort}-${state.college || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// ------------------------------------------------------------ teams
function collegeTeams() { return state.teams.filter((t) => t.cohort_id === state.cohort && t.college_id === state.college); }
function eligible() {
  const published = new Set(collegeTeams().filter((t) => t.status === 'published').map((t) => t.id));
  return state.students.filter((s) => inCohort(s) && s.college_id === state.college && s.status === 'confirmed' && !published.has(s.team_id));
}
function draftFromSaved() {
  const drafts = collegeTeams().filter((t) => t.status === 'draft');
  if (!drafts.length) return null;
  const pool = eligible();
  return drafts.map((t) => refreshTeam(pool.filter((s) => s.team_id === t.id), pool)).map((r, i) => ({ ...r, number: drafts[i].number, name: drafts[i].name }));
}
function renderTeams() {
  const need = !state.college || !cohort();
  $('#teamsNeedCollege').hidden = !need; $('#teamsNeedGroup').hidden = need || !state.typed; $('#teamsPanel').hidden = need || Boolean(state.typed);
  if (need) return;
  if (state.typed) {
    $('#teamsNeedGroupText').textContent = `${typedHere().find((g) => g.key === state.typed)?.name ?? 'This college'} isn't on the college list yet. Add it, or move its students to a college on the list, to form its own teams.`;
    return;
  }
  const pool = eligible();
  const pub = collegeTeams().filter((t) => t.status === 'published');
  if (!state.draft) { state.draft = draftFromSaved(); state.draftSaved = Boolean(state.draft); state.draftDirty = false; }
  $('#teamsInfo').textContent = `${pool.length} confirmed students not yet in a published team · ${pub.length} published teams` +
    (state.draft ? ` · ${state.draft.length} draft teams${state.draftDirty ? ' (unsaved changes)' : state.draftSaved ? ' (saved)' : ''}` : '');
  $('#reshuffle').disabled = !state.draft;
  $('#saveTeams').disabled = !state.draft || (state.draftSaved && !state.draftDirty);
  $('#publishTeams').disabled = !state.draft || !state.draftSaved || state.draftDirty;
  renderDraft();
  renderKeys();
}
function renderDraft() {
  const box = $('#draftTeams');
  if (!state.draft) { box.innerHTML = '<p class="hint">No draft teams. Generate teams from the confirmed students.</p>'; return; }
  const names = state.draft.map((t) => t.name);
  box.innerHTML = state.draft.map((t, ti) => `<div class="team"><div class="row" style="justify-content:space-between"><strong>${esc(t.name)}</strong><span class="hint">${t.members.length} members</span></div><ul>` +
    t.members.map((m) => `<li><span><strong>${esc(m.name)}</strong> · ${esc(m.role)}${m.role === KEY_ROLE ? ' <span class="badge confirmed">leader</span>' : ''}</span>
      <select class="small" data-move="${m.id}" data-from="${ti}" aria-label="Move ${esc(m.name)}" style="min-height:30px;padding:2px 6px;width:auto;font-size:12px">
        <option value="">Move to</option>${names.map((n, i) => (i === ti ? '' : `<option value="${i}">${esc(n)}</option>`)).join('')}</select>
      <small>${esc(m.branch)}, ${esc(m.year)} · ${SKILLS.map(([k, l]) => `${l} ${m[k]}`).join(' ')}${m.github ? '' : ' · no GitHub'}</small></li>`).join('') +
    `</ul>${t.warnings.length ? `<div class="w">${t.warnings.map(esc).join('; ')}</div>` : ''}</div>`).join('');
  $$('[data-move]').forEach((sel) => sel.addEventListener('change', () => {
    if (sel.value === '') return;
    const from = Number(sel.dataset.from), to = Number(sel.value);
    const m = state.draft[from].members.find((x) => x.id === sel.dataset.move);
    const pool = eligible();
    const fromMembers = state.draft[from].members.filter((x) => x.id !== m.id);
    const toMembers = [...state.draft[to].members, m];
    state.draft[from] = { ...state.draft[from], ...refreshTeam(fromMembers, pool) };
    state.draft[to] = { ...state.draft[to], ...refreshTeam(toMembers, pool) };
    state.draft = state.draft.filter((t) => t.members.length);
    state.draftDirty = true;
    renderTeams();
  }));
}
function generate() {
  const pool = eligible();
  if (pool.length < 2) { toast('At least 2 confirmed students are needed.'); return; }
  const seed = Math.floor(Math.random() * 1e9);
  const { teams } = makeTeams(pool, { seed, size: cohort()?.team_size ?? 4 });
  const draftIds = new Set(collegeTeams().filter((t) => t.status === 'draft').map((t) => t.name));
  const used = state.teams.filter((t) => t.cohort_id === state.cohort).map((t) => t.name).filter((n) => !draftIds.has(n));
  const names = pickNames(teams.length, used);
  const start = Math.max(0, ...collegeTeams().filter((t) => t.status === 'published').map((t) => t.number));
  state.draft = teams.map((t, i) => ({ ...t, number: start + i + 1, name: names[i] }));
  state.draftDirty = true; state.draftSaved = false;
  renderTeams();
}
$('#genTeams').addEventListener('click', generate);
$('#reshuffle').addEventListener('click', generate);
$('#saveTeams').addEventListener('click', (e) => run(e.target, async () => {
  const teams = state.draft.map((t) => ({ number: t.number, name: t.name, members: t.members.map((m) => ({ student: m.id, role: m.role })) }));
  const r = await staffCall({ action: 'save_teams', cohort_id: state.cohort, college_id: state.college, teams });
  toast(`${r.teams} draft teams saved`);
  state.draft = null; await loadAll();
}));
$('#publishTeams').addEventListener('click', async (e) => {
  const n = state.draft.length, m = state.draft.reduce((a, t) => a + t.members.length, 0);
  if (!(await confirmAction('Publish teams', `This emails ${m} students in ${n} teams at ${esc(collegeName(state.college))} their team, teammates and role. Teams can't be changed after this.`, 'Publish and email'))) return;
  run(e.target, async () => {
    const r = await staffCall({ action: 'publish_teams', cohort_id: state.cohort, college_id: state.college });
    toast(`${r.teams} teams published, ${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed: use Resend team emails` : ''}`);
    state.draft = null; await loadAll();
  });
});
// The published teams: leader, repository, API key and weekly check-ins, with the checks.
function renderKeys() {
  const pub = collegeTeams().filter((t) => t.status === 'published');
  const c = cohort();
  const weeks = Math.max(0, ...(c?.outline ?? []).map((o) => Number(o.week) || 0)) || 3;
  const ago = (iso) => (iso ? `checked ${fmtDate(iso)}` : '');
  const chip = ([cls, label]) => `<span class="badge ${cls}">${esc(label)}</span>`;
  $('#keyTable').innerHTML = `<thead><tr><th>Team</th><th>Leader</th><th>GitHub repository</th><th>OpenAI key</th><th>Weekly calls</th><th>Paste a key for the team</th></tr></thead><tbody>` +
    (pub.length ? pub.map((t) => {
      const ms = state.students.filter((s) => s.team_id === t.id && s.status !== 'withdrawn');
      const leader = ms.find((s) => s.id === t.leader_id) ?? ms.find((s) => s.team_role === KEY_ROLE) ?? ms[0];
      const shots = new Map(state.checkins.filter((x) => x.team_id === t.id).map((x) => [x.week, x]));
      return `<tr><td><strong>${esc(t.name)}</strong><br><span class="hint">${ms.length} members</span><br>${teamReady(t) ? chip(['confirmed', 'ready']) : chip(['registered', 'not ready'])}
          ${!teamReady(t) && t.setup_reminded_at ? `<br><span class="hint">reminded ${esc(fmtDate(t.setup_reminded_at))}</span>` : ''}</td>
        <td><select class="small" data-leader="${t.id}" aria-label="Leader of ${esc(t.name)}" style="width:auto;min-height:30px;padding:2px 6px;font-size:13px">
          ${ms.map((m) => `<option value="${m.id}"${m.id === leader?.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
          <br><span class="hint">${esc(leader?.email ?? '')}</span></td>
        <td>${chip(repoBadge(t.repo_status))}
          ${t.repo_url ? `<br><a href="${esc(t.repo_url)}" target="_blank" rel="noopener">${esc(t.repo_url.replace('https://github.com/', ''))}</a>` : '<br><span class="hint">no link yet</span>'}
          ${t.repo_missing?.length ? `<br><span class="hint">missing: ${t.repo_missing.map(esc).join(', ')}</span>` : ''}
          ${t.repo_checked_at ? `<br><span class="hint">${esc(ago(t.repo_checked_at))}</span>` : ''}
          ${t.repo_url ? `<br><button class="small ghost" data-crepo="${t.id}">Check now</button>` : ''}</td>
        <td>${chip(keyBadge(t.key_status))}
          ${t.key_last4 ? `<br>…${esc(t.key_last4)}${t.key_submitted_by ? ` <span class="hint">from ${esc(t.key_submitted_by === leader?.email ? 'the leader' : t.key_submitted_by)}</span>` : ''}` : '<br><span class="hint">no key yet</span>'}
          ${t.key_checked_at ? `<br><span class="hint">${esc(ago(t.key_checked_at))}</span>` : ''}
          ${t.key_sent_at && t.key_submitted_by && t.key_submitted_by !== leader?.email ? `<br><span class="hint">emailed ${esc(fmtDate(t.key_sent_at))}</span>` : ''}
          ${t.key_last4 ? `<br><button class="small ghost" data-ckey="${t.id}">Check now</button>` : ''}</td>
        <td><div class="chips">${Array.from({ length: weeks }, (_, i) => i + 1).map((w) => shots.has(w)
          ? `<button type="button" class="badge confirmed" data-shot="${esc(shots.get(w).image_path)}" title="${esc(shots.get(w).note ?? 'Open the screenshot')}">W${w} ✓</button>`
          : `<span class="badge">W${w}</span>`).join('')}</div></td>
        <td><div class="row"><label class="sr" for="k-${t.id}">Key for ${esc(t.name)}</label><input type="password" id="k-${t.id}" placeholder="sk-..." autocomplete="off" style="width:180px">
        <button class="small ghost" data-key="${t.id}">Check and save</button></div></td></tr>`;
    }).join('') : '<tr><td colspan="6" class="hint">No published teams yet.</td></tr>') + '</tbody>';
  $$('[data-key]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const input = $(`#k-${b.dataset.key}`);
    const key = input.value.trim(); input.value = '';
    const r = await staffCall({ action: 'set_key', team_id: b.dataset.key, key });
    toast(`Key …${r.last4} saved. ${r.message}`); await loadAll();
  })));
  $$('[data-crepo]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const r = await staffCall({ action: 'check_repo', team_id: b.dataset.crepo }); toast(r.message); await loadAll();
  })));
  $$('[data-ckey]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const r = await staffCall({ action: 'check_key', team_id: b.dataset.ckey }); toast(r.message); await loadAll();
  })));
  $$('[data-leader]').forEach((sel) => sel.addEventListener('change', async () => {
    const t = state.teams.find((x) => x.id === sel.dataset.leader);
    const m = state.students.find((x) => x.id === sel.value);
    if (!(await confirmAction('Change leader', `Make ${esc(m.name)} the leader of ${esc(t.name)}? The leader adds the repository link and the API key on the cohort page.`, 'Change'))) { renderKeys(); return; }
    run(sel, async () => { await staffCall({ action: 'set_leader', team_id: t.id, student_id: m.id }); toast('Leader changed'); await loadAll(); });
  }));
  $$('[data-shot]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const { data, error } = await sb.storage.from('team-checkins').createSignedUrl(b.dataset.shot, 600);
    if (error) throw error;
    window.open(data.signedUrl, '_blank', 'noopener');
  })));
}
$('#remindSetup').addEventListener('click', async (e) => {
  const pub = collegeTeams().filter((t) => t.status === 'published');
  const left = pub.filter((t) => !teamReady(t));
  if (!left.length) { toast(pub.length ? 'Every team is ready for week 1.' : 'No published teams yet.'); return; }
  if (!(await confirmAction('Remind teams', `Email every member of the ${left.length} teams at ${esc(collegeName(state.college))} that aren't ready for week 1, listing what each team still has to do? (This also happens automatically 5, 3 and 1 days before the start.)`, 'Send reminders'))) return;
  run(e.target, async () => {
    const r = await staffCall({ action: 'remind_setup', cohort_id: state.cohort, college_id: state.college });
    toast(`${r.teams} teams reminded, ${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`); await loadAll();
  });
});
$('#remindCheckins').addEventListener('click', async (e) => {
  if (!(await confirmAction('Remind teams', `Email every member of the teams at ${esc(collegeName(state.college))} that haven't uploaded this week's call screenshot? (This also happens automatically two days before each week ends.)`, 'Send reminders'))) return;
  run(e.target, async () => {
    const r = await staffCall({ action: 'remind_checkins', cohort_id: state.cohort, college_id: state.college });
    toast(r.teams ? `Week ${r.week}: ${r.teams} teams reminded, ${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}` : `Week ${r.week}: every team has uploaded.`); await loadAll();
  });
});
$('#resendTeams').addEventListener('click', (e) => run(e.target, async () => {
  const r = await staffCall({ action: 'resend_team_emails', cohort_id: state.cohort, college_id: state.college });
  toast(`${r.emails_sent} team emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`);
}));
$('#sendKeys').addEventListener('click', async (e) => {
  if (!(await confirmAction('Email keys', 'Each published team whose key is saved and not yet emailed gets one email, to its team leader only.', 'Send'))) return;
  run(e.target, async () => {
    const r = await staffCall({ action: 'send_keys', cohort_id: state.cohort, college_id: state.college });
    toast(`${r.sent} keys emailed${r.failed.length ? `; failed: ${r.failed.join(', ')}` : ''}${r.teams_without_key ? `; ${r.teams_without_key} teams have no key yet` : ''}`);
    await loadAll();
  });
});
$('#deleteKeys').addEventListener('click', async (e) => {
  if (!(await confirmAction('Delete keys', `Delete every stored key for ${esc(collegeName(state.college))}? Do this after the cohort ends, and also revoke the keys in OpenAI.`, 'Delete keys', true))) return;
  run(e.target, async () => { const r = await staffCall({ action: 'delete_keys', cohort_id: state.cohort, college_id: state.college }); toast(`${r.deleted} keys deleted`); await loadAll(); });
});

// ------------------------------------------------------------ colleges
const COLLEGE_FIELDS = [
  ['id', 'Short id', 'lowercase, e.g. gvp'], ['name', 'College name'], ['seat_limit', 'Seat limit', 'optional'],
];
function renderColleges() {
  renderOther();
  $('#collegeTable').innerHTML = `<thead><tr><th>College</th><th class="num">Registered (this cohort)</th><th class="num">Seats</th><th></th></tr></thead><tbody>` +
    state.colleges.map((c) => `<tr><td>${esc(c.name)}<br><span class="hint">${esc(c.id)}${c.active ? '' : ' · inactive'}</span></td><td class="num">${state.students.filter((s) => inCohort(s) && s.college_id === c.id && s.status !== 'withdrawn').length}</td>
      <td class="num">${c.seat_limit ?? ''}</td><td><button class="small ghost" data-edit="${esc(c.id)}">Edit</button></td></tr>`).join('') + '</tbody>';
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => editCollege(state.colleges.find((c) => c.id === b.dataset.edit))));
}
// Students who typed their college under "Other", in every cohort: a college is the same college in all of them.
function openGroup(key) {
  state.ticked = new Set(key ? [key] : []);
  $('#groupTo').value = ''; $('#groupName').value = ''; delete $('#groupName').dataset.typed;
  state.tab = 'colleges'; render();
  $('#otherBox').scrollIntoView({ block: 'start' });
}
$('#goGroup').addEventListener('click', () => openGroup(state.typed));
const tickedGroups = () => typedColleges(state.students).filter((g) => state.ticked.has(g.key));
function renderOther() {
  const groups = typedColleges(state.students);
  state.ticked = new Set(groups.map((g) => g.key).filter((k) => state.ticked.has(k)));
  $('#otherBox').hidden = !groups.length;
  $('#otherTable').innerHTML = '<thead><tr><th><span class="sr">Tick</span></th><th>Name typed</th><th class="num">Students</th><th></th></tr></thead><tbody>' + groups.map((g, i) => {
    const gone = g.students.filter((s) => s.status === 'withdrawn').length;
    return `<tr><td style="width:1%"><input type="checkbox" id="tick${i}" data-tick="${esc(g.key)}"${state.ticked.has(g.key) ? ' checked' : ''}></td>
      <td><label for="tick${i}">${esc(g.name)}</label>${g.spellings.length > 1 ? `<br><span class="hint">Also typed ${g.spellings.slice(1).map(([n, c]) => `${esc(n)} (${c})`).join(', ')}</span>` : ''}</td>
      <td class="num">${g.students.length - gone}${gone ? `<br><span class="hint">and ${gone} withdrawn</span>` : ''}</td>
      <td><button type="button" class="small ghost" data-see="${esc(g.key)}">See students</button></td></tr>`;
  }).join('') + '</tbody>';
  const to = $('#groupTo'), was = to.value;
  to.innerHTML = '<option value="">A new college</option>' + state.colleges.filter((c) => c.id !== OTHER).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.active ? '' : ' (inactive)'}</option>`).join('');
  to.value = state.colleges.some((c) => c.id === was) ? was : '';
  $$('[data-tick]').forEach((b) => b.addEventListener('change', () => { if (b.checked) state.ticked.add(b.dataset.tick); else state.ticked.delete(b.dataset.tick); groupNote(); }));
  $$('[data-see]').forEach((b) => b.addEventListener('click', () => seeTyped(b.dataset.see)));
  groupNote();
}
function seeTyped(key) {
  if (!typedHere().some((g) => g.key === key)) { // typed in another cohort: go to that cohort
    state.cohort = state.students.find((s) => s.college_id === OTHER && collegeKey(s.college_other) === key).cohort_id;
    localStorage.setItem('admin.cohort', state.cohort); $('#cohortPick').value = state.cohort; fillCollegePick();
  }
  $('#fStatus').value = ''; $('#fSearch').value = '';
  state.tab = 'students'; pickCollege(`${OTHER}:${key}`);
}
/** The college on the list the ticked students go to, or undefined when a new one will be added. */
function groupTarget() {
  const id = $('#groupTo').value, key = collegeKey($('#groupName').value);
  return state.colleges.find((c) => c.id !== OTHER && (id ? c.id === id : key && collegeKey(c.name) === key));
}
function groupNote() {
  const groups = tickedGroups(), isNew = !$('#groupTo').value, name = $('#groupName');
  $('#groupNameWrap').hidden = !isNew;
  if (!name.dataset.typed) name.value = groups[0]?.name ?? ''; // the most used spelling, until the admin types a name
  const n = groups.reduce((a, g) => a + g.students.length, 0), target = groupTarget();
  $('#groupBtn').textContent = n ? `Move ${n} student${n === 1 ? '' : 's'}` : 'Move students';
  $('#groupBtn').disabled = !n || (isNew && name.value.trim().length < 2);
  $('#groupNote').textContent = !n ? 'Tick the names to move.' : isNew && target ? `${target.name} is already on the list, so they join it.` : '';
}
$('#groupTo').addEventListener('change', groupNote);
$('#groupName').addEventListener('input', (e) => { if (e.target.value) e.target.dataset.typed = '1'; else delete e.target.dataset.typed; if (e.target.value) groupNote(); else { $('#groupBtn').disabled = true; $('#groupNote').textContent = ''; } });
$('#groupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const groups = tickedGroups(), target = groupTarget(), name = $('#groupName').value.trim();
  const ids = groups.flatMap((g) => g.students.map((s) => s.id));
  if (!ids.length) return;
  const spellings = groups.flatMap((g) => g.spellings);
  const text = `${target ? `They move to <strong>${esc(target.name)}</strong>.` : `<strong>${esc(name)}</strong> is added to the college list and the registration page, and they move to it.`} This page can't move them back.</p>
    <ul>${spellings.map(([n, c]) => `<li>${esc(n)} (${c})</li>`).join('')}</ul><p class="hint">Draft teams under Other lose these students. No email is sent.`;
  if (!(await confirmAction(`Move ${ids.length} student${ids.length === 1 ? '' : 's'}`, text, 'Move'))) return;
  await run($('#groupBtn'), async () => {
    const r = await staffCall({ action: 'group_other', student_ids: ids, college_id: target?.id ?? '', name: target ? '' : name });
    state.ticked.clear(); $('#groupTo').value = ''; delete $('#groupName').dataset.typed; state.draft = null;
    toast(`${r.moved} student${r.moved === 1 ? '' : 's'} moved to ${r.name}${r.created ? ', now on the list' : ''}`);
    await loadAll();
    if (r.skipped.length) {
      await dialog(`${r.skipped.length} not moved`, `<p>These students are still under Other:</p><ul>${r.skipped.map((s) => `<li>${esc(s.name)} (${esc(s.reference)}): ${esc(s.reason)}</li>`).join('')}</ul>`);
    }
  });
  if (state.tab === 'colleges') groupNote();
});
$('#addCollege').addEventListener('click', () => editCollege(null));
function editCollege(c) {
  const v = (k) => esc(c?.[k] ?? '');
  const body = `<form id="colForm" class="grid">${COLLEGE_FIELDS.map(([k, l, h]) => `<label class="f">${l}${h ? ` <small>${h}</small>` : ''}<input type="${k === 'seat_limit' ? 'number' : 'text'}" name="${k}" value="${v(k)}"${k === 'id' && c ? ' readonly' : ''}></label>`).join('')}
    <label class="check full"><input type="checkbox" name="active"${c?.active === false ? '' : ' checked'}> Shown on the registration page</label></form>`;
  dialog(c ? `Edit ${c.name}` : 'Add college', body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: (done) => run(null, async () => {
    const f = new FormData($('#colForm'));
    const college = Object.fromEntries(f.entries()); college.active = f.get('active') === 'on';
    await staffCall({ action: 'save_college', college }); toast('College saved'); done(null); await loadAll();
  }) }]);
}

// ------------------------------------------------------------ staff
async function renderStaff() {
  const { data } = await sb.from('staff').select('*').order('role').order('email');
  $('#staffTable').innerHTML = `<thead><tr><th>Email</th><th>Name</th><th>Role</th><th>College</th><th></th></tr></thead><tbody>` +
    (data ?? []).map((s) => `<tr><td>${esc(s.email)}</td><td>${esc(s.name ?? '')}</td><td>${s.role === 'admin' ? 'RTIH admin' : 'Coordinator'}</td><td>${esc(s.college_id ? collegeName(s.college_id) : 'All')}</td>
      <td>${s.email === state.me.email ? '' : `<button class="small ghost" data-rm="${esc(s.email)}">Remove</button>`}</td></tr>`).join('') + '</tbody>';
  $$('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
    if (await confirmAction('Remove staff', `Remove ${esc(b.dataset.rm)}? They lose access at once.`, 'Remove', true)) {
      run(b, async () => { await staffCall({ action: 'remove_staff', email: b.dataset.rm }); toast('Removed'); renderStaff(); });
    }
  }));
}
$('#staffForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target).entries());
  run(e.submitter, async () => { await staffCall({ action: 'add_staff', ...f }); toast('Staff added'); e.target.reset(); renderStaff(); });
});

// ------------------------------------------------------------ emails
async function renderEmails() {
  let q = sb.from('email_log').select('*').order('created_at', { ascending: false }).limit(300);
  if (state.college) q = q.eq('college_id', state.college);
  if (state.cohort) q = q.or(`cohort_id.eq.${state.cohort},cohort_id.is.null`);
  const { data } = await q;
  $('#emailTable').innerHTML = `<thead><tr><th>When</th><th>To</th><th>Email</th><th>Status</th></tr></thead><tbody>` +
    (data ?? []).map((m) => `<tr><td>${fmtDate(m.created_at)}</td><td>${esc(m.to_email)}</td><td>${esc(m.kind)}</td>
      <td><span class="badge ${m.status === 'sent' ? 'confirmed' : m.status === 'failed' ? 'rejected' : 'registered'}">${esc(m.status)}</span>${m.error ? `<br><span class="hint">${esc(m.error)}</span>` : ''}</td></tr>`).join('') + '</tbody>';
}

$('#testEmail').addEventListener('click', (e) => run(e.target, async () => {
  const r = await staffCall({ action: 'test_email' });
  const via = { smtp: 'Google Workspace (SMTP)', resend: 'Resend' }[r.service] ?? 'no email service';
  if (r.status === 'sent') toast(`Test email sent to ${state.me.email} through ${via}. Check your inbox and spam folder.`);
  else await dialog('Test email not sent', `<p>Sending through ${esc(via)}: <strong>${esc(r.status)}</strong></p><p class="hint">${esc(r.error ?? '')}</p>`, [{ label: 'Close', value: null }]);
  renderEmails();
}));
$('#resendWelcome').addEventListener('click', async (e) => {
  const where = state.college ? esc(collegeName(state.college)) : 'every college';
  if (!(await confirmAction('Resend welcome emails', `Email the welcome (with their reference and sign-in details) to every registered student in ${esc(cohort()?.name ?? 'this cohort')}, ${where}, who never received it?`, 'Send'))) return;
  run(e.target, async () => {
    const r = await staffCall({ action: 'resend_welcome_missing', cohort_id: state.cohort, college_id: state.college });
    toast(r.students ? `${r.emails_sent} of ${r.students} welcome emails sent${r.emails_failed ? `, ${r.emails_failed} failed (see the list)` : ''}` : 'Every registered student already has the welcome email.');
    renderEmails();
  });
});

// ------------------------------------------------------------ write an email (admins)
const STALLED_MS = 120_000; // no email logged for this long: the server has stopped

/** Every email logged so far under a background send. */
async function batchRows(batch) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('email_log').select('student_id, status').eq('batch_id', batch).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/**
 * Follow a send that carries on in the background, in a small box at the bottom of the page, while the admin does
 * other things. job: { batch, student_ids } from the server; send(ids): send the same email to these students again.
 */
async function followSend(job, subject, send) {
  const box = document.createElement('div');
  box.className = 'sendbox';
  box.innerHTML = `<b>${esc(subject)}</b><progress max="${job.student_ids.length}" value="0" aria-label="Emails sent"></progress><span role="status"></span><div class="row"></div>`;
  $('#sending').append(box);
  const say = (text) => { $('span', box).textContent = text; };
  const button = (label, onClick, ghost) => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = ghost ? 'ghost small' : 'small'; el.textContent = label;
    el.addEventListener('click', () => onClick(el));
    $('.row', box).append(el);
  };
  let p = sendProgress(job.student_ids, []), last = Date.now();
  say(`Sending to ${plural(p.total)}. You can keep working.`);
  while (!p.done && Date.now() - last < STALLED_MS) {
    await new Promise((ok) => setTimeout(ok, 2000));
    try {
      const now = sendProgress(job.student_ids, await batchRows(job.batch));
      if (now.waiting.length < p.waiting.length) last = Date.now();
      p = now;
      $('progress', box).value = p.total - p.waiting.length;
      if (!p.done) say(`Sending: ${p.total - p.waiting.length} of ${p.total}. You can keep working.`);
    } catch { /* offline for a moment: the server carries on, so look again */ }
  }
  if (state.tab === 'emails') renderEmails();
  const left = [...p.notSent, ...p.waiting];
  say(!left.length ? `All ${p.total} emails sent.`
    : p.waiting.length ? `${p.sent} of ${p.total} sent. There is no news of the other ${left.length}: look under Emails before sending again.`
    : `${p.sent} of ${p.total} sent, ${left.length} failed. The list under Emails shows why.`);
  if (left.length) button(`Send to ${left.length === 1 ? 'that student' : `those ${left.length}`} again`, (el) => run(el, async () => {
    const r = await send(left);
    box.remove();
    if (r.batch) followSend(r, subject, send);
    else toast(r.failed.length ? 'The email was not sent. The list under Emails shows why.' : 'Email sent');
  }));
  button('Close', () => box.remove(), true);
}

/**
 * Write an email to students of the chosen cohort, see it as they will get it, then send it: one email each.
 * start: { one: student } writes to one student, { list: true } to the list on the Students tab; with neither,
 * the admin chooses everyone or colleges.
 */
async function writeEmail(start = {}) {
  if (!start.one) await loadAll(); // someone may have registered since the page was opened
  const c = cohort();
  if (!c) { toast('Choose a cohort first.'); return; }
  const groups = mailGroups(state.students.filter(inCohort), state.colleges);
  const everyone = groups.flatMap((g) => g.students);
  const list = start.list ? filteredStudents().filter((s) => s.status !== 'withdrawn') : null;
  if (list && !list.length) { toast('There is nobody in this list to email.'); return; }
  if (!start.one && !everyone.length) { toast('Nobody has registered for this cohort yet.'); return; }
  const draft = { to: start.one ? 'one' : list ? 'list' : state.college ? 'colleges' : 'all', ticked: new Set(startTicks(groups, state.college, state.typed)), subject: '', body: '' };
  const people = () => ({ one: [start.one], list, all: everyone }[draft.to] ?? groups.filter((g) => draft.ticked.has(g.id)).flatMap((g) => g.students));
  const toLabel = (n) => ({ one: `${start.one?.name} (${start.one?.email})`, list: `The ${plural(n)} in the list under Students`, all: `Everyone in ${c.name}: ${plural(n)}` }[draft.to] ??
    `${plural(n)}: ${groups.filter((g) => draft.ticked.has(g.id)).map((g) => g.name).join(', ')}`);
  const call = (mode, ids) => staffCall({ action: 'send_message', mode, cohort_id: c.id, student_ids: ids, message: { subject: draft.subject, body: draft.body }, background: true });
  // show: scroll to the note, which can be below a long email
  const note = (text, show = true) => { const n = $('#mNote'); n.textContent = text; if (show) n.scrollIntoView({ block: 'nearest' }); };
  /** Run a button of the open dialog: every button waits, and an error is shown in the dialog. */
  const busy = async (fn, onError = (e) => e.message) => {
    const bs = $$('#dlgFoot button'); bs.forEach((x) => { x.disabled = true; });
    try { await fn(); } catch (e) { note(onError(e)); } finally { bs.forEach((x) => { x.disabled = false; }); }
  };

  // Step 1: who it goes to, the subject and the message. Resolves with the preview from the server, or null.
  // A div, not a form: a form with one text box sends itself when Enter is pressed in it.
  const write = () => {
    const to = start.one ? `<div class="full"><span class="hint">To</span><br><strong>${esc(start.one.name)}</strong> <span class="hint">${esc(start.one.email)}${start.one.status === 'withdrawn' ? ' · withdrawn' : ''}</span></div>`
      : `<label class="f full">To <select id="mTo">
          ${list ? `<option value="list">The ${plural(list.length)} in the list under Students</option>` : ''}
          <option value="all">Everyone in ${esc(c.name)} (${everyone.length})</option><option value="colleges">Chosen colleges</option></select></label>
        <fieldset class="full ticks" id="mColleges" hidden><legend class="sr">Colleges</legend>${groups.map((g) =>
          `<label class="check"><input type="checkbox" value="${esc(g.id)}"${draft.ticked.has(g.id) ? ' checked' : ''}><span>${esc(g.name)} <span class="hint">${g.students.length}</span></span></label>`).join('')}</fieldset>`;
    const p = dialog(start.one ? `Email ${start.one.name}` : 'Write an email', `<div class="grid">${to}
      <label class="f full">Subject <input type="text" id="mSubject" maxlength="140" autocomplete="off" value="${esc(draft.subject)}"></label>
      <label class="f full">Message <small>${start.one ? 'The email' : 'Each student gets their own email. It'} starts with "Hi" and ${start.one ? 'the' : 'their'} first name and ends with the contact address, so write only the message. Leave an empty line between paragraphs. Links can be clicked.</small>
        <textarea id="mBody" rows="10" maxlength="4000">${esc(draft.body)}</textarea></label>
      <p class="hint full" id="mNote" role="status" style="margin:0"></p></div>`,
    [{ label: 'Cancel', value: null, ghost: true }, { label: 'See the email', onClick: (done) => {
      draft.subject = $('#mSubject').value.trim(); draft.body = $('#mBody').value.trim();
      const ids = people().map((s) => s.id);
      if (!ids.length) { note('Tick at least one college.'); return; }
      if (draft.subject.length < 3) { note('Give the email a subject.'); $('#mSubject').focus(); return; }
      if (!draft.body) { note('Write the message.'); $('#mBody').focus(); return; }
      busy(async () => done({ ids, ...(await call('preview', ids)) }));
    } }]);
    const sync = () => {
      if (start.one) return;
      draft.to = $('#mTo').value;
      $('#mColleges').hidden = draft.to !== 'colleges';
      draft.ticked = new Set($$('#mColleges input:checked').map((x) => x.value));
      const n = people().length;
      note(draft.to === 'colleges' && !n ? 'Tick the colleges to write to.' : `${plural(n)} will get this email.${list && draft.to === 'list' && list.length < filteredStudents().length ? ' Students who have withdrawn are left out.' : ''}`, false);
    };
    if (!start.one) { $('#mTo').value = draft.to; $('#mTo').addEventListener('change', sync); $$('#mColleges input').forEach((x) => x.addEventListener('change', sync)); }
    sync();
    (draft.subject ? $('#mBody') : $('#mSubject')).focus();
    return p;
  };

  // Step 2: the email as the server will send it. Resolves with what was sent, 'back', or null.
  const preview = (pv) => {
    const who = start.one ? start.one.name.trim().split(/\s+/)[0] : plural(pv.students);
    const p = dialog('Check the email', `<dl class="kv"><dt>To</dt><dd>${esc(toLabel(pv.students))}</dd><dt>Subject</dt><dd>${esc(pv.subject)}</dd></dl>
      <iframe class="mailframe" id="mFrame" sandbox="allow-same-origin" title="The email as it will arrive"></iframe>
      ${pv.students > 1 ? `<p class="hint" style="margin:0 0 8px">This is the email as ${esc(pv.as)} will get it. Each student gets their own, with their own first name.</p>` : ''}
      <p class="hint" id="mNote" role="status" style="margin:0"></p>`,
    [{ label: 'Back', value: 'back', ghost: true },
      { label: 'Send a test to me', ghost: true, onClick: () => busy(async () => {
        note('Sending the test…');
        const r = await call('test', pv.ids);
        note(r.status === 'sent' ? `Test sent to ${state.me.email}. Check your inbox and spam folder.` : `The test was not sent: ${r.error ?? r.status}`);
      }) },
      { label: `Send to ${who}`, onClick: (done) => busy(async () => {
        note('Sending…');
        done(await call('send', pv.ids));
      }, (e) => `${e.message} Before sending again, look under Emails: some may have gone out.`) }]);
    const frame = $('#mFrame');
    // the frame runs no scripts; it is as tall as the email, and its links don't open inside it
    frame.addEventListener('load', () => {
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      doc.addEventListener('click', (e) => e.preventDefault());
      frame.style.height = `${doc.documentElement.scrollHeight}px`;
    });
    frame.srcdoc = pv.html;
    return p;
  };

  let sent = null;
  while (!sent) {
    const pv = await write();
    if (!pv) return;
    const next = await preview(pv);
    if (!next) return;
    if (next !== 'back') sent = next;
  }
  // Any that failed (the daily limit of a sending account, a time limit) can be sent again, to those students only.
  for (;;) {
    if (sent.batch) { followSend(sent, draft.subject, (ids) => call('send', ids)); return; }
    toast(sent.students === 1 ? (sent.emails_sent ? 'Email sent' : 'The email was not sent') : `${sent.emails_sent} of ${plural(sent.students, 'email')} sent`);
    if (state.tab === 'emails') renderEmails();
    if (!sent.failed.length) return;
    const failed = sent.failed;
    const again = await dialog(`${plural(failed.length, 'email')} not sent`, `<p>${sent.emails_sent} of ${sent.students} went out. The list under Emails shows why each of the others failed.</p><p class="hint" id="mNote" role="status" style="margin:0"></p>`,
      [{ label: 'Close', value: null, ghost: true }, { label: `Send to ${failed.length === 1 ? 'that student' : `those ${failed.length}`} again`, onClick: (done) => busy(async () => { note('Sending…'); done(await call('send', failed)); }) }]);
    if (!again) return;
    sent = again;
  }
}
$('#writeEmail').addEventListener('click', () => writeEmail());
$('#emailList').addEventListener('click', () => writeEmail({ list: true }));

// ------------------------------------------------------------ settings
function renderSettings() {
  const f = $('#settingsForm'), s = state.settings ?? {};
  const w = weights(s.scoring);
  const field = (group, [k, label]) => `<label>${esc(label)}<input type="number" min="0" max="100" step="0.5" data-w="${group}.${k}" value="${w[group][k]}"></label>`;
  $('#wTeam').innerHTML = TEAM_PARTS.map((p) => field('team', p)).join('');
  $('#wMember').innerHTML = MEMBER_PARTS.map((p) => field('member', p)).join('');
  const d = s.scoring?.deliverables ?? DEFAULT_DELIVERABLES;
  const fill = { ...s, auto_select: w.auto_select, judge_runs: w.judge_runs, select_pct: w.select_pct, team_out_after: w.team_out_after, member_out_after: w.member_out_after,
    deliverables: Object.entries(d).map(([k, v]) => `${k}: ${v.join(', ')}`).join('\n') };
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = Boolean(fill[el.name]); else el.value = fill[el.name] ?? '';
  }
}
$('#settingsForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const x = Object.fromEntries(fd.entries());
  const scoring = { team: {}, member: {}, auto_select: e.target.auto_select.checked, judge_runs: x.judge_runs, select_pct: x.select_pct,
    team_out_after: x.team_out_after, member_out_after: x.member_out_after, deliverables: x.deliverables };
  for (const el of $$('[data-w]', e.target)) { const [g, k] = el.dataset.w.split('.'); scoring[g][k] = el.value; }
  const settings = { contact: x.contact, site_url: x.site_url, retention_days: x.retention_days, github_checker: x.github_checker,
    starter_repo: x.starter_repo, hold_feedback: e.target.hold_feedback.checked, scoring };
  run(e.submitter, async () => { await staffCall({ action: 'save_settings', settings }); toast('Settings saved'); await loadAll(); });
});

// ------------------------------------------------------------ cohorts (admins)
const COHORT_STATUS = [['draft', 'Draft (hidden)'], ['open', 'Open for registration'], ['running', 'Running'], ['completed', 'Completed'], ['archived', 'Archived']];
const outlineText = (o) => (o ?? []).map((w) => `${w.week} | ${w.label} | ${w.title}`).join('\n');

function renderCohorts() {
  $('#cohortTable').innerHTML = `<thead><tr><th>Cohort</th><th>Status</th><th>Dates</th><th class="num">Registered</th><th class="num">Sessions</th><th></th></tr></thead><tbody>` +
    (state.cohorts.length ? state.cohorts.map((c) => {
      const n = state.students.filter((s) => s.cohort_id === c.id && s.status !== 'withdrawn').length;
      const ns = state.sessions.filter((s) => s.cohort_id === c.id).length;
      return `<tr><td>${esc(c.name)}<br><span class="hint">${esc(c.id)}</span></td>
        <td><span class="badge">${esc(PHASE_LABEL[phase(c)] ?? c.status)}</span></td>
        <td>${esc(fmtRange(c.starts_on, c.ends_on))}${c.registration_deadline ? `<br><span class="hint">register by ${esc(c.registration_deadline)}</span>` : ''}</td>
        <td class="num">${n}${c.seat_limit ? ` / ${c.seat_limit}` : ''}</td><td class="num">${ns}</td>
        <td><div class="row"><button class="small ghost" data-cedit="${esc(c.id)}">Edit</button>
          <a class="btn small ghost" href="cohort.html?c=${encodeURIComponent(c.id)}" target="_blank" rel="noopener">View page</a></div></td></tr>`;
    }).join('') : '<tr><td colspan="6" class="hint">No cohorts yet.</td></tr>') + '</tbody>';
  $$('[data-cedit]').forEach((b) => b.addEventListener('click', () => editCohort(state.cohorts.find((c) => c.id === b.dataset.cedit))));
}
$('#addCohort').addEventListener('click', () => editCohort(null));

function editCohort(c) {
  const v = (k) => esc(c?.[k] ?? '');
  const body = `<form id="cohortForm" class="grid">
    <label class="f">Id <small>lowercase, e.g. ai-builders-mar-2027; can't change later</small><input type="text" name="id" value="${v('id')}"${c ? ' readonly' : ''} required></label>
    <label class="f">Name <input type="text" name="name" value="${v('name')}" required></label>
    <label class="f full">Headline <small>The big line on the cohort page</small><input type="text" name="headline" value="${v('headline')}" maxlength="120"></label>
    <label class="f full">Summary <textarea name="summary" rows="2" maxlength="600">${v('summary')}</textarea></label>
    <label class="f">Status <select name="status">${COHORT_STATUS.map(([k, l]) => `<option value="${k}"${(c?.status ?? 'draft') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Register by <input type="date" name="registration_deadline" value="${v('registration_deadline')}"></label>
    <label class="f">Starts <input type="date" name="starts_on" value="${v('starts_on')}"></label>
    <label class="f">Ends <input type="date" name="ends_on" value="${v('ends_on')}"></label>
    <label class="f">Seat limit <small>optional, whole cohort</small><input type="number" name="seat_limit" min="1" value="${v('seat_limit')}"></label>
    <label class="f">Team size <input type="number" name="team_size" min="2" max="6" value="${c?.team_size ?? 4}"></label>
    <label class="f full">Live session line <small>Shown on the page and in emails</small><input type="text" name="session_info" value="${v('session_info')}" placeholder="Sundays, 11:00 am to 12:00 pm IST (optional, recorded)"></label>
    <label class="f">Standing meeting link <input type="url" name="session_link" value="${v('session_link')}"></label>
    <label class="f">Guide link <input type="url" name="guide_link" value="${v('guide_link')}"></label>
    <label class="f full">Weekly outline <small>One line a week: week | label | title</small><textarea name="outline" rows="4" placeholder="1 | Data | Build a search-ready database from your data">${esc(outlineText(c?.outline))}</textarea></label>
    <label class="f">Order on the home page <small>lower first</small><input type="number" name="sort" value="${c?.sort ?? 0}"></label>
  </form>`;
  dialog(c ? `Edit ${c.name}` : 'Add cohort', body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: (done) => run(null, async () => {
    const cohortRow = Object.fromEntries(new FormData($('#cohortForm')).entries());
    const r = await staffCall({ action: 'save_cohort', cohort: cohortRow, is_new: !c });
    toast('Cohort saved'); done(null);
    state.cohort = r.id; localStorage.setItem('admin.cohort', r.id);
    await loadAll();
  }) }]);
}

// ------------------------------------------------------------ sessions
const cohortSessions = () => state.sessions.filter((s) => s.cohort_id === state.cohort)
  .sort((a, b) => (a.starts_at ? Date.parse(a.starts_at) : 0) - (b.starts_at ? Date.parse(b.starts_at) : 0));
const toLocalInput = (iso) => (iso ? new Date(Date.parse(iso) + 5.5 * 3600e3).toISOString().slice(0, 16) : '');

function renderSessions() {
  const c = cohort();
  $('#sessionTools').hidden = !isAdmin() || !c;
  if (!c) { $('#sessionTable').innerHTML = '<tbody><tr><td class="hint">Choose or add a cohort first.</td></tr></tbody>'; return; }
  const list = cohortSessions();
  const people = state.students.filter((s) => inScope(s) && s.status !== 'withdrawn');
  const counts = new Map(attendanceBySession(list, state.attendance, people).map((r) => [r.id, r]));
  const now = Date.now();
  $('#sessionTable').innerHTML = `<thead><tr><th>When</th><th>Session</th><th>Links</th><th class="num">Attended</th><th></th></tr></thead><tbody>` +
    (list.length ? list.map((s) => {
      const past = s.starts_at && Date.parse(s.starts_at) < now;
      const cnt = counts.get(s.id);
      const buttons = !isAdmin() ? '' : [
        `<button class="small ghost" data-sedit="${s.id}">Edit</button>`,
        `<button class="small ghost" data-spub="${s.id}">${s.published ? 'Unpublish' : 'Publish'}</button>`,
        s.kind === 'live' && !past && s.published ? `<button class="small ghost" data-sremind="${s.id}">${s.reminded_at ? 'Remind again' : 'Send reminder'}</button>` : '',
        s.recording_url && s.published ? `<button class="small ghost" data-srec="${s.id}">Email recording</button>` : '',
        s.kind === 'live' && past ? `<button class="small ghost" data-satt="${s.id}">Attendance</button>` : '',
        `<button class="small danger" data-sdel="${s.id}">Delete</button>`,
      ].join(' ');
      return `<tr><td>${s.starts_at ? esc(istLabel(s.starts_at)) : '<span class="hint">recording only</span>'}${s.week ? `<br><span class="hint">week ${s.week}</span>` : ''}</td>
        <td><strong>${esc(s.title)}</strong> ${s.published ? '<span class="badge confirmed">published</span>' : '<span class="badge registered">draft</span>'}
          ${s.reminded_at ? `<br><span class="hint">reminder sent ${esc(fmtDate(s.reminded_at))}</span>` : ''}</td>
        <td>${s.join_url ? `<a href="${esc(s.join_url)}" target="_blank" rel="noopener">meeting</a>` : s.kind === 'live' ? '<span class="hint">standing link</span>' : ''}
          ${s.recording_url ? `<br><a href="${esc(s.recording_url)}" target="_blank" rel="noopener">recording</a>` : past && s.kind === 'live' ? '<br><span class="hint">no recording yet</span>' : ''}</td>
        <td class="num">${s.kind === 'live' && past ? `${cnt?.attended ?? 0} / ${cnt?.of ?? 0}` : ''}</td>
        <td><div class="row">${buttons}</div></td></tr>`;
    }).join('') : '<tr><td colspan="5" class="hint">No sessions yet. Plan the weekly live sessions, or add one.</td></tr>') + '</tbody>';

  const byId = (id) => state.sessions.find((s) => s.id === id);
  $$('[data-sedit]').forEach((b) => b.addEventListener('click', () => editSession(byId(b.dataset.sedit))));
  $$('[data-spub]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const s = byId(b.dataset.spub);
    await staffCall({ action: 'publish_sessions', cohort_id: s.cohort_id, session_ids: [s.id], published: !s.published });
    toast(s.published ? 'Unpublished' : 'Published'); await loadAll();
  })));
  $$('[data-sremind]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.sremind);
    const n = state.students.filter((x) => x.cohort_id === s.cohort_id && x.status !== 'withdrawn').length;
    if (!(await confirmAction('Send reminder', `Email ${n} participants about "${esc(s.title)}" (${esc(istLabel(s.starts_at))}) with the joining link?`, 'Send'))) return;
    run(b, async () => {
      const r = await staffCall({ action: 'remind_session', session_id: s.id, again: Boolean(s.reminded_at) });
      toast(`${r.emails_sent} reminders sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`); await loadAll();
    });
  }));
  $$('[data-srec]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.srec);
    if (!(await confirmAction('Email the recording', `Tell everyone in the cohort that the recording of "${esc(s.title)}" is up?`, 'Send'))) return;
    run(b, async () => {
      const r = await staffCall({ action: 'announce_recording', session_id: s.id });
      toast(`${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`);
    });
  }));
  $$('[data-satt]').forEach((b) => b.addEventListener('click', () => importAttendance(byId(b.dataset.satt))));
  $$('[data-sdel]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.sdel);
    const n = state.attendance.filter((a) => a.session_id === s.id).length;
    if (!(await confirmAction('Delete session', `Delete "${esc(s.title)}"?${n ? ` Its attendance (${n} students) is deleted too.` : ''} This can't be undone.`, 'Delete', true))) return;
    run(b, async () => { await staffCall({ action: 'delete_session', session_id: s.id, force: true }); toast('Session deleted'); await loadAll(); });
  }));
}

function editSession(s, kind = s?.kind ?? 'live') {
  const v = (k) => esc(s?.[k] ?? '');
  const body = `<form id="sessionForm" class="grid">
    <label class="f full">Title <input type="text" name="title" value="${v('title')}" maxlength="140" required></label>
    <label class="f">Kind <select name="kind"><option value="live"${kind === 'live' ? ' selected' : ''}>Live session</option><option value="recorded"${kind === 'recorded' ? ' selected' : ''}>Recording only</option></select></label>
    <label class="f">Week <small>optional</small><input type="number" name="week" min="1" max="52" value="${v('week')}"></label>
    <label class="f">Starts <small>India time</small><input type="datetime-local" name="starts_at" value="${toLocalInput(s?.starts_at)}"></label>
    <label class="f">Minutes <input type="number" name="duration_min" min="10" max="480" value="${s?.duration_min ?? 60}"></label>
    <label class="f full">Meeting link <small>Empty = the cohort's standing link</small><input type="url" name="join_url" value="${v('join_url')}"></label>
    <label class="f full">Recording link <small>YouTube (unlisted) or Google Drive plays on the cohort page</small><input type="url" name="recording_url" value="${v('recording_url')}"></label>
    <label class="f full">Slides and code <input type="url" name="resources_url" value="${v('resources_url')}"></label>
    <label class="f full">What it covers <textarea name="summary" rows="3" maxlength="2000">${v('summary')}</textarea></label>
    <label class="check full"><input type="checkbox" name="published"${s?.published ? ' checked' : ''}> Published: participants can see it</label>
  </form>`;
  dialog(s ? 'Edit session' : kind === 'recorded' ? 'Add recording' : 'Add session', body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: (done) => run(null, async () => {
    const f = new FormData($('#sessionForm'));
    const session = { ...Object.fromEntries(f.entries()), published: f.get('published') === 'on', cohort_id: state.cohort, id: s?.id ?? '' };
    await staffCall({ action: 'save_session', session });
    toast('Session saved'); done(null); await loadAll();
  }) }]);
}
$('#addSession').addEventListener('click', () => editSession(null, 'live'));
$('#addRecording').addEventListener('click', () => editSession(null, 'recorded'));
$('#publishAll').addEventListener('click', async (e) => {
  const drafts = cohortSessions().filter((s) => !s.published).length;
  if (!drafts) { toast('Every session is already published.'); return; }
  if (!(await confirmAction('Publish all', `Publish ${drafts} draft sessions? Participants will see them on their cohort page.`, 'Publish'))) return;
  run(e.target, async () => { const r = await staffCall({ action: 'publish_sessions', cohort_id: state.cohort }); toast(`${r.sessions} sessions published`); await loadAll(); });
});
$('#exportAttendance').addEventListener('click', () => {
  const people = state.students.filter((s) => inScope(s) && s.status !== 'withdrawn')
    .map((s) => ({ ...s, college: studentCollege(s), team: state.teams.find((t) => t.id === s.team_id)?.name ?? '' }));
  const csv = attendanceCsv(cohortSessions(), state.attendance, people);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
  a.download = `attendance-${state.cohort}-${state.college || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});
$('#planSessions').addEventListener('click', () => {
  const c = cohort();
  const body = `<p>Adds one live session a week from ${esc(fmtRange(c.starts_on, c.ends_on))}, titled from the weekly outline. Weeks that already have a session are skipped. New sessions are saved as drafts.</p>
    <form id="planForm" class="grid">
      <label class="f">Day <select name="weekday">${['sunday', 'saturday', 'friday', 'thursday', 'wednesday', 'tuesday', 'monday'].map((d) => `<option>${d}</option>`).join('')}</select></label>
      <label class="f">Time <small>India time</small><input type="time" name="time" value="11:00"></label>
      <label class="f">Minutes <input type="number" name="duration_min" value="60" min="10" max="480"></label>
    </form>`;
  dialog('Plan weekly live sessions', body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Add sessions', onClick: (done) => run(null, async () => {
    const f = Object.fromEntries(new FormData($('#planForm')).entries());
    const r = await staffCall({ action: 'plan_sessions', cohort_id: state.cohort, ...f });
    toast(`${r.added} sessions added${r.skipped ? `, ${r.skipped} weeks already had one` : ''}`); done(null); await loadAll();
  }) }]);
});

function importAttendance(s) {
  const present = state.students.filter((x) => state.attendance.some((a) => a.session_id === s.id && a.student_id === x.id));
  const body = `<p>Paste the participant list from Google Meet or Zoom (or one name or email per line). Emails match exactly; names match when only one student has that name.</p>
    <textarea id="attPaste" rows="8" style="width:100%" placeholder="One name or email per line"></textarea>
    <div id="attResult" class="hint" style="margin-top:10px"></div>
    <h3 style="margin-top:16px">Marked present (${present.length})</h3>
    <ul class="plain">${present.map((p) => `<li>${esc(p.name)} <button class="small ghost" data-unmark="${p.id}">Remove</button></li>`).join('') || '<li class="hint">Nobody yet.</li>'}</ul>`;
  let checked = false;
  dialog(`Attendance: ${s.title}`, body, [
    { label: 'Close', value: null, ghost: true },
    { label: 'Check list', ghost: true, onClick: () => run(null, async () => {
      const r = await staffCall({ action: 'match_attendance', session_id: s.id, pasted: $('#attPaste').value });
      checked = true;
      $('#attResult').innerHTML = `<strong>${r.matched.length} matched</strong>${r.matched.length ? `: ${r.matched.map((m) => esc(m.name)).join(', ')}` : ''}` +
        (r.ambiguous.length ? `<br>${r.ambiguous.length} names match more than one student (add their email): ${r.ambiguous.map(esc).join('; ')}` : '') +
        (r.unmatched.length ? `<br>${r.unmatched.length} not found: ${r.unmatched.map(esc).join('; ')}` : '');
    }) },
    { label: 'Save attendance', onClick: (done) => run(null, async () => {
      if (!checked) { toast('Check the list first.'); return; }
      const r = await staffCall({ action: 'save_attendance', session_id: s.id, pasted: $('#attPaste').value });
      toast(`${r.added} students marked present`); done(null); await loadAll();
    }) },
  ]);
  $$('[data-unmark]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    await staffCall({ action: 'set_attendance', session_id: s.id, student_id: b.dataset.unmark, present: false });
    b.closest('li').remove();
    await loadAll();
  })));
}

// ------------------------------------------------------------ announcements
async function renderNews() {
  $('#newsForm').hidden = !isAdmin() || !cohort();
  if (!cohort()) { $('#newsList').innerHTML = '<p class="hint">Choose or add a cohort first.</p>'; return; }
  const { data, error } = await sb.from('announcements').select('*').eq('cohort_id', state.cohort).order('created_at', { ascending: false });
  if (error) { toast(error.message); return; }
  $('#newsList').innerHTML = (data ?? []).map((n) => `<article class="news${n.pinned ? ' pinned' : ''}">
    <div class="when mono">${esc(fmtDate(n.created_at))} · ${esc(n.created_by)}${n.emailed_at ? ' · emailed' : ''}${n.pinned ? ' · pinned' : ''}</div>
    <strong>${esc(n.title)}</strong><p>${esc(n.body).replace(/\n/g, '<br>')}</p>
    ${isAdmin() ? `<button class="small ghost" data-ndel="${n.id}">Delete</button>` : ''}</article>`).join('') || '<p class="hint">No announcements yet.</p>';
  $$('[data-ndel]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmAction('Delete announcement', 'Participants will no longer see it. Emails already sent stay sent.', 'Delete', true))) return;
    run(b, async () => { await staffCall({ action: 'delete_announcement', announcement_id: b.dataset.ndel }); toast('Deleted'); renderNews(); });
  }));
}
$('#newsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const email = f.get('email') === 'on';
  if (email) {
    const n = state.students.filter((s) => inCohort(s) && s.status !== 'withdrawn').length;
    if (!(await confirmAction('Post and email', `Email this announcement to ${n} participants of ${esc(cohort().name)}?`, 'Post and email'))) return;
  }
  const announcement = { cohort_id: state.cohort, title: f.get('title'), body: f.get('body'), pinned: f.get('pinned') === 'on' };
  run(e.submitter, async () => {
    const r = await staffCall({ action: 'post_announcement', announcement, email });
    toast(email ? `Posted, ${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}` : 'Posted');
    e.target.reset(); renderNews();
  });
});

// ------------------------------------------------------------ scores (admins act; coordinators read their college)
const DELIVERY_CLS = { on_time: 'confirmed', late: 'registered', pending: 'registered', missing: 'rejected' };
const badgeOf = (cls, label, title = '') => `<span class="badge ${cls}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</span>`;

/** Every published team of the chosen cohort with its weeks, members and scores, and the proposed selection. */
function scoreResults() {
  const now = Date.now();
  const held = state.sessions.filter((se) => se.cohort_id === state.cohort && se.kind === 'live' && se.published && se.starts_at && Date.parse(se.starts_at) < now).map((se) => se.id);
  const scoring = state.settings?.scoring;
  const results = cohortResults({
    teams: state.teams.filter((t) => t.cohort_id === state.cohort), students: state.students, teamWeeks: state.teamWeeks,
    memberWeeks: state.memberWeeks, checkins: state.checkins, attendance: state.attendance, held,
    teamJudging: state.teamJudging, memberJudging: state.memberJudging, scoring,
  });
  return { results, ...selection(results, scoring) };
}

function renderScores() {
  const { results, proposed, selectCount, ready } = scoreResults();
  const shown = results.filter((r) => !state.college || r.t.college_id === state.college)
    .sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
  const cohortWeeks = state.teamWeeks.filter((w) => w.cohort_id === state.cohort);
  const held = [...new Set(cohortWeeks.filter((w) => !w.released_at).map((w) => w.week))].sort((a, b) => a - b);
  const selected = results.filter((r) => r.judging?.selected);
  const lastRun = cohortWeeks.reduce((a, w) => (w.scored_at > a ? w.scored_at : a), '');
  const aiErrors = cohortWeeks.filter((w) => w.ai_error).length;
  const judgeErrors = results.filter((r) => r.judging?.ai_error && !r.judging?.ai_judged_at).length;
  const models = [...new Set([...cohortWeeks.map((w) => w.model), ...results.map((r) => r.judging?.ai_model)].filter(Boolean))];
  const c = cohort(), w8 = weights(state.settings?.scoring);
  const eligible = results.filter((r) => r.weeks.length && r.score.eligible);
  const judged = eligible.filter((r) => r.score.judging.judged).length;

  $('#scoreActions').innerHTML = isAdmin() ? [
    ...held.map((w) => `<button class="small" data-release="${w}">Release week ${w} feedback (${cohortWeeks.filter((x) => x.week === w && !x.released_at).length} teams)</button>`),
    results.length ? `<button class="small ghost" id="confirmSelection">${selected.length ? 'Change the selection…' : w8.auto_select ? 'Select now, by hand…' : 'Confirm the selection…'}</button>` : '',
  ].join('') : '';
  $('#scoreStats').innerHTML = [
    ['Teams scored', `${results.filter((r) => r.weeks.length).length} / ${results.length}`],
    ['Out (missed weeks)', results.filter((r) => r.weeks.length && !r.score.eligible).length],
    ['Final judging', eligible.length ? `${judged} / ${eligible.length}` : '–'],
    [`To select (top ${w8.select_pct}%)`, selectCount],
    ['Selected', selected.length],
    ['Last run', lastRun ? fmtDate(lastRun) : 'not yet'],
    ['AI', models.length ? models.join(', ') : cohortWeeks.length ? 'not set up: rules only' : '–'],
  ].map(([l, v]) => `<div class="stat"><b style="font-size:22px">${esc(String(v))}</b><span>${l}</span></div>`).join('') +
    (aiErrors ? `<p class="warn" style="grid-column:1/-1">The AI review failed for ${aiErrors} team-weeks: open a team to see why. Run the job again from GitHub Actions with "force".</p>` : '') +
    (judgeErrors ? `<p class="warn" style="grid-column:1/-1">The final judging failed for ${judgeErrors} teams; the next run tries again. Open a team to see why.</p>` : '') +
    `<p class="hint" style="grid-column:1/-1">${selected.length
      ? `Selected ${selected.some((r) => r.judging?.selected_by === 'ai') ? 'automatically by the scoring job' : 'by staff'}${c?.selection_at ? ` on ${esc(fmtDate(c.selection_at))}` : ''}. Each selected team is emailed once.`
      : w8.auto_select
        ? ready ? 'Every eligible team is judged: the next run of the scoring job selects the top teams and emails them.'
          : 'After the last week\'s late window the scoring job judges every team, then selects the top teams and emails them by itself.'
        : 'Automatic selection is off (Settings): confirm the selection here once the teams are judged.'}</p>`;

  const weeksN = Math.max(0, ...cohortWeeks.map((w) => w.week));
  $('#scoreTable').innerHTML = `<thead><tr><th class="num">#</th><th>Team</th><th>Weeks</th><th class="num">1 PR + 1 review</th><th class="num">AI estimate</th><th class="num">Score</th><th>Status</th><th></th></tr></thead><tbody>` +
    (shown.length ? shown.map((r, i) => {
      const mw = r.people.flatMap((p) => p.weeks);
      const flags = r.weeks.reduce((a, w) => a + (w.flags?.length ?? 0), 0);
      const status = [
        r.weeks.length && !r.score.eligible ? badgeOf('rejected', `out: ${r.score.missed} missed`) : '',
        proposed.has(r.id) && !selected.length ? badgeOf('registered', 'proposed') : '',
        r.judging?.selected ? badgeOf('confirmed', 'selected') : '',
        r.score.judging.judged ? badgeOf('', 'judged') : '',
        r.score.judging.marks.some((m) => m.from === 'staff') ? badgeOf('registered', 'staff marks') : '',
        r.score.override !== null ? badgeOf('registered', 'override') : '',
        flags ? `<span class="badge rejected" title="Flags for staff">${flags} flag${flags === 1 ? '' : 's'}</span>` : '',
      ].filter(Boolean).join(' ');
      return `<tr><td class="num">${i + 1}</td><td><strong>${esc(r.t.name)}</strong>${state.college ? '' : `<br><span class="hint">${esc(collegeName(r.t.college_id))}</span>`}</td>
        <td><div class="chips">${Array.from({ length: weeksN }, (_, k) => k + 1).map((w) => {
          const x = r.weeks.find((y) => y.week === w);
          return x ? badgeOf(DELIVERY_CLS[x.delivery], `W${w}`, `${DELIVERY[x.delivery]}${x.released_at ? '' : ' · feedback held'}`) : badgeOf('', `W${w}`, 'not scored');
        }).join('')}</div></td>
        <td class="num">${mw.length ? `${mw.filter((m) => m.rule_met).length} / ${mw.length}` : '–'}</td>
        <td class="num">${r.ai.total ?? '–'}</td>
        <td class="num"><strong>${r.score.total ?? '–'}</strong></td>
        <td>${status}</td>
        <td><button class="small ghost" data-steam="${r.id}">Open</button></td></tr>`;
    }).join('') : `<tr><td colspan="8" class="hint">No published teams in this cohort${state.college ? ' and college' : ''} yet.</td></tr>`) + '</tbody>';

  $$('[data-steam]').forEach((b) => b.addEventListener('click', () => openScoreTeam(b.dataset.steam)));
  $$('[data-release]').forEach((b) => b.addEventListener('click', async () => {
    const w = Number(b.dataset.release);
    if (!(await confirmAction('Release feedback', `Show week ${w}'s feedback to every team that hasn't seen it yet, and email it to them? Check it first: open a team to read and correct its feedback.`, 'Release and email'))) return;
    run(b, async () => {
      const r = await staffCall({ action: 'release_feedback', cohort_id: state.cohort, week: w });
      toast(`Released to ${r.released} teams, ${r.emails_sent} emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`); await loadAll();
    });
  }));
  $('#confirmSelection')?.addEventListener('click', () => confirmSelection(results, proposed, selectCount));
}

async function confirmSelection(results, proposed, selectCount) {
  const already = results.filter((r) => r.judging?.selected);
  const pick = already.length ? new Set(already.map((r) => r.id)) : proposed;
  const list = [...results].sort((a, b) => Number(b.score.eligible) - Number(a.score.eligible) || (b.score.total ?? -1) - (a.score.total ?? -1));
  const body = `<p>Tick the teams that present at RTIH (the top ${selectCount}). Teams start ticked by final score among eligible teams, those with their final judging first. Their members get the Distinction unless they missed the weekly rule too often. Saving by hand replaces the automatic selection: the scoring job won't select for this cohort again.</p>
    <p class="warn">Saving emails every member of each newly selected team: they present at RTIH, and whether they personally get the Distinction. A team is only emailed once, so be sure before you save.</p>
    <div class="tablebox"><table><thead><tr><th></th><th>Team</th><th class="num">Score</th><th>Final judging</th><th>Eligible</th></tr></thead><tbody>
    ${list.map((r) => `<tr><td><input type="checkbox" data-sel="${r.id}"${pick.has(r.id) ? ' checked' : ''}${r.score.eligible ? '' : ' disabled'}></td>
      <td>${esc(r.t.name)}<br><span class="hint">${esc(collegeName(r.t.college_id))}</span></td>
      <td class="num">${r.score.total ?? '–'}</td><td>${r.score.judging.judged ? 'done' : 'not yet'}</td>
      <td>${r.score.eligible ? 'yes' : `no, ${r.score.missed} missed`}</td></tr>`).join('')}</tbody></table></div>
    <p class="hint" id="selCount"></p>`;
  const save = (done) => {
    const ids = $$('[data-sel]:checked').map((x) => x.dataset.sel);
    run(null, async () => {
      const r = await staffCall({ action: 'select_teams', cohort_id: state.cohort, team_ids: ids });
      done(true); toast(`${r.selected} teams selected; ${r.teams} newly selected teams emailed (${r.emails_sent} emails${r.emails_failed ? `, ${r.emails_failed} failed` : ''})`); await loadAll();
    });
  };
  const p = dialog('Confirm the selection', body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save the selection', onClick: save }], { wide: true });
  const count = () => { $('#selCount').textContent = `${$$('[data-sel]:checked').length} ticked; the top ${weights(state.settings?.scoring).select_pct}% is ${selectCount} teams.`; };
  $$('[data-sel]').forEach((x) => x.addEventListener('change', count)); count();
  await p;
}

/** One team: its score, the final judging (with any staff marks), each member, and each week's evidence, feedback and flags. */
async function openScoreTeam(id) {
  const { results } = scoreResults();
  const r = results.find((x) => x.id === id);
  if (!r) return;
  const admin = isAdmin(), c = cohort();
  const parts = (x) => `<ul class="parts">${x.parts.map((p) => `<li><span>${esc(p.label)}</span><b>${p.points} / ${p.max}</b></li>`).join('')}</ul>`;
  const ul = (xs) => (xs?.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const name = new Map(r.people.map((p) => [p.m.id, p.m.name]));
  const repo = r.t.repo_url;

  const j = r.judging ?? {};
  const runs = Array.isArray(j.ai_runs) ? j.ai_runs : [];
  const judge = `<h4>Final judging</h4>
    <p class="hint">${j.ai_judged_at
      ? `Judged by the AI${j.ai_model ? ` (${esc(j.ai_model)})` : ''} on ${esc(fmtDate(j.ai_judged_at))}${runs.length > 1 ? `: ${runs.length} runs, each criterion keeps the middle mark` : ''}.`
      : 'Not judged yet: the AI judges every team once the last week\'s late window has closed. Until then the marks are its running estimate from the latest week.'}
      A staff mark replaces the AI's for that criterion; an override replaces the whole score. Both need care: they are kept in the audit log.</p>
    ${j.ai_error ? `<p class="warn">Final judging: ${esc(j.ai_error)}</p>` : ''}
    ${j.ai_summary ? `<p>${esc(j.ai_summary)}</p>` : ''}
    ${(j.ai_flags ?? []).length ? `<ul class="flag">${j.ai_flags.map((f) => `<li>${f.github ? `${esc(f.github)}: ` : ''}${esc(f.text)}${f.evidence?.length && repo ? ` ${f.evidence.map((n) => `<a href="${esc(repo)}/pull/${n}" target="_blank" rel="noopener">#${n}</a>`).join(' ')}` : ''}</li>`).join('')}</ul>` : ''}
    <div class="tablebox judge"><table><thead><tr><th>Criterion</th><th class="num">AI${j.ai_judged_at ? '' : ' estimate'}</th>${runs.length > 1 ? '<th class="num">Runs</th>' : ''}<th>Staff mark</th></tr></thead><tbody>
    ${r.score.judging.marks.map((m) => `<tr><td>${esc(m.label)} <span class="hint">/ ${m.max}</span>${m.why ? `<br><span class="hint">${esc(m.why)}</span>` : ''}</td>
      <td class="num">${m.ai ?? '–'}</td>${runs.length > 1 ? `<td class="num hint" style="white-space:nowrap">${runs.map((x) => x?.[m.key] ?? '–').join(' · ')}</td>` : ''}
      <td><input type="number" min="0" max="${m.max}" step="0.5" data-panel="${m.key}" value="${j.panel?.[m.key] ?? ''}"${admin ? '' : ' disabled'} aria-label="Staff mark for ${esc(m.label)}"></td></tr>`).join('')}
    </tbody></table></div>
    <label class="f">Note on the staff marks <textarea id="panelNote" rows="2"${admin ? '' : ' disabled'}>${esc(j.panel_note ?? '')}</textarea></label>
    <div class="row"><label class="f" style="flex:0 0 140px">Override score <input type="number" id="ovScore" min="0" max="100" step="0.1" value="${r.judging?.override_score ?? ''}"${admin ? '' : ' disabled'}></label>
      <label class="f" style="flex:1 1 260px">Reason <input type="text" id="ovReason" maxlength="1000" value="${esc(r.judging?.override_reason ?? '')}"${admin ? '' : ' disabled'}></label></div>
    ${admin ? '<button class="small" id="saveJudging" style="margin-top:10px">Save marks</button>' : ''}`;

  const members = `<h4>Members</h4><div class="tablebox"><table><thead><tr><th>Member</th>${r.weeks.map((w) => `<th>W${w.week}</th>`).join('')}<th class="num">Work · role · reviews (AI, /4)</th><th class="num">Score</th><th>Distinction</th><th></th></tr></thead><tbody>
    ${r.people.map((p) => {
      const avg = (k) => { const xs = p.weeks.map((w) => w[k]).filter((v) => typeof v === 'number'); return xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '–'; };
      return `<tr><td><strong>${esc(p.m.name)}</strong><br><span class="hint">${esc(p.m.team_role ?? 'member')} · ${p.m.github ? `<a href="https://github.com/${encodeURIComponent(p.m.github)}" target="_blank" rel="noopener">${esc(p.m.github)}</a>` : 'no GitHub'}</span></td>
        ${r.weeks.map((w) => {
          const x = p.weeks.find((y) => y.week === w.week);
          return `<td>${x ? badgeOf(x.rule_met ? 'confirmed' : 'rejected', `${x.merged_prs} PR · ${x.reviews} rev`, x.summary ?? '') : '–'}</td>`;
        }).join('')}
        <td class="num">${avg('substance')} · ${avg('role_fit')} · ${avg('review_quality')}</td>
        <td class="num"><strong>${p.score.total ?? '–'}</strong>${p.score.override !== null ? '<br><span class="hint">override</span>' : ''}</td>
        <td>${p.mj?.distinction ? badgeOf('registered', p.mj.distinction === 'include' ? 'included by staff' : 'excluded by staff', p.mj.reason) : p.score.ruledOut ? badgeOf('rejected', `out: ${p.score.misses} weeks`) : r.judging?.selected ? badgeOf('confirmed', 'yes') : '<span class="hint">if selected</span>'}</td>
        <td>${admin ? `<button class="small ghost" data-adjust="${p.m.id}">Adjust</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;

  const weeks = [...r.weeks].sort((a, b) => b.week - a.week).map((w) => {
    const fb = w.feedback ?? {};
    const ms = state.memberWeeks.filter((m) => m.team_id === r.id && m.week === w.week && m.summary);
    return `<article class="feedback"><div class="row between"><strong>Week ${w.week}</strong>
        <span>${badgeOf(DELIVERY_CLS[w.delivery], DELIVERY[w.delivery])} ${w.released_at ? badgeOf('', 'shown to team') : badgeOf('registered', 'held')}</span></div>
      <p class="hint">Scored ${esc(fmtDate(w.scored_at))}${w.final_at ? ` · late window closed ${esc(fmtDate(w.final_at))}` : ''} · ${w.model ? `AI: ${esc(w.model)}` : 'no AI'}${w.main_sha && repo ? ` · <a href="${esc(repo)}/tree/${esc(w.main_sha)}" target="_blank" rel="noopener">main at the deadline</a>` : ''}</p>
      ${w.ai_error ? `<p class="warn">AI review failed: ${esc(w.ai_error)}</p>` : ''}
      ${w.delivery_note ? `<p class="hint">Delivery set by staff: ${esc(w.delivery_note)}</p>` : ''}
      <div class="chips">${(w.deliverables ?? []).map((d) => badgeOf(DELIVERY_CLS[d.status], `${d.name}${d.path && d.path !== d.name ? ` (${d.path})` : ''}`, DELIVERY[d.status])).join('')}</div>
      ${(w.flags ?? []).length ? `<p class="hint" style="margin-top:8px">Flags</p><ul class="flag">${w.flags.map((f) => `<li>${f.github ? `${esc(f.github)}: ` : ''}${esc(f.text)}${f.evidence?.length && repo ? ` ${f.evidence.map((n) => `<a href="${esc(repo)}/pull/${n}" target="_blank" rel="noopener">#${n}</a>`).join(' ')}` : ''}</li>`).join('')}</ul>` : ''}
      <p class="hint" style="margin-top:8px">Merged pull requests (${(w.prs ?? []).length})</p>
      <ul>${(w.prs ?? []).map((p) => `<li><a href="${esc(p.url)}" target="_blank" rel="noopener">#${p.number}</a> ${esc(p.title)} <span class="hint">· ${esc(p.author)}</span></li>`).join('') || '<li class="hint">none</li>'}</ul>
      ${ms.length ? `<p class="hint">The AI on each member</p><ul>${ms.map((m) => `<li><strong>${esc(name.get(m.student_id) ?? '')}</strong>: ${esc(m.summary)} <span class="hint">(work ${m.substance ?? '–'}, role ${m.role_fit ?? '–'}, reviews ${m.review_quality ?? '–'})</span></li>`).join('')}</ul>` : ''}
      <p class="hint">Feedback to the team</p>
      ${fb.summary ? `<p>${esc(fb.summary)}</p>` : ''}${ul(fb.good)}${ul(fb.missing)}${ul(fb.next)}
      ${admin ? `<div class="row"><button class="small ghost" data-editfb="${w.week}">Edit feedback</button><button class="small ghost" data-delivery="${w.week}">Change delivery</button></div>` : ''}
    </article>`;
  }).join('') || '<p class="hint">Not scored yet: the job runs the morning after each Saturday deadline.</p>';

  const body = `<div class="scores"><div class="score"><div class="row between"><strong>Team score</strong><b class="big">${r.score.total ?? '–'}<small> / 100</small></b></div>${parts(r.score)}
      <p class="hint">${r.score.override !== null ? `Override (computed ${r.score.computed}): ${esc(r.judging.override_reason)}` : `AI-only estimate: ${r.ai.total ?? '–'}`}</p></div>
    <div class="score"><strong>${esc(collegeName(r.t.college_id))}</strong>
      <p>${repo ? `<a href="${esc(repo)}" target="_blank" rel="noopener">${esc(repo.replace('https://github.com/', ''))}</a>` : 'No repository linked'}</p>
      <p>${r.score.eligible ? 'Eligible for the selection.' : `Out of the selection: ${r.score.missed} missed weeks.`}${r.judging?.selected ? ' <strong>Selected.</strong>' : ''}</p></div></div>
    ${judge}${members}<h4>Weeks</h4>${weeks}`;
  const p = dialog(r.t.name, body, undefined, { wide: true });

  $('#saveJudging')?.addEventListener('click', (e) => run(e.target, async () => {
    const panel = Object.fromEntries($$('[data-panel]').map((x) => [x.dataset.panel, x.value]));
    await staffCall({ action: 'save_judging', team_id: id, panel, panel_note: $('#panelNote').value, override_score: $('#ovScore').value, override_reason: $('#ovReason').value });
    toast('Marks saved'); await loadAll(); openScoreTeam(id);
  }));
  $$('[data-adjust]').forEach((b) => b.addEventListener('click', () => adjustMember(id, b.dataset.adjust)));
  $$('[data-editfb]').forEach((b) => b.addEventListener('click', () => editFeedback(id, Number(b.dataset.editfb))));
  $$('[data-delivery]').forEach((b) => b.addEventListener('click', () => changeDelivery(id, Number(b.dataset.delivery))));
  await p;
}

async function adjustMember(teamId, studentId) {
  const st = state.students.find((x) => x.id === studentId);
  const mj = state.memberJudging.find((x) => x.student_id === studentId);
  const body = `<p>${esc(st.name)}: override their score or decide their Distinction yourself. Leave both empty to go back to the rules. The reason is kept in the audit log.</p>
    <label class="f">Score override <input type="number" id="mjScore" min="0" max="100" step="0.1" value="${mj?.override_score ?? ''}"></label>
    <label class="f">Distinction <select id="mjDist"><option value="">By the rule (team selected, weekly rule not missed too often)</option>
      <option value="include"${mj?.distinction === 'include' ? ' selected' : ''}>Include, if the team is selected</option>
      <option value="exclude"${mj?.distinction === 'exclude' ? ' selected' : ''}>Exclude</option></select></label>
    <label class="f">Reason <input type="text" id="mjReason" maxlength="1000" value="${esc(mj?.reason ?? '')}"></label>`;
  const save = (done) => run(null, async () => {
    await staffCall({ action: 'save_member_judging', student_id: studentId, override_score: $('#mjScore').value, distinction: $('#mjDist').value, reason: $('#mjReason').value });
    done(true); toast('Saved'); await loadAll(); openScoreTeam(teamId);
  });
  if ((await dialog(`Adjust: ${st.name}`, body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: save }])) === null) openScoreTeam(teamId);
}

async function editFeedback(teamId, week) {
  const w = state.teamWeeks.find((x) => x.team_id === teamId && x.week === week);
  const fb = w?.feedback ?? {};
  const area = (idName, label, v) => `<label class="f">${label} <small>one per line</small><textarea id="${idName}" rows="3">${esc((v ?? []).join('\n'))}</textarea></label>`;
  const body = `<p class="hint">What the team sees for week ${week}${w?.released_at ? ' (already shown to them; it has been emailed if released)' : ''}.</p>
    <label class="f">Summary <textarea id="fbSummary" rows="3" maxlength="600">${esc(fb.summary ?? '')}</textarea></label>
    ${area('fbGood', 'What went well', fb.good)}${area('fbMissing', 'What is missing', fb.missing)}${area('fbNext', 'Next steps', fb.next)}`;
  const save = (done) => run(null, async () => {
    await staffCall({ action: 'edit_feedback', team_id: teamId, week, feedback: { summary: $('#fbSummary').value, good: $('#fbGood').value, missing: $('#fbMissing').value, next: $('#fbNext').value } });
    done(true); toast('Feedback saved'); await loadAll(); openScoreTeam(teamId);
  });
  if ((await dialog(`Week ${week} feedback`, body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: save }])) === null) openScoreTeam(teamId);
}

async function changeDelivery(teamId, week) {
  const w = state.teamWeeks.find((x) => x.team_id === teamId && x.week === week);
  const body = `<p>Use this when the job got it wrong, for example a deliverable under a different file name. The job keeps your choice when it runs again.</p>
    <label class="f">Week ${week} <select id="dlv">${Object.entries(DELIVERY).map(([k, l]) => `<option value="${k}"${w?.delivery === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <label class="f">Reason <small>shown to the team</small><input type="text" id="dlvNote" maxlength="500" value="${esc(w?.delivery_note ?? '')}"></label>`;
  const save = (done) => run(null, async () => {
    await staffCall({ action: 'set_delivery', team_id: teamId, week, delivery: $('#dlv').value, note: $('#dlvNote').value });
    done(true); toast('Delivery changed'); await loadAll(); openScoreTeam(teamId);
  });
  if ((await dialog(`Week ${week} delivery`, body, [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', onClick: save }])) === null) openScoreTeam(teamId);
}
