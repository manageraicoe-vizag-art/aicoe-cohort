import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { callFn, configured, esc } from './api.js';
import { demoAdmin } from './demo-admin.js';
import { KEY_ROLE, makeTeams, pickNames, refreshTeam } from './teams.js';
import { fmtRange, phase, PHASE_LABEL } from './cohorts.js';
import { attendanceBySession, attendanceCsv, istLabel } from './schedule.js';

// Until js/config.js is filled in, the admin opens without sign-in on sample data (js/demo-admin.js).
const demo = configured ? null : demoAdmin(new URLSearchParams(location.search).get('as'));
const sb = demo ? demo.sb : createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const STUDENT_COLS = 'id, reference, cohort_id, college_id, name, student_id, email, phone, year, branch, github, coding, data, ui, writing, presenting, github_comfort, knows, consent_share_phone, consent_startups, status, team_id, team_role, created_at';
// Registration is free, so a registration is a place: "confirmed" is shown as Registered.
const STATUS = { confirmed: 'Registered', withdrawn: 'Withdrawn' };
const SKILLS = [['coding', 'Code'], ['data', 'Data'], ['ui', 'UI'], ['writing', 'Write'], ['presenting', 'Present'], ['github_comfort', 'Git']];

const TEAM_COLS = 'id, cohort_id, college_id, number, name, status, key_last4, key_sent_at, published_at, created_at';

const state = { me: null, cohorts: [], colleges: [], students: [], teams: [], sessions: [], attendance: [], settings: null,
  cohort: localStorage.getItem('admin.cohort') || '', college: '', tab: 'overview', draft: null, draftDirty: false, draftSaved: false, started: false };

// ------------------------------------------------------------ helpers
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
}
async function token() { return (await sb.auth.getSession()).data.session?.access_token; }
async function staffCall(body) { return demo ? demo.staff(body) : callFn('staff', body, await token()); }
const collegeName = (id) => state.colleges.find((c) => c.id === id)?.name ?? id;
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const statusLabel = (s) => STATUS[s] ?? s;
const isAdmin = () => state.me?.role === 'admin';
const cohort = () => state.cohorts.find((c) => c.id === state.cohort);

/** A dialog with buttons; resolves with the chosen button's value, or null. */
function dialog(title, bodyHtml, buttons = [{ label: 'Close', value: null, ghost: true }]) {
  const d = $('#dlg');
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
  $('#loginMsg').textContent = error ? error.message : `Check ${email} for a sign-in link. You can close this tab.`;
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
  if (demo) { $('#demoNote').hidden = false; $('#signOut').hidden = true; }
  $('#meLabel').textContent = `${email} · ${me.role === 'admin' ? 'RTIH admin' : 'Coordinator'}`;
  buildTabs();
  await loadAll();
}
sb.auth.onAuthStateChange((_e, session) => { setTimeout(() => onSession(session), 0); });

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
    const [cohorts, cols, studs, teams, settings, sessions, attendance] = await Promise.all([
      sb.from('cohorts').select('*').order('sort').order('starts_on', { ascending: false }),
      sb.from('colleges').select('*').order('name'),
      fetchAll('students', STUDENT_COLS, 'created_at'),
      sb.from('teams').select(TEAM_COLS).order('number'),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('sessions').select('*').order('starts_at', { nullsFirst: true }),
      fetchAll('attendance', 'session_id, student_id, source, created_at', 'created_at'),
    ]);
    for (const r of [cohorts, cols, teams, sessions]) if (r.error) throw r.error;
    state.cohorts = cohorts.data ?? []; state.colleges = cols.data ?? []; state.students = studs; state.teams = teams.data ?? [];
    state.settings = settings.data; state.sessions = sessions.data ?? []; state.attendance = attendance;
  } catch (e) { toast(e.message); }
  if (!cohort()) state.cohort = (state.cohorts.find((c) => ['registering', 'starting', 'running'].includes(phase(c))) ?? state.cohorts[0])?.id ?? '';
  $('#cohortPick').innerHTML = state.cohorts.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.status === 'draft' ? ' (draft)' : ''}</option>`).join('') ||
    '<option value="">No cohorts yet</option>';
  $('#cohortPick').value = state.cohort;
  const pick = $('#collegePick');
  const opts = (isAdmin() ? [['', 'All colleges']] : []).concat(state.colleges.filter((c) => isAdmin() || c.id === state.me.college_id).map((c) => [c.id, c.name]));
  pick.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  pick.value = state.college; pick.disabled = !isAdmin();
  $('#staffCollege').innerHTML = state.colleges.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  render();
}
$('#collegePick').addEventListener('change', (e) => { state.college = e.target.value; state.draft = null; render(); });
$('#cohortPick').addEventListener('change', (e) => {
  state.cohort = e.target.value; state.draft = null;
  localStorage.setItem('admin.cohort', state.cohort);
  render();
});

// ------------------------------------------------------------ tabs
function buildTabs() {
  const tabs = [['overview', 'Overview'], ['students', 'Students']];
  if (isAdmin()) tabs.push(['teams', 'Teams and keys']);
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
  ({ overview: renderOverview, students: renderStudents, teams: renderTeams, sessions: renderSessions, news: renderNews, cohorts: renderCohorts,
    colleges: renderColleges, staff: renderStaff, emails: renderEmails, settings: renderSettings })[state.tab]();
}
const inCohort = (s) => s.cohort_id === state.cohort;
const inScope = (s) => inCohort(s) && (!state.college || s.college_id === state.college);

// ------------------------------------------------------------ overview
function renderOverview() {
  const cols = state.colleges.filter((c) => !state.college || c.id === state.college);
  const rows = cols.map((c) => {
    const ss = state.students.filter((s) => inCohort(s) && s.college_id === c.id);
    const active = ss.filter((s) => s.status !== 'withdrawn');
    return { c, registered: active.length, withdrawn: ss.length - active.length, noGithub: active.filter((s) => !s.github).length,
      inTeam: active.filter((s) => s.team_id).length, teams: Math.floor(active.length / (cohort()?.team_size ?? 4)) };
  });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const c = cohort();
  const held = state.sessions.filter((se) => se.cohort_id === state.cohort && se.kind === 'live' && se.starts_at && Date.parse(se.starts_at) < Date.now());
  const ids = new Set(state.students.filter((s) => inScope(s) && s.status !== 'withdrawn').map((s) => s.id));
  const avg = held.length && ids.size
    ? Math.round(100 * state.attendance.filter((a) => ids.has(a.student_id) && held.some((h) => h.id === a.session_id)).length / (held.length * ids.size)) : null;
  $('#stats').innerHTML = [['Registered', sum('registered')], ['In a team', sum('inTeam')], ['Teams possible', sum('teams')], ['Withdrawn', sum('withdrawn')],
    ['Live sessions held', held.length], ['Average attendance', avg === null ? '–' : `${avg}%`]]
    .map(([l, v]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('') +
    (c ? `<p class="hint full" style="grid-column:1/-1">${esc(c.name)} · ${esc(PHASE_LABEL[phase(c)] ?? c.status)} · ${esc(fmtRange(c.starts_on, c.ends_on))}</p>` : '<p class="hint">Add a cohort under Cohorts to start.</p>');
  $('#overviewTable').innerHTML = `<thead><tr><th>College</th><th class="num">Registered</th><th class="num">No GitHub</th><th class="num">In a team</th><th class="num">Teams of ${cohort()?.team_size ?? 4}</th><th class="num">Withdrawn</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${esc(r.c.name)}${r.c.active ? '' : ' <span class="badge">inactive</span>'}</td><td class="num">${r.registered}</td><td class="num">${r.noGithub}</td><td class="num">${r.inTeam}</td><td class="num">${r.teams}</td><td class="num">${r.withdrawn}</td></tr>`).join('') + '</tbody>';
}

// ------------------------------------------------------------ students
function filteredStudents() {
  const st = $('#fStatus').value, q = $('#fSearch').value.trim().toLowerCase();
  return state.students.filter((s) => inScope(s) && (!st || s.status === st) &&
    (!q || [s.name, s.email, s.student_id, s.reference, s.github, s.phone].some((v) => String(v ?? '').toLowerCase().includes(q))));
}
function renderStudents() {
  const list = filteredStudents();
  const shown = list.slice(0, 500);
  $('#studentTable').innerHTML = `<thead><tr><th>Ref</th><th>Name</th>${state.college ? '' : '<th>College</th>'}<th>Student ID</th><th>Year · branch</th><th>GitHub</th><th>Status</th><th>Team</th><th></th></tr></thead><tbody>` +
    shown.map((s) => `<tr><td>${esc(s.reference)}</td><td>${esc(s.name)}<br><span class="hint">${esc(s.email)}</span></td>${state.college ? '' : `<td>${esc(collegeName(s.college_id))}</td>`}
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
    <dt>College</dt><dd>${esc(col?.name)}</dd><dt>Student ID</dt><dd>${esc(s.student_id)}</dd>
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

$('#exportCsv').addEventListener('click', () => {
  const cols = ['registered_at', 'reference', 'college', 'name', 'student_id', 'email', 'phone', 'year', 'branch', 'github', 'coding', 'data', 'ui', 'writing', 'presenting', 'github_comfort', 'knows', 'consent_share_phone', 'consent_startups', 'status', 'team', 'team_role'];
  const rows = filteredStudents().map((s) => ({ ...s, registered_at: s.created_at, college: collegeName(s.college_id), status: statusLabel(s.status),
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
  $('#teamsNeedCollege').hidden = !need; $('#teamsPanel').hidden = need;
  if (need) return;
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
    t.members.map((m) => `<li><span><strong>${esc(m.name)}</strong> · ${esc(m.role)}</span>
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
function renderKeys() {
  const pub = collegeTeams().filter((t) => t.status === 'published');
  $('#keyTable').innerHTML = `<thead><tr><th>Team</th><th>Key holder</th><th>Key</th><th>Emailed</th><th>Set or replace key</th></tr></thead><tbody>` +
    (pub.length ? pub.map((t) => {
      const ms = state.students.filter((s) => s.team_id === t.id);
      const holder = ms.find((s) => s.team_role === KEY_ROLE) ?? ms[0];
      return `<tr><td>${esc(t.name)}<br><span class="hint">${ms.length} members</span></td><td>${esc(holder?.name ?? '')}<br><span class="hint">${esc(holder?.email ?? '')}</span></td>
        <td>${t.key_last4 ? `…${esc(t.key_last4)}` : '<span class="hint">none</span>'}</td><td>${t.key_sent_at ? fmtDate(t.key_sent_at) : '<span class="hint">no</span>'}</td>
        <td><div class="row"><label class="sr" for="k-${t.id}">Key for ${esc(t.name)}</label><input type="password" id="k-${t.id}" placeholder="sk-..." autocomplete="off" style="width:220px">
        <button class="small" data-key="${t.id}">Save</button></div></td></tr>`;
    }).join('') : '<tr><td colspan="5" class="hint">No published teams yet.</td></tr>') + '</tbody>';
  $$('[data-key]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
    const input = $(`#k-${b.dataset.key}`);
    const r = await staffCall({ action: 'set_key', team_id: b.dataset.key, key: input.value.trim() });
    input.value = ''; toast(`Key …${r.last4} saved`); await loadAll();
  })));
}
$('#resendTeams').addEventListener('click', (e) => run(e.target, async () => {
  const r = await staffCall({ action: 'resend_team_emails', cohort_id: state.cohort, college_id: state.college });
  toast(`${r.emails_sent} team emails sent${r.emails_failed ? `, ${r.emails_failed} failed` : ''}`);
}));
$('#sendKeys').addEventListener('click', async (e) => {
  if (!(await confirmAction('Email keys', 'Each published team whose key is saved and not yet emailed gets one email, to its key holder only.', 'Send'))) return;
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
  $('#collegeTable').innerHTML = `<thead><tr><th>College</th><th class="num">Registered (this cohort)</th><th class="num">Seats</th><th></th></tr></thead><tbody>` +
    state.colleges.map((c) => `<tr><td>${esc(c.name)}<br><span class="hint">${esc(c.id)}${c.active ? '' : ' · inactive'}</span></td><td class="num">${state.students.filter((s) => inCohort(s) && s.college_id === c.id && s.status !== 'withdrawn').length}</td>
      <td class="num">${c.seat_limit ?? ''}</td><td><button class="small ghost" data-edit="${esc(c.id)}">Edit</button></td></tr>`).join('') + '</tbody>';
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => editCollege(state.colleges.find((c) => c.id === b.dataset.edit))));
}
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

// ------------------------------------------------------------ settings
function renderSettings() {
  const f = $('#settingsForm'), s = state.settings ?? {};
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = Boolean(s[el.name]); else el.value = s[el.name] ?? '';
  }
}
$('#settingsForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const settings = Object.fromEntries(fd.entries());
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
    .map((s) => ({ ...s, college: collegeName(s.college_id), team: state.teams.find((t) => t.id === s.team_id)?.name ?? '' }));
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
    <textarea id="attPaste" rows="8" style="width:100%" placeholder="Kiran Kumar&#10;priya@example.com"></textarea>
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
