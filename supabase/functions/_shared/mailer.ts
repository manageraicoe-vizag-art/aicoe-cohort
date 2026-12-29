// How a list of emails is sent: a few at a time, within a time limit, moving to the next sending account when
// one reaches its daily limit or can't sign in. No imports, so tests/unit/mailer.test.ts can run it under Node.
// email.ts plugs in the real sending (SMTP or Resend) and the logging.

export type Result = { status: "sent" | "failed" | "skipped"; error: string | null };
export type SmtpAccount = { user: string; pass: string };

/**
 * The SMTP server and its accounts from the environment, or null when SMTP_HOST is not set. Accounts are
 * SMTP_USER / SMTP_PASS, then SMTP_USER_2 / SMTP_PASS_2 and so on, used in that order. Port 465 uses TLS from the
 * start; Supabase Edge Functions can't connect out on ports 25 or 587.
 */
export function smtpConfig(env: (k: string) => string | undefined) {
  const host = env("SMTP_HOST");
  if (!host) return null;
  const port = Number(env("SMTP_PORT") ?? 465);
  const accounts: SmtpAccount[] = [];
  for (let i = 1; i <= 5; i++) {
    const sfx = i === 1 ? "" : `_${i}`;
    const user = env(`SMTP_USER${sfx}`), pass = env(`SMTP_PASS${sfx}`);
    if (user && pass) accounts.push({ user, pass: pass.replace(/\s+/g, "") }); // Google shows app passwords in groups of 4
  }
  return accounts.length ? { host, port, secure: port === 465, accounts } : null;
}

/** The account can't send any more today: Gmail 550 5.4.5 / 4.5.3, Resend 429 daily or monthly quota. */
export const isQuotaError = (msg: string) =>
  /5\.4\.5|4\.5\.3|sending limit exceeded|daily user sending|quota_exceeded|too many messages/i.test(msg);
/** The account can't sign in: wrong or revoked app password, or SMTP turned off for it. */
export const isLoginError = (msg: string) => /\b535\b|5\.7\.8|5\.7\.9|invalid login|username and password not accepted|EAUTH/i.test(msg);

const short = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, " ").trim().slice(0, 300);

/**
 * Send every item with `send(item, account)`, `workers` at a time, starting with account 0. When an account
 * reaches its limit or can't sign in, the email is tried again with the next account, and later emails use it too.
 * Emails not started within `budgetMs` fail with "ran out of time", so the function returns before Supabase stops
 * it: staff can send those again. One result per item, in order. `each` is called with every result as it comes.
 */
export async function sendAll<T>(
  items: T[],
  send: (item: T, account: number) => Promise<void>,
  opts: { accounts?: number; workers?: number; budgetMs?: number; now?: () => number; each?: (item: T, r: Result) => Promise<void> } = {},
): Promise<Result[]> {
  const accounts = Math.max(1, opts.accounts ?? 1);
  const now = opts.now ?? Date.now;
  const end = now() + (opts.budgetMs ?? 100_000);
  const out: Result[] = new Array(items.length);
  const dead: string[] = []; // why each used-up account stopped, by account number
  let account = 0;
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next++;
      await one(i);
      await opts.each?.(items[i], out[i]);
    }
  }
  async function one(i: number) {
    if (now() > end) { out[i] = { status: "failed", error: "Not sent: ran out of time. Send it again." }; return; }
    for (;;) {
      if (account >= accounts) { out[i] = { status: "failed", error: `Not sent: ${dead.filter(Boolean).join("; ")}` }; break; }
      const a = account;
      try {
        await send(items[i], a);
        out[i] = { status: "sent", error: null };
        break;
      } catch (e) {
        const msg = short(e);
        if (!isQuotaError(msg) && !isLoginError(msg)) { out[i] = { status: "failed", error: msg }; break; }
        // this account is done for now: note why once, move everyone to the next one, and try this email again
        if (a === account) { dead[a] = `account ${a + 1}: ${msg.slice(0, 140)}`; account = a + 1; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, opts.workers ?? 4), items.length) }, worker));
  return out;
}
