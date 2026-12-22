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

/**
 * Shrink a screenshot to at most `max` pixels on its longer side, as a JPEG blob of at most `budget` bytes (also
 * drops photo metadata). Lowers the JPEG quality, then the size, until it fits. Storage is counted per upload, so
 * this keeps every team's weekly screenshots small. The server refuses anything over MAX_IMAGE_BYTES in
 * supabase/functions/_shared/setup.ts: keep the budget well under it.
 */
export async function shrinkImage(file, max = 1600, budget = 400 * 1024) {
  if (!file || !/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('Choose a screenshot (PNG or JPEG).');
  const bmp = await createImageBitmap(file);
  const encode = (size, quality) => {
    const scale = Math.min(1, size / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // JPEG has no transparency: without this, transparent parts of a PNG turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('That image could not be read.'))), 'image/jpeg', quality));
  };
  try {
    let blob;
    for (const [size, quality] of [[max, 0.85], [max, 0.7], [max, 0.55], [1280, 0.6], [1024, 0.6]]) {
      blob = await encode(size, quality);
      if (blob.size <= budget) break;
    }
    return blob; // the smallest attempt, even if still over budget: the server has the final say
  } finally {
    bmp.close();
  }
}
