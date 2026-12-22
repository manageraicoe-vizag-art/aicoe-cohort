// The HTML version of every email, built from its plain text (templates.ts), so the two always say the same thing
// and a template change needs no HTML work. email.ts sends both: mail apps show the HTML, and the text is the
// fallback. No imports, so tests/unit/html.test.ts can run it under Node.
//
// How the text is read (the way templates.ts already writes it):
//   - blank lines separate paragraphs; "Subject prefix: title" gives the header (cohort name, then the title)
//   - a short line ending in ":" (or with no full stop) followed by indented lines is a heading for them
//   - indented "1. ..." lines are numbered steps, "- ..." lines a list, "Label: value" lines a details box;
//     deeper-indented lines belong to the line above
//   - an indented line that is only the cohort page or sign-in link becomes a button
//   - "Questions: ..." and the RTIH line at the end become the footer
// Colours and type follow the website (web/css/site.css). Every style is inline: mail apps drop <style> blocks.

const C = {
  bg: "#F3EFE7", panel: "#FBF9F5", soft: "#EAE4D9", ink: "#121212", muted: "#4A4640", line: "#C9C1B4",
  accent: "#FF5A1F", accentSoft: "#FFE3D6",
};
const FONT = "'Bricolage Grotesque','Poppins','Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono',SFMono-Regular,Menlo,Consolas,monospace";
export const ORG = "RTIH AI Centre of Excellence, Visakhapatnam";

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const LINK = `color:${C.ink};text-decoration:underline;text-decoration-color:${C.accent};text-underline-offset:3px;word-break:break-word`;
// a web address, a bare github.com/... path, or an email address
const TOKEN = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])|(\bgithub\.com\/[A-Za-z0-9_.\-/]*[A-Za-z0-9_\-/])|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

/** Escape a line of text and make its links clickable. */
export function inline(t: string): string {
  let out = "", last = 0;
  for (const m of t.matchAll(TOKEN)) {
    const [all, url, gh, mail] = m;
    out += esc(t.slice(last, m.index));
    const href = url ?? (gh ? `https://${gh}` : `mailto:${mail}`);
    out += `<a href="${esc(href)}" style="${LINK}">${esc(all)}</a>`;
    last = m.index! + all.length;
  }
  return out + esc(t.slice(last));
}

/** The button text for a link that deserves a button, or null. */
function buttonLabel(url: string): string | null {
  if (/\/learn\.html(\?|$)/.test(url)) return "Open your cohort page";
  if (/\/login\.html(\?|$)/.test(url)) return "Sign in";
  return null;
}

const BARE_URL = /^https?:\/\/\S+$/;

function button(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr>
<td style="background:${C.accent};border:2px solid ${C.accent}"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;font-family:${FONT};font-size:15px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:${C.ink};text-decoration:none">${esc(label)} &rarr;</a></td>
</tr></table>`;
}

type Item = { text: string; kids: string[] };

/** Indented lines into top-level items, each with its deeper-indented lines. */
function items(lines: string[]): Item[] {
  const base = Math.min(...lines.map((l) => l.length - l.trimStart().length));
  const out: Item[] = [];
  for (const l of lines) {
    const depth = l.length - l.trimStart().length;
    if (depth > base && out.length) out[out.length - 1].kids.push(l.trim());
    else out.push({ text: l.trim(), kids: [] });
  }
  return out;
}

/** What a top-level item's deeper lines become: a small list after "...:", otherwise more lines of the item. */
function kids(it: Item): string {
  if (!it.kids.length) return "";
  if (it.text.endsWith(":")) {
    return `<div style="margin:6px 0 2px">${it.kids.map((k) =>
      `<div style="font-family:${MONO};font-size:13px;line-height:1.5;padding:4px 10px;margin:3px 0;background:${C.soft}">${inline(k)}</div>`).join("")}</div>`;
  }
  return it.kids.map((k) => `<br>${inline(k)}`).join("");
}

const NUMBERED = /^(\d+)\.\s+(.*)$/;
const BULLET = /^-\s+(.*)$/;
const DETAIL = /^([A-Z][A-Za-z -]{0,22}):\s+(.+)$/;

function steps(its: Item[]): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 20px">${its.map((it) => {
    const [, n, rest] = it.text.match(NUMBERED)!;
    return `<tr><td valign="top" width="34" style="padding:2px 0 12px"><div style="width:26px;height:26px;line-height:26px;text-align:center;background:${C.ink};color:${C.bg};font-family:${MONO};font-size:13px;font-weight:700">${n}</div></td>
<td valign="top" style="padding:2px 0 12px 8px;font-family:${FONT};font-size:16px;line-height:1.55;color:${C.ink}">${inline(rest)}${kids({ text: rest, kids: it.kids })}</td></tr>`;
  }).join("")}</table>`;
}

function bullets(its: Item[]): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 20px">${its.map((it) => {
    const rest = it.text.match(BULLET)![1];
    return `<tr><td valign="top" width="20" style="padding:9px 0 6px"><div style="width:8px;height:8px;background:${C.accent}"></div></td>
<td valign="top" style="padding:2px 0 6px;font-family:${FONT};font-size:16px;line-height:1.55;color:${C.ink}">${inline(rest)}${kids({ text: rest, kids: it.kids })}</td></tr>`;
  }).join("")}</table>`;
}

/** A box of "Label: value" lines and other lines, e.g. login details or a problem we found. */
function details(its: Item[]): string {
  const rows = its.map((it) => {
    const d = it.text.match(DETAIL);
    if (d && !BARE_URL.test(it.text)) {
      const code = /key|reference|email/i.test(d[1]);
      return `<tr><td valign="top" style="padding:7px 14px 7px 0;font-family:${MONO};font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};white-space:nowrap">${esc(d[1])}</td>
<td valign="top" style="padding:6px 0;font-family:${code ? MONO : FONT};font-size:${code ? 14 : 15}px;line-height:1.5;color:${C.ink};word-break:break-word">${inline(d[2])}${kids(it)}</td></tr>`;
    }
    return `<tr><td colspan="2" style="padding:6px 0;font-family:${FONT};font-size:15px;line-height:1.5;color:${C.ink};word-break:break-word">${inline(it.text)}${kids(it)}</td></tr>`;
  }).join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 20px;background:${C.panel};border:1px solid ${C.line};border-left:4px solid ${C.accent}"><tr><td style="padding:10px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%">${rows}</table></td></tr></table>`;
}

/** The button for a run that is only the cohort page or sign-in link, or null. */
function buttonRun(lines: string[]): string | null {
  const its = items(lines);
  if (its.length !== 1 || its[0].kids.length || !BARE_URL.test(its[0].text)) return null;
  const label = buttonLabel(its[0].text);
  return label ? button(its[0].text, label) : null;
}

function run(lines: string[]): string {
  const its = items(lines);
  if (its.every((it) => NUMBERED.test(it.text))) return steps(its);
  if (its.every((it) => BULLET.test(it.text))) return bullets(its);
  return details(its);
}

const P = `margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:1.6;color:${C.ink}`;
const isHeading = (l: string) => l.endsWith(":") || (l.length <= 40 && !/[.!?]$/.test(l));

/** One paragraph block: plain lines, and runs of indented lines with the line that introduces them. */
function block(b: string, used: { button: boolean }): string {
  const lines = b.split("\n").filter((l) => l.trim());
  let html = "", text: string[] = [];
  const flush = () => { if (text.length) html += `<p style="${P}">${text.map(inline).join("<br>")}</p>`; text = []; };
  for (let i = 0; i < lines.length;) {
    if (/^\s/.test(lines[i])) {
      let j = i;
      while (j < lines.length && /^\s/.test(lines[j])) j++;
      const runLines = lines.slice(i, j);
      const btn = buttonRun(runLines);
      // the line just before introduces this run: a heading when it reads like one (not before a button)
      const lead = text.length ? text[text.length - 1] : null;
      if (!btn && lead && isHeading(lead)) {
        text.pop(); flush();
        html += `<p style="margin:0 0 8px;font-family:${FONT};font-size:16px;line-height:1.5;font-weight:800;color:${C.ink}">${inline(lead)}</p>`;
      } else flush();
      if (btn) used.button = true;
      html += btn ?? run(runLines);
      i = j;
    } else text.push(lines[i++].trim());
  }
  flush();
  return html;
}

/** Split the signature off the end of an email's text: the RTIH line and "Questions: ...". */
function signature(text: string): { body: string; contact: string | null } {
  let body = text.trimEnd();
  if (!body.endsWith(ORG)) return { body, contact: null };
  body = body.slice(0, -ORG.length).trimEnd();
  const m = body.match(/\n\nQuestions: (.+)$/);
  return m ? { body: body.slice(0, m.index).trimEnd(), contact: m[1].trim() } : { body, contact: null };
}

/**
 * The HTML email for a subject and plain text. site: the website address (SITE_URL), for the logo; without it
 * the header shows RTIH's name instead.
 */
export function emailHtml(subject: string, text: string, site?: string | null): string {
  const colon = subject.indexOf(": ");
  const eyebrow = colon > 0 ? subject.slice(0, colon) : "RTIH AI CoE";
  const t = colon > 0 ? subject.slice(colon + 2) : subject;
  const title = t.charAt(0).toUpperCase() + t.slice(1);

  const { body, contact } = signature(text.replace(/\r\n/g, "\n"));
  const blocks = body.split(/\n\s*\n/).filter((b) => b.trim());
  const used = { button: false };
  let content = blocks.map((b) => block(b, used)).join("");
  // Every email gets one clear way to the cohort page when it mentions it.
  if (!used.button) {
    const url = [...body.matchAll(/https?:\/\/\S+/g)].map((m) => m[0].replace(/[.,;:!?)]+$/, "")).find(buttonLabel);
    if (url) content += button(url, buttonLabel(url)!);
  }
  // The inbox preview line: the first sentence after "Hi ...,".
  const preview = (blocks.find((b) => !/^Hi .*,$/.test(b.trim())) ?? "").replace(/\s+/g, " ").trim().slice(0, 140);

  const base = (site ?? "").replace(/\/+$/, "");
  const logo = base
    ? `<img src="${esc(base)}/assets/rtih-logo.png" width="148" height="34" alt="RTIH Visakhapatnam" style="display:block;border:0;width:148px;height:34px">`
    : `<span style="font-family:${FONT};font-size:20px;font-weight:800;letter-spacing:.02em;color:${C.ink}">RTIH</span>`;

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${C.panel};border:2px solid ${C.ink}">
<tr><td style="padding:18px 28px;border-bottom:2px solid ${C.ink}">${logo}</td></tr>
<tr><td style="background:${C.ink};padding:22px 28px 24px">
<div style="font-family:${MONO};font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:${C.accent};margin:0 0 8px">${esc(eyebrow)}</div>
<div style="font-family:${FONT};font-size:24px;line-height:1.25;font-weight:800;color:${C.bg}">${esc(title)}</div>
</td></tr>
<tr><td style="padding:28px 28px 10px">${content}</td></tr>
<tr><td style="padding:18px 28px 22px;border-top:1px solid ${C.line};font-family:${FONT};font-size:13px;line-height:1.6;color:${C.muted}">
${contact ? `Questions? Reply to this email or write to ${inline(contact)}<br>` : ""}<strong style="color:${C.ink}">${esc(ORG)}</strong>
</td></tr>
</table>
<div style="max-width:600px;padding:14px 8px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.muted}">You're getting this email because you registered for an RTIH AI CoE cohort.</div>
</td></tr></table>
</body></html>`;
}
