// A student's details: the choices on the registration page and in the admin. No page code here, so tests/unit can run it.

export const YEARS = ['1st year', '2nd year', '3rd year', '4th year', '5th year', 'PG'];
export const BRANCHES = ['CSE', 'CSE (AI and ML)', 'AI and DS', 'IT', 'ECE', 'EEE', 'Mechanical', 'Civil', 'Chemical', 'MBA', 'MCA', 'Other'];
export const RATINGS = [['coding', 'Coding (Python or any language)'], ['data', 'Working with data (Excel, CSV, cleaning)'], ['ui', 'Design and user interfaces'],
  ['writing', 'Writing and documentation'], ['presenting', 'Presenting and explaining'], ['github_comfort', 'Git and GitHub']];

/**
 * The details an admin changed: only the values in `form` (text, as typed) that differ from the student's. A change
 * the student made themselves in the meantime is then not undone. The two parts of a college always go together.
 */
export function changedDetails(student, form) {
  const out = {};
  for (const [k, v] of Object.entries(form)) if (String(v).trim() !== String(student[k] ?? '')) out[k] = String(v).trim();
  if ('college_id' in out || 'college_other' in out) { out.college_id = form.college_id; out.college_other = form.college_other.trim(); }
  return out;
}
