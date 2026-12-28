// Small text helpers shared by the server functions. Nothing here touches Deno or the database,
// so the unit tests (tests/unit) can run it under plain Node.

/** Trimmed text with control characters (line breaks, tabs, carriage returns) replaced by spaces. */
export const str = (v: unknown, max = 200): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

/** Like str, but keeps line breaks (for announcement bodies and session notes). */
export const multiline = (v: unknown, max = 4000): string =>
  typeof v === "string"
    ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max)
    : "";

/** Text that a spreadsheet might read as a formula loses its leading = + - @. */
export const safeText = (s: string): string => s.replace(/^[=+\-@]+/, "");

export const RATINGS = ["coding", "data", "ui", "writing", "presenting", "github_comfort"] as const;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const GITHUB_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
export const SLUG_RE = /^[a-z0-9-]{3,40}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isEmail = (s: string): boolean => EMAIL_RE.test(s);

/** A date given as YYYY-MM-DD that really exists (2027-02-30 does not). */
export function isDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** An http(s) link, or "" when the value is empty. Throws nothing: callers decide what is required. */
export function url(v: unknown, max = 300): string | null {
  const s = str(v, max);
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Today's date in India, as YYYY-MM-DD. */
export function todayIST(now: number = Date.now()): string {
  return new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** "Kiran Kumar" -> "Kiran" */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? "";

/**
 * The same college typed two ways ("ADITYA UNIVERSITY", "Aditya university.") has the same key. The database
 * function college_key and web/js/colleges.js do the same.
 */
export function collegeKey(name: unknown): string {
  const low = String(name ?? "").toLowerCase();
  return low.replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "") || low.trim();
}

/** A GitHub username as people type it: "@kiran", "https://github.com/kiran/repo" -> "kiran". */
export const githubUser = (v: unknown): string =>
  str(v, 100).replace(/^@/, "").replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/.*$/, "").trim();

/** An Indian mobile number as people type it: "+91 98765 43210" -> "9876543210". */
export const mobile = (v: unknown): string => str(v, 20).replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
