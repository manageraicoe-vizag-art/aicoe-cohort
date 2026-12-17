// The header's account area on the public pages: "Sign in" when signed out; the "My cohort" link, the email
// and "Sign out" when signed in. To draw the header these pages don't load supabase-js: it keeps the session
// in localStorage under sb-<project ref>-auth-token, so this reads that, and loads supabase-js only to sign out.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { configured } from './api.js';

const KEY = configured ? `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token` : '';

/** The saved sign-in, or null. A session with a refresh token stays usable after its access token expires. */
export function storedSession() {
  if (!KEY) return null;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s?.refresh_token && s.user?.email ? s : null;
  } catch { return null; }
}

/** Show the signed-in or signed-out header. */
export function drawAccount(email) {
  const el = (id) => document.getElementById(id);
  if (el('signIn')) el('signIn').hidden = Boolean(email);
  if (el('navMine')) el('navMine').hidden = !email;
  if (el('meLabel')) { el('meLabel').textContent = email || ''; el('meLabel').hidden = !email; }
  if (el('signOut')) el('signOut').hidden = !email;
}

async function signOut() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  await createClient(SUPABASE_URL, SUPABASE_ANON_KEY).auth.signOut();
  location.reload();
}

// pages that manage their own session (learn.html) mark the header with data-account="page"
const header = document.querySelector('header.site');
if (header && header.dataset.account !== 'page') {
  drawAccount(storedSession()?.user.email.toLowerCase() ?? '');
  document.getElementById('signOut')?.addEventListener('click', () => signOut().catch(() => location.reload()));
}
