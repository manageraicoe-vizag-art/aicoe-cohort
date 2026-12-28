import { callFn, configured, esc, NOT_CONFIGURED, readPublic } from './api.js';
import { TURNSTILE_SITE_KEY } from './config.js';
import { fmtRange, phase } from './cohorts.js';
import { collegeKey } from './colleges.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const form = $('#form');
const YEARS = ['1st year', '2nd year', '3rd year', '4th year', '5th year', 'PG'];
const BRANCHES = ['CSE', 'CSE (AI and ML)', 'AI and DS', 'IT', 'ECE', 'EEE', 'Mechanical', 'Civil', 'Chemical', 'MBA', 'MCA', 'Other'];
const RATINGS = [['coding', 'Coding (Python or any language)'], ['data', 'Working with data (Excel, CSV, cleaning)'], ['ui', 'Design and user interfaces'],
  ['writing', 'Writing and documentation'], ['presenting', 'Presenting and explaining'], ['github_comfort', 'Git and GitHub']];
let step = 1, colleges = [], cohorts = [], widget = null;
const wanted = new URLSearchParams(location.search).get('c') || '';

// ---- page data
YEARS.forEach((y) => $('#year').add(new Option(y, y)));
BRANCHES.forEach((b) => $('#branch').add(new Option(b, b)));
$('#ratings').innerHTML = RATINGS.map(([k, l]) => `<fieldset class="rate"><legend>${l}</legend><div class="seg" role="radiogroup" aria-label="${l}">` +
  [1, 2, 3].map((v) => `<input type="radio" id="${k}${v}" name="${k}" value="${v}"><label for="${k}${v}">${v}</label>`).join('') + '</div></fieldset>').join('');
$('#branch').addEventListener('change', (e) => { $('#branchOtherWrap').hidden = e.target.value !== 'Other'; });
const OTHER = 'other'; // the college id for "my college isn't listed"; the student types its name
$('#college').addEventListener('change', (e) => {
  const other = e.target.value === OTHER;
  $('#collegeOtherWrap').hidden = !other;
  if (other) form.college_other.focus(); else setErr('college_other', '');
});

// ---- which cohort: the one in the link (?c=), the only open one, or the student picks
function closeForm(msg) { $('#closed').textContent = msg; $('#closed').hidden = false; form.hidden = true; $('.steps').hidden = true; }
function showCohort(c) {
  $('#cohortBox').hidden = false;
  $('#cohortTitle').textContent = c.name;
  $('#cohortDates').textContent = `· ${fmtRange(c.starts_on, c.ends_on)}`;
  $('#cohortWrap').hidden = true;
  form.cohort_id.value = c.id;
  $('#changeCohort').hidden = cohorts.length < 2;
  $('#doneLearn').href = `login.html?c=${encodeURIComponent(c.id)}`;
}
function pickCohort() {
  $('#cohortBox').hidden = true;
  $('#cohortWrap').hidden = false;
  form.cohort_id.value = '';
}
$('#changeCohort').addEventListener('click', (e) => { e.preventDefault(); pickCohort(); });
$('#cohort').addEventListener('change', (e) => { const c = cohorts.find((x) => x.id === e.target.value); if (c) showCohort(c); });

async function loadCohorts() {
  const all = await readPublic('cohorts?select=id,name,status,registration_deadline,starts_on,ends_on&status=eq.open&order=sort');
  return all.filter((c) => phase(c) === 'registering');
}

try {
  if (!configured) throw new Error(NOT_CONFIGURED);
  cohorts = await loadCohorts();
  cohorts.forEach((c) => $('#cohort').add(new Option(c.name, c.id)));
  const [s] = await readPublic('settings?select=contact&id=eq.1');
  colleges = await readPublic('colleges?select=id,name&active=eq.true&order=name');
  colleges.filter((c) => c.id !== OTHER).forEach((c) => $('#college').add(new Option(c.name, c.id)));
  if (colleges.some((c) => c.id === OTHER)) $('#college').add(new Option('Other (not listed)', OTHER));
  if (s) $('#contact').textContent = s.contact;
  const chosen = cohorts.find((c) => c.id === wanted) ?? (cohorts.length === 1 ? cohorts[0] : null);
  if (!cohorts.length) closeForm('No cohort is open for registration right now. See all cohorts on the home page.');
  else if (wanted && !cohorts.some((c) => c.id === wanted)) closeForm('Registration for this cohort is closed. Other cohorts may be open: see the home page.');
  else if (chosen) showCohort(chosen);
  else pickCohort();
} catch (e) { $('#closed').textContent = e.message; $('#closed').hidden = false; }

// ---- validation
const v = (n) => { const el = form.elements[n]; return el && typeof el.value === 'string' ? el.value.trim() : ''; };
function setErr(name, msg) {
  const el = $(`.err[data-for="${name}"]`); if (el) el.textContent = msg || '';
  const input = form.elements[name]; if (input && input.classList) input.classList.toggle('invalid', Boolean(msg));
  return !msg;
}
function validate(s) {
  let ok = true;
  const need = (n, m) => { ok = setErr(n, v(n) ? '' : m) && ok; };
  if (s === 1) {
    need('cohort_id', 'Choose the cohort you are registering for.');
    need('college_id', 'Choose your college.');
    need('name', 'Enter your full name.'); need('student_id', 'Enter your college student ID.');
    if (v('college_id') === OTHER) {
      need('college_other', 'Enter the name of your college.');
      if (v('college_other') && collegeKey(v('college_other')) === collegeKey(v('name'))) ok = setErr('college_other', 'That is your own name. Enter the name of your college.') && ok;
    }
    need('year', 'Choose your year.'); need('branch', 'Choose your branch.');
    if (v('branch') === 'Other') need('branch_other', 'Enter your branch.');
    form.phone.value = v('phone').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    ok = setErr('phone', /^[6-9]\d{9}$/.test(v('phone')) ? '' : 'Enter a 10-digit Indian mobile number.') && ok;
    ok = setErr('email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('email')) ? '' : 'Enter a valid email address.') && ok;
    form.github.value = v('github').replace(/^@/, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/.*$/, '');
    const gh = v('github');
    ok = setErr('github', !gh ? 'Enter your GitHub username.' : /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(gh) ? '' : 'That is not a valid GitHub username.') && ok;
  }
  if (s === 2) ok = setErr('ratings', RATINGS.every(([k]) => form.querySelector(`input[name="${k}"]:checked`)) ? '' : 'Rate yourself on every line.') && ok;
  if (s === 3) ok = setErr('consent_data', form.consent_data.checked ? '' : 'Please agree so we can process your registration.') && ok;
  if (!ok) $(`[data-step="${s}"] .invalid, [data-step="${s}"] .err:not(:empty)`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return ok;
}
const rating = (k) => form.querySelector(`input[name="${k}"]:checked`)?.value ?? '';
const branch = () => (v('branch') === 'Other' ? v('branch_other') : v('branch'));

// ---- steps
function go(s) {
  step = s;
  $$('[data-step]').forEach((sec) => { sec.hidden = Number(sec.dataset.step) !== s; });
  $$('.steps div').forEach((d) => { const n = Number(d.dataset.s); d.className = n === s ? 'on' : n < s ? 'done' : ''; });
  $('#stepLive').textContent = `Step ${s} of 3`;
  if (s === 3) { review(); captcha(); }
  const h = $(`[data-step="${s}"] h2`); h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$$('[data-next]').forEach((b) => b.addEventListener('click', () => { if (validate(step)) go(step + 1); }));
$$('[data-back]').forEach((b) => b.addEventListener('click', () => go(step - 1)));
form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && step < 3) { e.preventDefault(); $(`[data-step="${step}"] [data-next]`).click(); } });

function review() {
  const c = v('college_id') === OTHER ? { name: v('college_other') } : colleges.find((x) => x.id === v('college_id'));
  const co = cohorts.find((x) => x.id === v('cohort_id'));
  const rows = [['Cohort', co?.name], ['College', c?.name], ['Name', v('name')], ['Student ID', v('student_id').toUpperCase()], ['Mobile', '+91 ' + v('phone')], ['Email', v('email').toLowerCase()],
    ['Year · branch', `${v('year')} · ${branch()}`], ['GitHub', v('github')], ['Skills', RATINGS.map(([k, l]) => `${l.split(' (')[0]} ${rating(k)}`).join(', ')]];
  $('#review').innerHTML = rows.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('');
}

function captcha() {
  if (!TURNSTILE_SITE_KEY || widget !== null) return;
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.onload = () => { widget = window.turnstile.render('#captcha', { sitekey: TURNSTILE_SITE_KEY }); };
  document.head.appendChild(s);
  widget = 'loading';
}

// ---- submit
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  for (const s of [1, 2, 3]) if (!validate(s)) { if (s !== step) go(s); validate(s); return; }
  const btn = $('#submitBtn'), errBox = $('#submitErr');
  const data = {
    cohort_id: v('cohort_id'), college_id: v('college_id'), college_other: v('college_id') === OTHER ? v('college_other') : '', name: v('name'), student_id: v('student_id'), email: v('email'), phone: v('phone'), year: v('year'), branch: branch(),
    github: v('github'), knows: v('knows'), consent_share_phone: form.consent_share_phone.checked, consent_startups: form.consent_startups.checked,
    consent_data: form.consent_data.checked,
    captcha: TURNSTILE_SITE_KEY && window.turnstile && typeof widget === 'string' && widget !== 'loading' ? window.turnstile.getResponse(widget) : '',
  };
  RATINGS.forEach(([k]) => { data[k] = Number(rating(k)); });
  btn.disabled = true; btn.textContent = 'Submitting...'; errBox.hidden = true;
  try {
    const r = await callFn('register', data);
    form.hidden = true; $('.steps').hidden = true;
    $('#refNo').textContent = r.reference;
    const mail = data.email.toLowerCase();
    $('#doneText').textContent = (r.emailed === false
      ? `Your place in ${r.cohort} is confirmed. We couldn't send the confirmation email to ${mail} just now, so please note your reference number; we'll send the email again soon.`
      : `Your place in ${r.cohort} is confirmed and we've emailed the details to ${mail}.`) +
      ' After registration closes we form teams of four and email you your team. Your team then buys its AI credit together (about ₹300 each on average).';
    $('#done').hidden = false; $('#done').focus();
  } catch (err) {
    errBox.textContent = err.message; errBox.hidden = false;
    btn.disabled = false; btn.textContent = 'Register';
    if (widget && widget !== 'loading' && window.turnstile) window.turnstile.reset(widget);
  }
});

go(1);
