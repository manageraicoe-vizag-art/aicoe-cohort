// Who an email written in the admin goes to. No page code here, so tests/unit can run it.
import { OTHER, typedColleges } from './colleges.js';

/**
 * A cohort's students who haven't withdrawn, by college, in the order of `colleges`: [{ id, name, students }].
 * Each college typed under "Other" is its own entry (id "other:" and its key), so it can be written to before
 * it is on the college list. Colleges with nobody to email are left out.
 */
export function mailGroups(students, colleges) {
  const live = students.filter((s) => s.status !== 'withdrawn');
  const out = colleges.filter((c) => c.id !== OTHER).map((c) => ({ id: c.id, name: c.name, students: live.filter((s) => s.college_id === c.id) }));
  for (const g of typedColleges(live)) out.push({ id: `${OTHER}:${g.key}`, name: `${g.name} (typed under Other)`, students: g.students });
  const rest = live.filter((s) => s.college_id === OTHER && !s.college_other);
  if (rest.length) out.push({ id: OTHER, name: colleges.find((c) => c.id === OTHER)?.name ?? 'Other', students: rest });
  return out.filter((g) => g.students.length);
}

/** The groups ticked to start with, for the college chosen at the top of the admin (typed: the key of one typed under "Other"). */
export function startTicks(groups, college, typed) {
  if (!college) return [];
  const want = typed ? [`${OTHER}:${typed}`] : college === OTHER ? groups.map((g) => g.id).filter((id) => id === OTHER || id.startsWith(`${OTHER}:`)) : [college];
  return want.filter((id) => groups.some((g) => g.id === id));
}

export const plural = (n, one = 'student') => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * How far a background send is. ids: the students it goes to; rows: its email_log rows so far ({ student_id, status }).
 * notSent: students whose email failed; waiting: students with no result yet.
 */
export function sendProgress(ids, rows) {
  const status = new Map(rows.map((r) => [r.student_id, r.status]));
  const waiting = ids.filter((id) => !status.has(id));
  const notSent = ids.filter((id) => status.has(id) && status.get(id) !== 'sent');
  return { total: ids.length, sent: ids.length - waiting.length - notSent.length, notSent, waiting, done: !waiting.length };
}
