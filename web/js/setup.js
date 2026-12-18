// Team setup before week 1 (GitHub repository, OpenAI key) and weekly check-ins: how each status is shown.
// Shared by the cohort page (learn.js) and the admin. The statuses come from supabase/functions/_shared/setup.ts;
// a unit test checks that every one of them has a label here.

/** [badge class, short label] per status; null = not done yet. */
export const REPO_STATUS = {
  ok: ['confirmed', 'everyone added'],
  missing_members: ['registered', 'teammates missing'],
  no_access: ['rejected', 'checker not added'],
  not_found: ['rejected', 'not found'],
  error: ['registered', 'check failed'],
};
export const KEY_STATUS = {
  ok: ['confirmed', 'works, has credit'],
  no_credit: ['rejected', 'no credit'],
  invalid: ['rejected', 'not accepted'],
  model_blocked: ['rejected', 'model not allowed'],
  rate_limited: ['registered', 'OpenAI busy'],
  error: ['registered', 'check failed'],
};
export const NOT_DONE = ['', 'not done'];

export const repoBadge = (s) => REPO_STATUS[s] ?? NOT_DONE;
export const keyBadge = (s) => KEY_STATUS[s] ?? NOT_DONE;
export const teamReady = (t) => t?.repo_status === 'ok' && t?.key_status === 'ok';

/** Shrink a screenshot to at most `max` pixels on its longer side, as a JPEG blob (also drops photo metadata). */
export async function shrinkImage(file, max = 1600) {
  if (!file || !/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('Choose a screenshot (PNG or JPEG).');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('That image could not be read.'))), 'image/jpeg', 0.85));
}
