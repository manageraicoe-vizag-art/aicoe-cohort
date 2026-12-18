// The scoring job's outside world: GitHub (with the RTIH checker account's token), the AI model and the Supabase
// database (with the service key). Plain fetch, no packages. Everything is configured by environment variables:
//
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   the project and its service key
//   GITHUB_TOKEN                              the checker account's token (a collaborator on every team repo)
//   AI_API_KEY, AI_MODEL                      any OpenAI-compatible chat API; without them the job still
//   AI_BASE_URL (optional)                    checks the rules and leaves the AI ratings out
//                                             (default https://api.openai.com/v1). For example
//                                               xAI       https://api.x.ai/v1
//                                               DeepSeek  https://api.deepseek.com/v1
//                                               Gemini    https://generativelanguage.googleapis.com/v1beta/openai
//   AI_PRICE_IN, AI_PRICE_OUT (optional)      the model's price in USD per million input and output tokens,
//                                             to print what each run cost
import { type PR, coauthorsOf } from "./rules.ts";

const env = (k: string) => process.env[k]?.trim() || "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ GitHub
const GH = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");

async function gh(path: string, { raw = false } = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(GH + path, {
      headers: {
        Authorization: `Bearer ${env("GITHUB_TOKEN")}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "rtih-cohort-scoring",
        Accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json",
      },
    });
    if (r.status === 404 || r.status === 409) return null; // 409: an empty repository
    const limited = (r.status === 403 || r.status === 429) && (r.headers.get("x-ratelimit-remaining") === "0" || r.headers.get("retry-after"));
    if ((limited || r.status >= 500) && attempt < 4) {
      const reset = Number(r.headers.get("x-ratelimit-reset")) * 1000;
      const wait = r.headers.get("retry-after") ? Number(r.headers.get("retry-after")) * 1000 : reset ? reset - Date.now() + 1000 : 2000 * 2 ** attempt;
      if (wait > 15 * 60000) throw new Error(`GitHub rate limit: resets at ${new Date(reset).toISOString()}`);
      console.log(`  GitHub ${r.status}, waiting ${Math.round(wait / 1000)}s`);
      await sleep(Math.max(1000, wait));
      continue;
    }
    if (!r.ok) throw new Error(`GitHub ${r.status} on ${path.split("?")[0]}: ${(await r.text()).slice(0, 200)}`);
    return raw ? r.text() : r.json();
  }
}

/** Every page of a list, stopping early when `stop` says the rest is too old. */
async function pages(path: string, stop: (item: any) => boolean = () => false, max = 10): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; page <= max; page++) {
    const list = (await gh(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`)) ?? [];
    for (const x of list) { if (stop(x)) return out; out.push(x); }
    if (list.length < 100) break;
  }
  return out;
}

export type Repo = { owner: string; name: string };
const R = (r: Repo) => `/repos/${r.owner}/${r.name}`;

export async function repoInfo(r: Repo): Promise<{ branch: string; template: string | null } | null> {
  const x = await gh(R(r));
  return x ? { branch: x.default_branch, template: x.template_repository?.full_name ?? null } : null;
}

/** The files on `branch` as it was at `until` (an ISO time), with the commit. */
export async function filesAt(r: Repo, branch: string, until: string): Promise<{ sha: string | null; paths: string[] }> {
  const commits = await gh(`${R(r)}/commits?sha=${encodeURIComponent(branch)}&until=${encodeURIComponent(until)}&per_page=1`);
  const sha = commits?.[0]?.sha ?? null;
  if (!sha) return { sha: null, paths: [] };
  const tree = await gh(`${R(r)}/git/trees/${sha}?recursive=1`);
  return { sha, paths: (tree?.tree ?? []).filter((t: any) => t.type === "blob").map((t: any) => t.path) };
}

export async function fileText(r: Repo, path: string, sha: string, max = 20000): Promise<string> {
  const t = await gh(`${R(r)}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`, { raw: true });
  return typeof t === "string" ? t.slice(0, max) : "";
}

/**
 * Pull requests touched since `since` (null: all), each with its reviews; those merged into `branch` since then
 * also with their files and co-authors. members: to recognise co-authors by their noreply or registered email.
 */
export async function pullRequests(r: Repo, branch: string, since: string | null, until: string, members: { github: string | null; email?: string | null }[], { light = false } = {}): Promise<PR[]> {
  const list = await pages(`${R(r)}/pulls?state=all&sort=updated&direction=desc`, (p) => Boolean(since) && p.updated_at < since!);
  const out: PR[] = [];
  for (const p of list.slice(0, 150)) {
    const mergedHere = p.merged_at && p.base?.ref === branch && (!since || p.merged_at > since) && p.merged_at <= until;
    if (light) {
      // Titles and descriptions only (the final judging): no reviews, files or commits.
      if (mergedHere) out.push({ number: p.number, title: p.title ?? "", body: p.body ?? "", url: p.html_url, author: p.user?.login ?? "",
        merged_at: p.merged_at, base: p.base?.ref ?? "", files: [], reviews: [], coauthors: [] });
      continue;
    }
    const reviews = (await pages(`${R(r)}/pulls/${p.number}/reviews`)).map((x) => ({
      by: x.user?.login ?? "", state: x.state, body: x.body ?? "", submitted_at: x.submitted_at ?? "",
    }));
    const files = mergedHere ? (await pages(`${R(r)}/pulls/${p.number}/files`, () => false, 3)).map((f) => ({
      path: f.filename, additions: f.additions ?? 0, deletions: f.deletions ?? 0, patch: f.patch,
    })) : [];
    const commits = mergedHere ? await pages(`${R(r)}/pulls/${p.number}/commits`, () => false, 3) : [];
    out.push({
      number: p.number, title: p.title ?? "", body: p.body ?? "", url: p.html_url, author: p.user?.login ?? "", merged_at: p.merged_at,
      base: p.base?.ref ?? "", files, reviews, coauthors: coauthorsOf(commits.map((c: any) => c.commit?.message ?? ""), members),
    });
  }
  return out;
}

// ------------------------------------------------------------------ the AI
export const aiConfigured = () => Boolean(env("AI_API_KEY") && env("AI_MODEL"));
export const aiModel = () => env("AI_MODEL");

/** Tokens used by every AI call of this run, and what they cost when AI_PRICE_IN and AI_PRICE_OUT are set. */
export const usage = { calls: 0, input: 0, output: 0 };
export function usageLine(): string {
  const pin = Number(env("AI_PRICE_IN")), pout = Number(env("AI_PRICE_OUT"));
  const priced = env("AI_PRICE_IN") !== "" && env("AI_PRICE_OUT") !== "" && pin >= 0 && pout >= 0;
  const cost = priced ? (usage.input * pin + usage.output * pout) / 1e6 : null;
  return `AI: ${usage.calls} calls, ${usage.input.toLocaleString("en")} tokens in, ${usage.output.toLocaleString("en")} out` +
    (cost === null ? "" : `, about $${cost.toFixed(cost < 1 ? 3 : 2)}`);
}

/**
 * One chat completion asking for a JSON object; returns the reply text. Retries rate limits, server errors and
 * network failures. A provider that refuses JSON mode is asked again without it (the reply is still checked).
 */
let jsonMode = true; // off for the rest of the run once the provider refuses it

export async function askAI(system: string, user: string): Promise<string> {
  const base = (env("AI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, "");
  for (let attempt = 0; ; attempt++) {
    let r: Response;
    try {
      r = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: AbortSignal.timeout(180000),
        headers: { Authorization: `Bearer ${env("AI_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: env("AI_MODEL"),
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      });
    } catch (e) {
      if (attempt < 3) { await sleep(5000 * 2 ** attempt); continue; }
      throw new Error(`AI unreachable: ${(e as Error).message}`);
    }
    if ((r.status === 429 || r.status >= 500) && attempt < 3) { await sleep(5000 * 2 ** attempt); continue; }
    const body = await r.json().catch(() => null);
    const message = String(body?.error?.message ?? body?.error ?? "").slice(0, 200);
    if (r.status === 400 && jsonMode && /response_format|json/i.test(message)) { jsonMode = false; continue; }
    if (!r.ok) throw new Error(`AI ${r.status}: ${message}`);
    usage.calls++;
    usage.input += Number(body?.usage?.prompt_tokens) || 0;
    usage.output += Number(body?.usage?.completion_tokens) || 0;
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("The AI sent an empty reply.");
    return text;
  }
}

// ------------------------------------------------------------------ the database (PostgREST, service key)
async function rest(method: string, path: string, body?: unknown, prefer?: string): Promise<any> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Database ${r.status} on ${method} ${path.split("?")[0]}: ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 || prefer?.includes("return=minimal") ? null : r.json();
}

export const db = {
  select: (table: string, query: string) => rest("GET", `${table}?${query}`),
  upsert: (table: string, rows: unknown[], onConflict: string) =>
    rows.length ? rest("POST", `${table}?on_conflict=${onConflict}`, rows, "resolution=merge-duplicates,return=minimal") : Promise.resolve(null),
  update: (table: string, query: string, patch: unknown) => rest("PATCH", `${table}?${query}`, patch, "return=minimal"),
  insert: (table: string, rows: unknown[]) => rest("POST", table, rows, "return=minimal"),
  /** Updates the rows matching `query` and says whether any matched: claim a row so only one run acts on it. */
  claim: async (table: string, query: string, patch: unknown) => ((await rest("PATCH", `${table}?${query}`, patch, "return=representation")) ?? []).length > 0,
};

export function checkEnv(): string[] {
  return ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GITHUB_TOKEN"].filter((k) => !env(k));
}
