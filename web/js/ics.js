// "Add to calendar": an .ics file with a cohort's published live sessions (RFC 5545).

const pad = (n) => String(n).padStart(2, '0');
/** 20270110T053000Z */
export const icsTime = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
};

/** Text values escape backslash, semicolon, comma and line breaks. */
export const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines longer than 75 octets are folded: CRLF, then a space, then the rest. */
export function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '', len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/**
 * sessions: [{id, title, starts_at, duration_min, summary, join_url}], cohort: {id, name, session_link}
 * Recorded-only sessions (no start time) are left out.
 */
export function toIcs(sessions, cohort, { now = Date.now(), url = '' } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RTIH AI CoE//Cohort sessions//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(cohort.name)}`];
  for (const s of sessions) {
    if (!s.starts_at) continue;
    const start = Date.parse(s.starts_at);
    const link = s.join_url || cohort.session_link || url;
    lines.push('BEGIN:VEVENT', `UID:${s.id}@${cohort.id}.cohort.rtih`, `DTSTAMP:${icsTime(now)}`, `DTSTART:${icsTime(start)}`,
      `DTEND:${icsTime(start + (s.duration_min ?? 60) * 60e3)}`, `SUMMARY:${icsText(`${cohort.name}: ${s.title}`)}`);
    const desc = [s.summary, link ? `Join: ${link}` : '', url ? `Schedule and recordings: ${url}` : ''].filter(Boolean).join('\n\n');
    if (desc) lines.push(`DESCRIPTION:${icsText(desc)}`);
    if (link) lines.push(`URL:${icsText(link)}`, `LOCATION:${icsText(link)}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(s.title)}`, 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Start a download of the calendar in the browser. */
export function downloadIcs(sessions, cohort, opts) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toIcs(sessions, cohort, opts)], { type: 'text/calendar' }));
  a.download = `${cohort.id}-sessions.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
