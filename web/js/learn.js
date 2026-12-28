// learn.html: a registered student's cohort page. They sign in on login.html with an email link (Supabase Auth); the
// database's access rules then let them read their own registration, their own team's name, and the
// published sessions, recordings and announcements of the cohorts they are registered for.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { callFn, configured, esc, fileToBase64, NOT_CONFIGURED, readPublic } from './api.js';
import { OTHER } from './colleges.js';
import { fmtRange, phase, PHASE_LABEL, currentWeek } from './cohorts.js';
import { attendanceSummary, canJoin, embedUrl, istLabel, split, until } from './schedule.js';
import { downloadIcs } from './ics.js';
import { drawAccount } from './account.js';
import { keyBadge, repoBadge, shrinkImage, teamReady } from './setup.js';
import { DELIVERY, distinction, memberScore, teamScore, weights } from './scoring.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const params = new URLSearchParams(location.search);
const state = { email: '', regs: [], cohorts: [], cohort: params.get('c') || '', sessions: [], news: [], attendance: [], team: null, setup: null, setupError: '', feedback: null, colleges: null };

let sb = null;
if (configured) {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

function fail(e) { $('#err').textContent = e.message ?? String(e); $('#err').hidden = false; }
const show = (id) => { for (const s of ['none', 'app']) $(`#${s}`).hidden = s !== id; };

// ------------------------------------------------------------ sign-in (on login.html)
/** Not signed in: go to the sign-in page, keeping the cohort, and say so if a sign-in link failed. */
function toLogin() {
  const q = new URLSearchParams();
  if (state.cohort) q.set('c', state.cohort);
  if (/(^|[#&])error/.test(location.hash)) q.set('link', 'expired');
  const qs = q.toString();
  location.replace(qs ? `login.html?${qs}` : 'login.html');
}
$('#signOut').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

// ------------------------------------------------------------ data
async function loadMine() {
  const { data: regs, error } = await sb.from('students')
    .select('id, reference, name, cohort_id, college_id, college_other, status, team_id, team_role, github').neq('status', 'withdrawn');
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
  await loadSetup();
}

/** The team's members, setup checks and weekly check-ins (from the server: they include signed image links). */
async function loadSetup() {
  state.setup = null; state.setupError = '';
  if (!state.team) return;
  const [setup, feedback] = await Promise.allSettled([participantCall({ action: 'team' }), participantCall({ action: 'feedback' })]);
  if (setup.status === 'fulfilled') state.setup = setup.value; else state.setupError = setup.reason.message;
  state.feedback = feedback.status === 'fulfilled' ? feedback.value : null;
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

  renderTeam();

  $('#githubInput').value = reg.github ?? '';
  $('#withdrawBox').hidden = Boolean(state.team) || p === 'completed' || p === 'archived';
  $('#mineMsg').textContent = '';
  drawCollege(reg);

  const news = [...state.news].sort((x, y) => Number(y.pinned) - Number(x.pinned));
  $('#news').innerHTML = news.length ? news.map((n) => `<article class="news${n.pinned ? ' pinned' : ''}">
    <div class="when mono">${new Date(n.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}${n.pinned ? ' · pinned' : ''}</div>
    <strong>${esc(n.title)}</strong><p>${esc(n.body).replace(/\n/g, '<br>')}</p></article>`).join('') : '<p class="hint">No announcements yet.</p>';
}

// ------------------------------------------------------------ your team: setup before week 1, weekly check-ins
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const badge = ([cls, label]) => `<span class="badge ${cls}">${esc(label)}</span>`;

function renderTeam() {
  const box = $('#teamBox');
  box.hidden = !state.team;
  if (!state.team) return;
  $('#teamTitle').textContent = `Your team: ${state.team.name}`;
  $('#teamErr').hidden = !state.setupError;
  $('#teamErr').textContent = state.setupError;
  const d = state.setup;
  if (!d) { for (const id of ['#teamMembers', '#stepRepo', '#stepKey', '#checkins']) $(id).innerHTML = ''; $('#readyBadge').innerHTML = ''; return; }
  const t = d.team, c = state.cohorts.find((x) => x.id === state.cohort);
  const leader = d.members.find((m) => m.id === t.leader_id);
  const others = d.members.filter((m) => m.id !== t.leader_id);

  $('#readyBadge').innerHTML = teamReady(t) ? badge(['confirmed', 'ready for week 1']) : badge(['registered', 'setup not finished']);
  $('#teamMembers').innerHTML = d.members.map((m) => `<li><strong>${esc(m.name)}</strong>${m.id === t.leader_id ? ' <span class="badge confirmed">leader</span>' : ''}${m.id === d.me ? ' <span class="hint">(you)</span>' : ''}
    <small>${esc(m.team_role ?? 'member')} · ${m.github ? `<a href="https://github.com/${encodeURIComponent(m.github)}" target="_blank" rel="noopener">github.com/${esc(m.github)}</a>` : 'no GitHub username'}</small></li>`).join('');
  $('#setupIntro').textContent = `${d.is_leader ? 'You are the team leader, so you do' : `${leader?.name ?? 'Your team leader'} is the team leader and does`} these two steps${c?.starts_on ? `, before week 1 starts on ${new Date(`${c.starts_on}T00:00:00`).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : ''}. We check each one and show the result here.`;

  // 1. the repository
  const invite = [...others.map((m) => m.github ? `<code>${esc(m.github)}</code>` : `${esc(m.name)} (no GitHub username yet)`),
    ...(d.checker ? [`<code>${esc(d.checker)}</code> (the RTIH checker account, so we can see the collaborators)`] : [])];
  $('#stepRepo').innerHTML = `<div class="row between"><strong>GitHub repository</strong>${badge(repoBadge(t.repo_status))}</div>
    <p class="hint">Create the team's repository on GitHub, then <em>Settings &gt; Collaborators &gt; Add people</em> and invite: ${invite.join(', ') || 'your teammates'}.
    ${d.is_leader ? '' : 'Accept the invitation when it arrives: <a href="https://github.com/notifications" target="_blank" rel="noopener">github.com/notifications</a>.'}</p>
    ${t.repo_url ? `<p><a href="${esc(t.repo_url)}" target="_blank" rel="noopener">${esc(t.repo_url.replace('https://', ''))}</a>
      ${t.repo_checked_at ? `<span class="hint">· checked ${esc(when(t.repo_checked_at))}</span>` : ''}</p>` : ''}
    ${t.repo_missing?.length ? `<p class="warn">Not on the repository yet: ${t.repo_missing.map(esc).join(', ')}</p>` : ''}
    ${d.is_leader ? `<form id="repoForm" class="row" style="align-items:flex-end">
      <label class="f" style="flex:1 1 280px">Repository link <input type="text" name="repo" value="${esc(t.repo_url ?? '')}" placeholder="https://github.com/your-name/your-repo" autocapitalize="none" spellcheck="false" required></label>
      <button type="submit">${t.repo_url ? 'Save and check' : 'Check'}</button></form>` : ''}
    ${t.repo_url ? '<button type="button" class="ghost small" id="repoCheck" style="margin-top:8px">Check again</button>' : d.is_leader ? '' : `<p class="hint">Waiting for ${esc(leader?.name ?? 'your leader')} to add the link.</p>`}
    <p class="hint" id="repoMsg" aria-live="polite"></p>`;

  // 2. the OpenAI key
  $('#stepKey').innerHTML = `<div class="row between"><strong>OpenAI API key</strong>${badge(keyBadge(t.key_status))}</div>
    <p class="hint">Your team buys its own API credit on <a href="https://platform.openai.com/settings/organization/billing" target="_blank" rel="noopener">platform.openai.com</a> and creates one key.
    We check it with one tiny call (a small fraction of a paisa) that shows it works and has credit, and keep it encrypted. Only its last 4 characters are ever shown again.</p>
    ${t.key_last4 ? `<p>Key <code>…${esc(t.key_last4)}</code>${t.key_checked_at ? ` <span class="hint">· checked ${esc(when(t.key_checked_at))}</span>` : ''}</p>` : ''}
    ${d.is_leader ? `<form id="keyForm" class="row" style="align-items:flex-end">
      <label class="f" style="flex:1 1 280px">${t.key_last4 ? 'Replace the key' : 'The key'} <input type="password" name="key" placeholder="sk-..." autocomplete="off" required></label>
      <button type="submit">Check and save</button></form>` : ''}
    ${t.key_last4 ? '<button type="button" class="ghost small" id="keyCheck" style="margin-top:8px">Check again</button>' : d.is_leader ? '' : `<p class="hint">Waiting for ${esc(leader?.name ?? 'your leader')} to add the key.</p>`}
    <p class="hint" id="keyMsg" aria-live="polite"></p>`;

  // 3. weekly check-ins
  const byWeek = new Map(d.checkins.map((x) => [x.week, x]));
  $('#checkins').innerHTML = d.weeks.total ? Array.from({ length: d.weeks.total }, (_, i) => i + 1).map((w) => {
    const x = byWeek.get(w), open = d.weeks.open.includes(w);
    const plan = (c?.outline ?? []).find((o) => o.week === w);
    return `<div class="checkin${open || x ? '' : ' closed'}">
      <div class="row between"><strong>Week ${w}${plan ? `: ${esc(plan.label)}` : ''}</strong>${x ? badge(['confirmed', 'uploaded']) : open ? badge(['registered', 'due']) : ''}</div>
      ${x?.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener"><img src="${esc(x.url)}" alt="Week ${w} team call" loading="lazy"></a>` : ''}
      ${x ? `<span class="hint">${esc(x.by ?? 'Uploaded')} · ${esc(when(x.updated_at))}${x.note ? `<br>${esc(x.note)}` : ''}</span>` : ''}
      ${open ? `<form data-week="${w}" class="checkinForm">
        <label class="f">Screenshot <input type="file" name="image" accept="image/png,image/jpeg,image/webp" required></label>
        <label class="f">Note <small>optional: what you decided</small><input type="text" name="note" maxlength="500"></label>
        <button type="submit" class="small${x ? ' ghost' : ''}">${x ? 'Replace' : 'Upload'}</button>
        <span class="hint" aria-live="polite"></span></form>`
        : x ? '' : `<span class="hint">Opens in week ${w}.</span>`}
    </div>`;
  }).join('') : '<p class="hint">Check-ins open when the cohort has dates.</p>';

  renderFeedback();
  wireTeam();
}

const DELIVERY_BADGE = { on_time: 'confirmed', late: 'registered', pending: 'registered', missing: 'rejected' };
const parts = (r) => `<ul class="parts">${r.parts.map((p) => `<li><span>${esc(p.label)}</span><b>${p.points} / ${p.max}</b></li>`).join('')}</ul>`;
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const lis = (xs) => (xs ?? []).map((x) => `<li>${esc(x)}</li>`).join('');

/** The released weekly feedback, the team's score and your own (never anyone else's, never a rank). */
function renderFeedback() {
  const f = state.feedback, c = state.cohorts.find((x) => x.id === state.cohort);
  if (!f || !f.weeks.length) {
    $('#scoreBox').innerHTML = '';
    const first = c?.starts_on ? new Date(Date.parse(`${c.starts_on}T00:00:00+05:30`) + 6 * 86400000).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : null;
    $('#feedback').innerHTML = `<p class="hint">Your first feedback comes after the week 1 deadline${first ? `, Saturday ${esc(first)}, 11:59 pm IST` : ''}.</p>`;
    return;
  }
  const mine = f.member_weeks.filter((m) => m.student_id === f.me);
  const team = teamScore({ weeks: f.weeks, memberWeeks: f.member_weeks, checkinWeeks: f.checkin_weeks, attendance: f.attendance.team, judging: f.judging, scoring: f.scoring });
  const me = memberScore({ weeks: mine, attendance: f.attendance.mine, judging: f.my_judging, scoring: f.scoring });
  const notes = [];
  const wt = weights(f.scoring), more = (n, what) => `${n === 1 ? 'one more' : `${n} more`} ${what}${n === 1 ? '' : 's'}`;
  if (f.results_out && f.judging?.selected) {
    notes.push(`<p class="okbox">${esc(state.team.name)} is selected to present at RTIH. ${distinction(true, me, f.my_judging)
      ? 'You get the Distinction certificate.' : 'You missed the weekly rule too often for the Distinction certificate.'}</p>`);
  }
  if (!team.eligible) notes.push(`<p class="warn">Your team missed ${team.missed} weeks, so it can't be selected for the top 25%. Keep going: completing still earns the certificate.</p>`);
  else if (team.missed) notes.push(`<p class="warn">Your team missed week ${f.weeks.filter((w) => w.delivery === 'missing').map((w) => w.week).join(', ')}. ${cap(more(wt.team_out_after - team.missed, 'missed week'))} would take it out of the top-25% selection.</p>`);
  if (me.ruledOut && !f.my_judging?.distinction) notes.push(`<p class="warn">You didn't merge a pull request and review one in ${me.misses} weeks, so you can't get the Distinction certificate even if your team is selected.</p>`);
  else if (me.misses) notes.push(`<p class="hint">You missed the weekly rule (1 merged pull request + 1 review) in ${me.misses} week${me.misses === 1 ? '' : 's'}. Missing it in ${more(wt.member_out_after - me.misses, 'week')} would rule you out of the Distinction certificate.</p>`);

  $('#scoreBox').innerHTML = `<div class="score"><div class="row between"><strong>${esc(state.team.name)}</strong><b class="big">${team.total ?? '–'}<small> / 100</small></b></div>
      ${parts(team)}<p class="hint">${team.judging.judged ? 'Project marks from the final judging.' : 'Project marks are the AI reviewer\'s running estimate; the final judging after week 3 decides.'}</p></div>
    <div class="score"><div class="row between"><strong>You</strong><b class="big">${me.total ?? '–'}<small> / 100</small></b></div>${parts(me)}</div>
    ${notes.join('')}`;

  const name = new Map(f.members.map((m) => [m.id, m.name]));
  $('#feedback').innerHTML = [...f.weeks].sort((a, b) => b.week - a.week).map((w) => {
    const plan = (c?.outline ?? []).find((o) => o.week === w.week);
    const rules = f.member_weeks.filter((m) => m.week === w.week);
    const my = mine.find((m) => m.week === w.week);
    const fb = w.feedback ?? {};
    return `<article class="feedback">
      <div class="row between"><strong>Week ${w.week}${plan ? `: ${esc(plan.label)}` : ''}</strong>${badge([DELIVERY_BADGE[w.delivery] ?? '', DELIVERY[w.delivery] ?? w.delivery])}</div>
      ${w.delivery_note ? `<p class="hint">Changed by RTIH: ${esc(w.delivery_note)}</p>` : ''}
      ${(w.deliverables ?? []).length ? `<div class="chips">${w.deliverables.map((d) => badge([DELIVERY_BADGE[d.status] ?? '', `${d.name}${d.status === 'on_time' ? '' : `: ${d.status.replace('_', ' ')}`}`])).join('')}</div>` : ''}
      <p class="hint" style="margin-top:8px">1 merged PR + 1 review:</p>
      <div class="chips">${rules.map((m) => badge([m.rule_met ? 'confirmed' : 'rejected', `${name.get(m.student_id) ?? 'member'} · ${m.merged_prs} PR · ${m.reviews} review${m.reviews === 1 ? '' : 's'}`])).join('')}</div>
      ${fb.summary ? `<p>${esc(fb.summary)}</p>` : ''}
      ${fb.good?.length ? `<p class="hint">What went well</p><ul>${lis(fb.good)}</ul>` : ''}
      ${fb.missing?.length ? `<p class="hint">What is missing</p><ul>${lis(fb.missing)}</ul>` : ''}
      ${fb.next?.length ? `<p class="hint">Next steps</p><ul>${lis(fb.next)}</ul>` : ''}
      ${my && (my.summary || typeof my.substance === 'number') ? `<p class="hint">Your week (only you see this)${typeof my.substance === 'number' ? ` · work ${my.substance}/4 · role ${my.role_fit ?? '–'}/4 · reviews ${my.review_quality ?? '–'}/4` : ''}</p>${my.summary ? `<p>${esc(my.summary)}</p>` : ''}` : ''}
    </article>`;
  }).join('');
}

/** Run a team action from a button or form, show its message, then reload the team box. */
async function teamAction(btn, msgEl, body, okText) {
  btn.disabled = true; msgEl.textContent = 'Checking…';
  try {
    const r = await participantCall(body);
    await loadSetup(); renderTeam();
    const el = $(`#${msgEl.id}`) ?? msgEl;
    el.textContent = r.message ?? okText ?? 'Saved.';
  } catch (e) { msgEl.textContent = e.message; btn.disabled = false; }
}

function wireTeam() {
  $('#repoForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    teamAction(e.submitter, $('#repoMsg'), { action: 'submit_repo', repo: e.target.repo.value });
  });
  $('#repoCheck')?.addEventListener('click', (e) => teamAction(e.target, $('#repoMsg'), { action: 'check_repo' }));
  $('#keyForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const key = e.target.key.value.trim();
    e.target.key.value = ''; // never leave the key in the page
    teamAction(e.submitter, $('#keyMsg'), { action: 'submit_key', key });
  });
  $('#keyCheck')?.addEventListener('click', (e) => teamAction(e.target, $('#keyMsg'), { action: 'check_key' }));
  $$('.checkinForm').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = f.querySelector('span.hint'), btn = e.submitter;
    btn.disabled = true; msg.textContent = 'Uploading…';
    try {
      const image = await fileToBase64(await shrinkImage(f.image.files[0]));
      await participantCall({ action: 'upload_checkin', week: Number(f.dataset.week), image, note: f.note.value });
      await loadSetup(); renderTeam();
    } catch (err) { msg.textContent = err.message; btn.disabled = false; }
  }));
}

// ------------------------------------------------------------ start
async function start(session) {
  if (!session) { toLogin(); return; }
  state.email = session.user.email.toLowerCase();
  drawAccount(state.email);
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
  if (!configured) fail(new Error(NOT_CONFIGURED));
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
  if (!sb) throw new Error(NOT_CONFIGURED);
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

// A student who typed their college under "Other" can correct it until their team is announced: choose it from
// the list, or type its name again.
async function drawCollege(reg) {
  const form = $('#collegeForm');
  form.hidden = true;
  if (reg.college_id !== OTHER || state.team) return;
  try { state.colleges ??= await readPublic('colleges?select=id,name&active=eq.true&order=name'); } catch { return; } // no list: nothing to correct with
  if (state.regs.find((x) => x.cohort_id === state.cohort) !== reg || reg.college_id !== OTHER) return; // another cohort was chosen meanwhile
  const sel = $('#collegeSelect');
  sel.innerHTML = '';
  state.colleges.filter((c) => c.id !== OTHER).forEach((c) => sel.add(new Option(c.name, c.id)));
  sel.add(new Option('Other (not listed)', OTHER));
  sel.value = OTHER;
  $('#collegeTyped').value = reg.college_other ?? '';
  $('#collegeTypedWrap').hidden = false;
  form.hidden = false;
}
$('#collegeSelect').addEventListener('change', (e) => { $('#collegeTypedWrap').hidden = e.target.value !== OTHER; });
$('#collegeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter; btn.disabled = true;
  try {
    const r = await participantCall({ action: 'update_college', college_id: $('#collegeSelect').value, college_other: $('#collegeTyped').value });
    const reg = state.regs.find((x) => x.cohort_id === state.cohort);
    reg.college_id = r.college_id; reg.college_other = r.college_other;
    await drawCollege(reg); // a college on the list is final here; a typed one can still be corrected
    $('#mineMsg').textContent = `Saved: your college is ${r.college}.`;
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
