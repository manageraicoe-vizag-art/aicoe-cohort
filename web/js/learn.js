// learn.html: a registered student's cohort page. They sign in with an email link (Supabase Auth); the
// database's access rules then let them read their own registration, their own team's name, and the
// published sessions, recordings and announcements of the cohorts they are registered for.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { callFn, configured, esc } from './api.js';
import { fmtRange, phase, PHASE_LABEL, currentWeek } from './cohorts.js';
import { attendanceSummary, canJoin, embedUrl, istLabel, split, until } from './schedule.js';
import { downloadIcs } from './ics.js';
import { DEMO_ANNOUNCEMENTS, DEMO_COHORTS, DEMO_SESSIONS } from './demo.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const params = new URLSearchParams(location.search);
const state = { email: '', regs: [], cohorts: [], cohort: params.get('c') || '', sessions: [], news: [], attendance: [], team: null };

let sb = null;
if (configured) {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

function fail(e) { $('#err').textContent = e.message ?? String(e); $('#err').hidden = false; }
const show = (id) => { for (const s of ['login', 'none', 'app']) $(`#${s}`).hidden = s !== id; };

// ------------------------------------------------------------ sign-in
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#loginEmail').value.trim().toLowerCase();
  const back = location.origin + location.pathname + (state.cohort ? `?c=${encodeURIComponent(state.cohort)}` : '');
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: back } });
  $('#loginMsg').textContent = error ? error.message : `Check ${email} for a sign-in link. You can close this tab.`;
});
$('#signOut').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

// ------------------------------------------------------------ data
async function loadMine() {
  const { data: regs, error } = await sb.from('students')
    .select('id, reference, name, cohort_id, college_id, status, team_id, team_role, github').neq('status', 'withdrawn');
  if (error) throw error;
  state.regs = regs ?? [];
  if (!state.regs.length) return;
  const { data: cohorts, error: e2 } = await sb.from('cohorts').select('*').in('id', state.regs.map((r) => r.cohort_id));
  if (e2) throw e2;
  state.cohorts = (cohorts ?? []).sort((a, b) => String(b.starts_on).localeCompare(String(a.starts_on)));
}

async function loadCohort() {
  const reg = state.regs.find((r) => r.cohort_id === state.cohort);
  const [sessions, news, att, team] = await Promise.all([
    sb.from('sessions').select('*').eq('cohort_id', state.cohort).eq('published', true),
    sb.from('announcements').select('*').eq('cohort_id', state.cohort).order('created_at', { ascending: false }).limit(50),
    sb.from('attendance').select('session_id, student_id').eq('student_id', reg.id),
    reg.team_id ? sb.from('teams').select('id, name, status').eq('id', reg.team_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  for (const r of [sessions, news, att]) if (r.error) throw r.error;
  state.sessions = sessions.data ?? [];
  state.news = news.data ?? [];
  state.attendance = att.data ?? [];
  state.team = team.data?.status === 'published' ? team.data : null;
}

function useDemo() {
  $('#demoNote').hidden = false;
  const c = DEMO_COHORTS[0];
  state.email = 'student@example.com';
  state.cohorts = [c];
  state.cohort = c.id;
  state.regs = [{ id: 'demo-student', reference: 'AB-00042', name: 'Demo Student', cohort_id: c.id, status: 'confirmed', team_role: 'Retrieval', github: 'demo-student' }];
  state.sessions = DEMO_SESSIONS[c.id] ?? [];
  state.news = DEMO_ANNOUNCEMENTS[c.id] ?? [];
  state.attendance = [];
  state.team = { name: 'Team Godavari' };
}

// ------------------------------------------------------------ render
function renderTabs() {
  const tabs = $('#cohortTabs');
  tabs.hidden = state.cohorts.length < 2;
  tabs.innerHTML = state.cohorts.map((c) => `<button type="button" role="tab" data-c="${esc(c.id)}" aria-selected="${c.id === state.cohort}">${esc(c.name)}</button>`).join('');
  $$('[data-c]', tabs).forEach((b) => b.addEventListener('click', async () => {
    state.cohort = b.dataset.c;
    history.replaceState(null, '', `?c=${encodeURIComponent(state.cohort)}`);
    try { await loadCohort(); render(); } catch (e) { fail(e); }
  }));
}

function sessionItem(s, { past = false } = {}) {
  const now = Date.now();
  const when = s.starts_at ? `${istLabel(s.starts_at)} · ${s.duration_min ?? 60} min` : `Recording · ${s.duration_min ?? 60} min`;
  const c = state.cohorts.find((x) => x.id === state.cohort);
  const join = s.join_url || c?.session_link;
  const embed = s.recording_url ? embedUrl(s.recording_url) : null;
  const attended = state.attendance.some((a) => a.session_id === s.id);
  let action = '';
  if (!past && join && canJoin(s, now)) action = `<a class="btn" href="${esc(join)}" target="_blank" rel="noopener">Join now</a>`;
  else if (!past && s.starts_at) action = `<span class="hint">${until(s.starts_at, now)}</span>`;
  else if (s.recording_url) action = embed
    ? `<button type="button" class="small" data-play="${esc(s.id)}">Watch</button>`
    : `<a class="btn small" href="${esc(s.recording_url)}" target="_blank" rel="noopener">Watch</a>`;
  else if (past) action = '<span class="hint">Recording coming soon</span>';
  return `<li class="session" id="s-${esc(s.id)}">
    <div class="when mono">${s.week ? `Week ${s.week} · ` : ''}${esc(when)}${past && attended ? ' · <span class="badge confirmed">attended</span>' : ''}</div>
    <div class="row between"><strong>${esc(s.title)}</strong>${action}</div>
    ${s.summary ? `<p class="hint">${esc(s.summary)}</p>` : ''}
    ${s.resources_url ? `<a href="${esc(s.resources_url)}" target="_blank" rel="noopener">Slides and code</a>` : ''}
    ${embed ? `<div class="player" hidden data-src="${esc(embed)}"></div>` : ''}
  </li>`;
}

function render() {
  renderTabs();
  const c = state.cohorts.find((x) => x.id === state.cohort);
  const reg = state.regs.find((r) => r.cohort_id === state.cohort);
  const p = phase(c);
  $('#phaseTag').textContent = PHASE_LABEL[p] ?? p;
  $('#cohortName').textContent = c.name;
  $('#meDetails').innerHTML = [
    ['Dates', fmtRange(c.starts_on, c.ends_on)],
    ['Live sessions', c.session_info],
    ['Your reference', reg.reference],
    ['Your team', state.team ? `${state.team.name}${reg.team_role ? ` · ${reg.team_role}` : ''}` : 'Teams are emailed after registration closes'],
    ...(c.guide_link ? [['Guide', `<a href="${esc(c.guide_link)}" target="_blank" rel="noopener">This week's guide</a>`]] : []),
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === 'Guide' ? v : esc(v)}</dd>`).join('');

  const wk = currentWeek(c);
  const plan = wk ? (c.outline ?? []).find((o) => o.week === wk) : null;
  $('#thisWeek').hidden = !plan;
  if (plan) $('#thisWeek').innerHTML = `<span class="tag">This week · week ${wk}</span><br><strong>${esc(plan.label)}: ${esc(plan.title)}</strong>` +
    (c.guide_link ? ` · <a href="${esc(c.guide_link)}" target="_blank" rel="noopener">Open the guide</a>` : '');

  const { live, upcoming, past, recorded } = split(state.sessions);
  const join = (s) => s.join_url || c.session_link;
  $('#liveNow').hidden = !live.length;
  $('#liveNow').innerHTML = live.map((s) => `<span class="tag mono">Live now</span> <strong>${esc(s.title)}</strong>
    ${join(s) ? `<a class="btn" href="${esc(join(s))}" target="_blank" rel="noopener">Join</a>` : ''}`).join('<br>');

  $('#upcoming').innerHTML = upcoming.length ? upcoming.map((s) => sessionItem(s)).join('') : '<li class="hint">No upcoming sessions yet.</li>';
  $('#icsBtn').hidden = !upcoming.length;
  $('#icsBtn').onclick = () => downloadIcs(upcoming, c, { url: location.origin + location.pathname + `?c=${encodeURIComponent(c.id)}` });

  const watch = [...recorded, ...past];
  $('#past').innerHTML = watch.length ? watch.map((s) => sessionItem(s, { past: true })).join('') : '<li class="hint">Recordings appear here after each session.</li>';
  const a = attendanceSummary(state.sessions, state.attendance, reg.id);
  $('#attendance').textContent = a.held ? `You attended ${a.attended} of ${a.held} live sessions. Attending is optional: the recordings cover everything.` : '';
  $$('[data-play]').forEach((b) => b.addEventListener('click', () => {
    const box = $(`#s-${CSS.escape(b.dataset.play)} .player`);
    if (!box.firstChild) box.innerHTML = `<iframe src="${esc(box.dataset.src)}" title="Recording" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>`;
    box.hidden = !box.hidden;
    b.textContent = box.hidden ? 'Watch' : 'Hide';
  }));

  $('#githubInput').value = reg.github ?? '';
  $('#withdrawBox').hidden = Boolean(state.team) || p === 'completed' || p === 'archived';
  $('#mineMsg').textContent = '';

  const news = [...state.news].sort((x, y) => Number(y.pinned) - Number(x.pinned));
  $('#news').innerHTML = news.length ? news.map((n) => `<article class="news${n.pinned ? ' pinned' : ''}">
    <div class="when mono">${new Date(n.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}${n.pinned ? ' · pinned' : ''}</div>
    <strong>${esc(n.title)}</strong><p>${esc(n.body).replace(/\n/g, '<br>')}</p></article>`).join('') : '<p class="hint">No announcements yet.</p>';
}

// ------------------------------------------------------------ start
async function start(session) {
  if (!session) { show('login'); return; }
  state.email = session.user.email.toLowerCase();
  $('#meLabel').textContent = state.email;
  $('#signOut').hidden = false;
  await loadMine();
  if (!state.cohorts.length) {
    $('#noneText').textContent = `${state.email} is not registered for any cohort. If you registered with another email, sign out and use that one.`;
    show('none');
    return;
  }
  if (!state.cohorts.some((c) => c.id === state.cohort)) state.cohort = state.cohorts[0].id;
  await loadCohort();
  show('app');
  render();
}

try {
  if (!configured) { useDemo(); show('app'); render(); }
  else {
    let started = false;
    sb.auth.onAuthStateChange((_e, session) => {
      if (started && session) return;
      started = Boolean(session);
      setTimeout(() => start(session).catch(fail), 0);
    });
  }
} catch (e) { fail(e); }

// ------------------------------------------------------------ your details
async function participantCall(body) {
  if (!sb) throw new Error('Demo: nothing is saved until the site is connected to Supabase.');
  const token = (await sb.auth.getSession()).data.session?.access_token;
  return callFn('participant', { cohort_id: state.cohort, ...body }, token);
}

$('#githubForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter; btn.disabled = true;
  try {
    const r = await participantCall({ action: 'update_github', github: $('#githubInput').value });
    const reg = state.regs.find((x) => x.cohort_id === state.cohort);
    reg.github = r.github; $('#githubInput').value = r.github;
    $('#mineMsg').textContent = `Saved: github.com/${r.github}`;
  } catch (err) { $('#mineMsg').textContent = err.message; }
  finally { btn.disabled = false; }
});

$('#withdrawLink').addEventListener('click', async (e) => {
  e.preventDefault();
  const c = state.cohorts.find((x) => x.id === state.cohort);
  if (!confirm(`Withdraw from ${c.name}? You won't be put in a team, and you'd need to register again to come back.`)) return;
  try {
    await participantCall({ action: 'withdraw', confirm: true });
    location.reload();
  } catch (err) { $('#mineMsg').textContent = err.message; }
});
