// index.html: every cohort that is open, starting, running or completed.
import { configured, esc, readPublic } from './api.js';
import { fmtDay, fmtRange, forLanding, PHASE_LABEL, weeks } from './cohorts.js';
import { DEMO_COHORTS } from './demo.js';

const $ = (s, r = document) => r.querySelector(s);

function card(c) {
  const w = weeks(c);
  const action = c.phase === 'registering' ? 'Register' : c.phase === 'completed' ? 'See the cohort' : 'Sessions and recordings';
  const href = c.phase === 'running' ? `learn.html?c=${encodeURIComponent(c.id)}` : `cohort.html?c=${encodeURIComponent(c.id)}`;
  return `<a class="cohort" href="${href}">
    <span class="phase ${c.phase}">${PHASE_LABEL[c.phase]}</span>
    <h2>${esc(c.name)}</h2>
    ${c.summary ? `<p>${esc(c.summary)}</p>` : ''}
    <div class="meta">
      <div><small>${c.phase === 'registering' ? 'Register by' : 'Dates'}</small><b>${esc(c.phase === 'registering' && c.registration_deadline ? fmtDay(c.registration_deadline) : fmtRange(c.starts_on, c.ends_on))}</b></div>
      <div><small>Format</small><b>${w ? `${w} weeks · ` : ''}teams of ${c.team_size ?? 4}</b></div>
    </div>
    <span class="go">${action} &rarr;</span>
  </a>`;
}

async function load() {
  if (!configured) { $('#demoNote').hidden = false; return DEMO_COHORTS; }
  const [cohorts, settings] = await Promise.all([
    readPublic('cohorts?select=id,name,summary,status,registration_deadline,starts_on,ends_on,team_size,sort&status=neq.draft&status=neq.archived&order=sort'),
    readPublic('settings?select=contact&id=eq.1').catch(() => []),
  ]);
  if (settings[0]) $('#contact').textContent = settings[0].contact;
  return cohorts;
}

try {
  const list = forLanding(await load());
  const groups = { registering: [], running: [], completed: [] };
  for (const c of list) groups[c.phase === 'starting' ? 'running' : c.phase]?.push(c);
  for (const [k, cs] of Object.entries(groups)) {
    const sec = $(`#${k}`);
    sec.hidden = !cs.length;
    $('.cohorts', sec).innerHTML = cs.map(card).join('');
  }
  $('#none').hidden = Boolean(groups.registering.length || groups.running.length);
} catch (e) {
  $('#loadErr').textContent = e.message;
  $('#loadErr').hidden = false;
}
