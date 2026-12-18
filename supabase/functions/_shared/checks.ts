// Team setup checks that talk to GitHub and OpenAI, and record what they found on the team. Used by the
// participant function (the team leader and teammates) and the staff function (admins). The decisions are in
// setup.ts; this file only fetches and saves.
//
// Secrets: GITHUB_TOKEN is a classic personal access token (scope: repo) of the RTIH checker account whose
// username is settings.github_checker. Teams add that account as a collaborator; GitHub only shows a repository's
// collaborators to people who have access to it. The check accepts the account's pending invitation itself.
//
// An OpenAI key is never logged, returned or emailed from here; only its last 4 characters are kept in the clear.
import { db, UserError } from "./common.ts";
import { notifySetup } from "./notify.ts";
import {
  KEY_CHECK_MODEL, KEY_MESSAGES, KEY_RE, type KeyStatus, keyVerdict, parseRepo, REPO_MESSAGES, type RepoStatus,
  repoVerdict, waitBeforeCheck,
} from "./setup.ts";

// The team row as read from the database (the emails after a check need its name, cohort, leader and statuses).
type Team = Record<string, any> & { id: string; repo_url?: string | null; repo_checked_at?: string | null; key_checked_at?: string | null };

function gh(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "rtih-aicoe-cohort",
      Authorization: `Bearer ${Deno.env.get("GITHUB_TOKEN")}`,
    },
  });
}

/** Accept the checker account's pending invitation to this repository. True when there was one. */
async function acceptInvitation(fullName: string): Promise<boolean> {
  const r = await gh("/user/repository_invitations?per_page=100");
  if (!r.ok) return false;
  const list = (await r.json()) as { id: number; repository?: { full_name?: string } }[];
  const inv = list.find((i) => i.repository?.full_name?.toLowerCase() === fullName.toLowerCase());
  if (!inv) return false;
  const a = await gh(`/user/repository_invitations/${inv.id}`, { method: "PATCH" });
  return a.ok;
}

function tooSoon(last: string | null | undefined) {
  const wait = waitBeforeCheck(last);
  if (wait) throw new UserError(`Checked a moment ago. Try again in ${wait} seconds.`);
}

/** Check that every teammate is a collaborator on the team's repository, and save the result on the team. */
export async function checkRepo(team: Team, { throttle = true } = {}) {
  if (!team.repo_url) throw new UserError("Add the repository link first.");
  if (!Deno.env.get("GITHUB_TOKEN")) throw new UserError("Repository checks are not switched on yet. Tell the organisers.");
  if (throttle) tooSoon(team.repo_checked_at);
  const { owner, name } = parseRepo(team.repo_url);
  const { data: members, error } = await db.from("students").select("name, github").eq("team_id", team.id).neq("status", "withdrawn");
  if (error) throw error;

  let status: RepoStatus = "error";
  let missing: string[] = [];
  try {
    const path = `/repos/${owner}/${name}/collaborators?affiliation=all&per_page=100`;
    let r = await gh(path);
    if ((r.status === 403 || r.status === 404) && await acceptInvitation(`${owner}/${name}`)) r = await gh(path);
    if (r.ok) {
      const logins = ((await r.json()) as { login: string }[]).map((c) => c.login);
      ({ status, missing } = repoVerdict(owner, logins, members ?? []));
    } else if (r.headers.get("x-ratelimit-remaining") === "0" || r.status === 401) {
      console.error("GitHub check failed", r.status, r.status === 401 ? "GITHUB_TOKEN was refused" : "rate limit");
    } else if (r.status === 403) {
      status = "no_access";
    } else if (r.status === 404) {
      status = (await gh(`/repos/${owner}/${name}`)).ok ? "no_access" : "not_found";
    } else {
      console.error("GitHub check failed", r.status);
    }
  } catch (e) {
    console.error("GitHub check failed", (e as Error).message);
  }

  const row = { repo_status: status, repo_missing: missing, repo_checked_at: new Date().toISOString() };
  const { error: e2 } = await db.from("teams").update(row).eq("id", team.id);
  if (e2) throw e2;
  await notifySetup(team, { ...team, ...row });
  return { ...row, message: REPO_MESSAGES[status] };
}

/** One tiny embeddings call with the key: does it work, and does its account have credit? */
async function askOpenAI(key: string): Promise<KeyStatus> {
  try {
    const r = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: KEY_CHECK_MODEL, input: "ok" }),
    });
    return keyVerdict(r.status, await r.json().catch(() => null));
  } catch {
    return "error";
  }
}

async function saveKeyStatus(teamId: string, status: KeyStatus, extra: Record<string, unknown> = {}) {
  const row = { key_status: status, key_checked_at: new Date().toISOString(), ...extra };
  const { error } = await db.from("teams").update(row).eq("id", teamId);
  if (error) throw error;
  return row;
}

/**
 * Check a key and keep it (encrypted) when OpenAI knows it. A key OpenAI refuses is not stored, and the team's
 * saved key, if any, stays as it was. by: who gave it. emailed: true when the key holder already has it (they
 * gave it to us), so "Email keys to key holders" skips the team.
 */
export async function submitKey(team: Team, key: string, by: string, { emailed }: { emailed: boolean }) {
  if (!KEY_RE.test(key)) throw new UserError("That doesn't look like an OpenAI API key (it should start with sk-).");
  tooSoon(team.key_checked_at);
  const status = await askOpenAI(key);
  if (status === "invalid") return { stored: false, key_status: status, message: KEY_MESSAGES[status] };
  const { error } = await db.rpc("app_store_team_key", { p_team: team.id, p_key: key });
  if (error) throw error;
  const row = await saveKeyStatus(team.id, status, { key_submitted_by: by, ...(emailed ? { key_sent_at: new Date().toISOString() } : {}) });
  // A new key is news even when the old one had the same status (e.g. "no credit" replaced by another key).
  await notifySetup(team.key_last4 === key.slice(-4) ? team : { ...team, key_status: null }, { ...team, ...row, key_last4: key.slice(-4) });
  return { stored: true, last4: key.slice(-4), ...row, message: KEY_MESSAGES[status] };
}

/** Check the team's saved key again (credit runs out). */
export async function recheckKey(team: Team, { throttle = true } = {}) {
  if (throttle) tooSoon(team.key_checked_at);
  const { data: key, error } = await db.rpc("app_get_team_key", { p_team: team.id });
  if (error) throw error;
  if (!key) throw new UserError("No key saved for this team yet.");
  const status = await askOpenAI(key as string);
  const row = await saveKeyStatus(team.id, status);
  await notifySetup(team, { ...team, ...row });
  return { ...row, message: KEY_MESSAGES[status] };
}
