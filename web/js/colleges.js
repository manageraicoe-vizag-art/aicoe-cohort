// Colleges that students typed under "Other". No page code here, so tests/unit can run it.

export const OTHER = 'other'; // the college id for "my college isn't listed"

/** The same college typed two ways has the same key. The database function college_key does the same. */
export function collegeKey(name) {
  const low = String(name ?? '').toLowerCase();
  return low.replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '') || low.trim();
}

/**
 * Students under "Other", one entry per typed college, biggest first:
 * [{ key, name, spellings: [[name, count]], students }]. The name is the spelling used most.
 */
export function typedColleges(students) {
  const groups = new Map();
  for (const s of students) {
    if (s.college_id !== OTHER || !s.college_other) continue;
    const key = collegeKey(s.college_other);
    if (!groups.has(key)) groups.set(key, { key, count: new Map(), students: [] });
    const g = groups.get(key);
    g.students.push(s);
    g.count.set(s.college_other, (g.count.get(s.college_other) ?? 0) + 1);
  }
  return [...groups.values()].map(({ key, count, students: list }) => {
    const spellings = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { key, name: spellings[0][0], spellings, students: list };
  }).sort((a, b) => b.students.length - a.students.length || a.name.localeCompare(b.name));
}
