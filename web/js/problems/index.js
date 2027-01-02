// Every problem statement students can choose from (problems.html), with its base table.
import { COLUMNS, TRACKING } from './columns.js';
import { DIRECTORIES } from './directories.js';
import { COMPLIANCE } from './compliance.js';
import { SCHEMES } from './schemes.js';
import { csvCell } from '../schedule.js';

export { COLUMNS, TRACKING };

/** note: what every app in the group must show or avoid. */
export const GROUPS = [
  { id: 'health', name: 'Health', note: 'Every app must show "In an emergency, call 108 or 112 first" and must not give medical advice.' },
  { id: 'education', name: 'Education and exams', note: 'Fees and dates change every year: show the year and the date you checked.' },
  { id: 'farm-business-travel', name: 'Farming, startups and travel', note: 'Tell users to confirm timings, fees and dates with the office before they travel or apply.' },
  { id: 'compliance', name: 'Company compliance', note: 'Every app must show "For information only, not legal advice. Confirm with a professional or the regulator." Use the law in force today: four labour codes replaced 29 older laws in November 2025, so many websites are out of date.' },
  { id: 'ap-schemes', name: 'Andhra Pradesh schemes', note: 'Explain the rules, but never promise that someone is eligible. Use the newest government order.' },
  { id: 'ap-policies', name: 'Andhra Pradesh policies', note: 'Explain the rules, but never promise an incentive. Check for amendments to the policy.' },
  { id: 'national-schemes', name: 'National schemes', note: 'Explain the rules, but never promise that someone is eligible. Use the newest guidelines.' },
  { id: 'student-rules', name: 'Student and everyday rules', note: 'Explain the rule and name its source. Tell users to confirm with the office in charge.' },
];

export const PROBLEMS = [...DIRECTORIES, ...COMPLIANCE, ...SCHEMES].map((p, i) => ({ number: i + 1, ...p }));

/** When every source link was last opened, and those that did not open for us then (blocked or not answering). */
export const LINKS_CHECKED = '2 January 2027';
export const UNOPENED = new Set([
  'https://www.mca.gov.in/', 'https://www.nseindia.com/', 'https://www.npci.org.in/', 'https://study-uk.britishcouncil.org/', 'https://www.daad.de/en/',
  'https://kvk.icar.gov.in/', 'https://rera.ap.gov.in/', 'https://peso.gov.in/', 'https://nbtc.naco.gov.in/', 'https://nciindia.aiims.edu/',
  'https://pmmsy.dof.gov.in/', 'https://aajeevika.gov.in/', 'https://fisheries.ap.gov.in/', 'https://annadathasukhibhava.ap.gov.in/',
]);

/** The header of a problem's table: its 10 columns, then the tracking columns. */
export const headerOf = (p) => [...p.columns, ...TRACKING];

/** The base table as CSV, ready for Excel, Google Sheets and prepare.py (data/table.csv). */
export function tableCsv(p) {
  const head = headerOf(p);
  const body = p.seeds.map((r) => head.map((_, i) => r[i] ?? ''));
  return [head, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Problems in a group ('' = all) whose title, statement, columns or starting rows mention every word typed. */
export function search(query, group = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return PROBLEMS.filter((p) => {
    if (group && p.group !== group) return false;
    const text = [p.title, p.statement, p.columns.join(' '), p.seeds.flat().join(' ')].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
