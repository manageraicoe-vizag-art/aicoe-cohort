// cohort.html?c=<cohort id>: one cohort's page, filled from the database (or the demo data).
import { readPublic, configured, esc } from './api.js';
import { countdownTarget, fmtDay, phase, remaining, weeks } from './cohorts.js';
import { DEMO_COHORTS, DEMO_SESSIONS } from './demo.js';
import { istLabel } from './schedule.js';

const $ = (s) => document.querySelector(s);
const id = new URLSearchParams(location.search).get('c') || '';

// keep the sample certificate on the page: no right-click save, drag-out or long-press save
const cert = $('#cert');
for (const ev of ['contextmenu', 'dragstart', 'selectstart']) cert.addEventListener(ev, (e) => e.preventDefault());

async function load() {
  if (!configured) return DEMO_COHORTS.find((c) => c.id === id) ?? (id ? null : DEMO_COHORTS[0]);
  if (!/^[a-z0-9-]{3,40}$/.test(id)) return null;
  const [c] = await readPublic(`cohorts?select=*&id=eq.${encodeURIComponent(id)}`);
  try {
    const [s] = await readPublic('settings?select=contact&id=eq.1');
    if (s) $('#contact').textContent = s.contact;
  } catch { /* the default contact stays */ }
  return c ?? null;
}

function closeRegistration(text = 'Registration is closed') {
  const btn = $('#regBtn');
  btn.textContent = text; btn.removeAttribute('href'); btn.setAttribute('aria-disabled', 'true'); btn.style.opacity = '.55';
}

function render(c) {
  document.title = `${c.name} · RTIH AI CoE`;
  const w = weeks(c);
  $('#weeksLabel').textContent = w ? ` · ${w} weeks` : '';
  $('#weeksShip').textContent = w ? ` in ${w} weeks` : '';
  $('#cohortName').textContent = c.name;
  const headline = c.headline || c.name;
  // the headline ends with the accent dot, as on the poster
  $('#headline').innerHTML = esc(headline.replace(/[.!]$/, '')) + '<span class="dot">.</span>';
  $('#summary').textContent = c.summary ?? '';
  $('#regBy').textContent = c.registration_deadline ? fmtDay(c.registration_deadline) : 'Open now';
  $('#startsOn').textContent = fmtDay(c.starts_on);
  $('#sessionInfo').textContent = `${c.session_info}.`;
  $('#teamSize').textContent = String(c.team_size ?? 4);
  $('#learnLink').href = `learn.html?c=${encodeURIComponent(c.id)}`;
  $('#regBtn').href = `register.html?c=${encodeURIComponent(c.id)}`;
  $('#weeks').innerHTML = (c.outline ?? []).map((o) =>
    `<div class="week"><b>Week ${o.week}</b><span class="mono">${esc(o.label)}</span><span>${esc(o.title)}</span></div>`).join('');
  $('#weeks').hidden = !(c.outline ?? []).length;

  const p = phase(c);
  if (p === 'completed' || p === 'archived') closeRegistration('This cohort has finished');
  else if (p !== 'registering') closeRegistration();
  if (p === 'running' || p === 'completed') {
    const learn = document.createElement('a');
    learn.className = 'btn'; learn.href = `learn.html?c=${encodeURIComponent(c.id)}`; learn.textContent = 'Participants: sessions and recordings';
    learn.style.marginTop = '10px';
    $('#regBtn').after(learn);
  }
  startTimer(c);
  loadSchedule(c).catch(() => { /* the page works without the schedule */ });
}

// The public schedule: titles and times only. Joining links and recordings are on learn.html.
async function loadSchedule(c) {
  const rows = configured
    ? await readPublic(`session_schedule?select=id,week,title,kind,starts_at,duration_min,summary,has_recording&cohort_id=eq.${encodeURIComponent(c.id)}&kind=eq.live&order=starts_at`)
    : (DEMO_SESSIONS[c.id] ?? []).filter((s) => s.kind === 'live').map((s) => ({ ...s, has_recording: Boolean(s.recording_url) }));
  if (!rows.length) return;
  const now = Date.now();
  $('#schedule').innerHTML = rows.map((s) => {
    const done = Date.parse(s.starts_at) + (s.duration_min ?? 60) * 60e3 < now;
    const note = done ? (s.has_recording ? 'Recorded: participants can watch it' : 'Recording coming soon') : `${s.duration_min ?? 60} minutes, online`;
    return `<li><div><strong>${esc(istLabel(s.starts_at))} · ${esc(s.title)}</strong><small>${esc(s.summary ?? note)}${s.summary ? ` · ${esc(note)}` : ''}</small></div></li>`;
  }).join('');
  $('#scheduleBox').hidden = false;
}

const pad = (n) => String(n).padStart(2, '0');
function startTimer(c) {
  const tick = () => {
    const t = countdownTarget(c);
    if (!t) {
      const p = phase(c);
      $('#timerLabel').textContent = p === 'running' ? 'The cohort is live' : p === 'completed' ? 'The cohort has finished' : '';
      $('#timer').hidden = true;
      return false;
    }
    $('#timerLabel').textContent = t.label;
    const r = remaining(t.at);
    $('#tD').textContent = pad(r.d); $('#tH').textContent = pad(r.h); $('#tM').textContent = pad(r.m); $('#tS').textContent = pad(r.s);
    return true;
  };
  if (tick()) { const timer = setInterval(() => { if (!tick()) clearInterval(timer); }, 1000); }
}

try {
  const c = await load();
  if (!c || c.status === 'draft') { $('#page').hidden = true; $('#notFound').hidden = false; }
  else render(c);
} catch (e) {
  $('#page').hidden = true;
  $('#notFound').textContent = e.message;
  $('#notFound').hidden = false;
}
