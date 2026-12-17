// login.html: a registered student asks for a sign-in link (Supabase Auth, no password). The link brings them
// back to learn.html, signed in, for the cohort in ?c= if there was one.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { configured } from './api.js';
import { storedSession } from './account.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const cohort = params.get('c') || '';
const learnUrl = cohort ? `learn.html?c=${encodeURIComponent(cohort)}` : 'learn.html';

// already signed in on this device: straight to the cohort page
if (storedSession()) location.replace(learnUrl);

if (params.get('link') === 'expired') $('#expired').hidden = false;
if (!configured) $('#demoNote').hidden = false;

let sb = null;
async function client() {
  if (!sb) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return sb;
}

/** Ask Supabase to email a sign-in link. Throws an Error with a message fit to show. */
async function sendLink(email) {
  if (!configured) throw new Error('Demo: sign-in works once the site is connected to Supabase.');
  const { error } = await (await client()).auth.signInWithOtp({
    email,
    options: { emailRedirectTo: new URL(learnUrl, location.href).href },
  });
  if (!error) return;
  if (error.status === 429 || /rate|seconds|security purposes/i.test(error.message)) {
    throw new Error('A link was sent a moment ago. Please wait a minute before asking for another.');
  }
  throw new Error(error.message || 'Could not send the link. Please try again.');
}

let email = '';

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#loginEmail');
  const msg = $('#loginMsg');
  msg.classList.remove('err');
  if (!input.value.trim() || !input.checkValidity()) {
    msg.textContent = 'Enter the email address you registered with.';
    msg.classList.add('err');
    input.focus();
    return;
  }
  email = input.value.trim().toLowerCase();
  const btn = $('#sendBtn');
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    await sendLink(email);
    msg.textContent = '';
    $('#sentTo').textContent = email;
    $('#ask').hidden = true; $('#expired').hidden = true;
    $('#sent').hidden = false; $('#sent').focus();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('err');
  } finally {
    btn.disabled = false; btn.textContent = 'Email me a sign-in link';
  }
});

$('#again').addEventListener('click', async (e) => {
  e.preventDefault();
  const msg = $('#againMsg');
  msg.textContent = 'Sending…';
  try { await sendLink(email); msg.textContent = `Sent another link to ${email}.`; }
  catch (err) { msg.textContent = err.message; }
});

$('#other').addEventListener('click', (e) => {
  e.preventDefault();
  $('#sent').hidden = true; $('#againMsg').textContent = '';
  $('#ask').hidden = false; $('#loginEmail').select(); $('#loginEmail').focus();
});
