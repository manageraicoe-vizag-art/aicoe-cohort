import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const configured = !SUPABASE_URL.includes('YOUR-PROJECT');
/** Shown on every page until js/config.js is filled in. The pages never show made-up data. */
export const NOT_CONFIGURED = 'This site is not connected to its database yet: fill in js/config.js (see the README).';

const headers = (token) => ({
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
  'Content-Type': 'application/json',
});

/** Call a server function. Throws an Error with a message fit to show the user. */
export async function callFn(name, body, token) {
  let r;
  try {
    r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, { method: 'POST', headers: headers(token), body: JSON.stringify(body) });
  } catch (e) {
    throw new Error('Could not reach the server. Check your internet connection and try again.');
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.error || d.message || `Server error (${r.status}). Please try again.`);
  return d;
}

/** Read a public table (settings, active colleges). */
export async function readPublic(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: headers() });
  if (!r.ok) throw new Error('Could not load the page data. Please refresh.');
  return r.json();
}

/**
 * Count a view of a public page (see the page_views migration): a random id this browser keeps, nothing about the
 * person. Never throws and never holds the page up.
 */
export function countView(page) {
  try {
    let visitor = localStorage.getItem('rtih-visitor');
    if (!/^[0-9a-f-]{36}$/.test(visitor ?? '')) { visitor = crypto.randomUUID(); localStorage.setItem('rtih-visitor', visitor); }
    fetch(`${SUPABASE_URL}/rest/v1/rpc/count_view`, { method: 'POST', headers: headers(), keepalive: true,
      body: JSON.stringify({ p_page: page, p_visitor: visitor }) }).catch(() => {});
  } catch { /* private mode or an old browser: no count */ }
}

/**
 * A message fit to show for a Supabase sign-in link error. Two different limits: one person asking again within a
 * minute, and the whole site's hourly limit on sign-in emails (Authentication > Rate Limits in Supabase).
 */
export function linkError(error) {
  const m = error?.message ?? '';
  if (/security purposes|after \d+ seconds?/i.test(m)) return 'A link was sent a moment ago. Please wait a minute before asking for another.';
  if (error?.status === 429 || /rate limit/i.test(m)) return 'Too many sign-in emails are being sent right now. Please try again in a few minutes. If a sign-in link already reached your inbox, use that one.';
  return m || 'Could not send the link. Please try again.';
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fileToBase64(f) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
}
