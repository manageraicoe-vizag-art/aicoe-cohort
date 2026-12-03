import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignRoles, KEY_ROLE, knowsPairs, makeTeams, pickNames, refreshTeam, TEAM_NAMES, teamWarnings } from '../../web/js/teams.js';

const BRANCHES = ['CSE', 'ECE', 'IT', 'EEE', 'Mechanical'];
function students(n, seed = 7) {
  let a = seed;
  const r = () => { a = (a * 1103515245 + 12345) % 2 ** 31; return a / 2 ** 31; };
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, name: `Student ${i}`, email: `s${i}@x.test`, branch: BRANCHES[i % BRANCHES.length], year: `${1 + (i % 4)}st year`,
    github: i % 9 === 0 ? null : `gh${i}`, knows: '',
    coding: 1 + Math.floor(r() * 3), data: 1 + Math.floor(r() * 3), ui: 1 + Math.floor(r() * 3),
    writing: 1 + Math.floor(r() * 3), presenting: 1 + Math.floor(r() * 3), github_comfort: 1 + Math.floor(r() * 3),
  }));
}

test('everyone is placed exactly once, in teams of the right size', () => {
  const pool = students(42);
  const { teams } = makeTeams(pool, { seed: 1, iterations: 3000 });
  assert.equal(teams.length, 10);
  const ids = teams.flatMap((t) => t.members.map((m) => m.id));
  assert.equal(ids.length, 42);
  assert.equal(new Set(ids).size, 42);
  for (const t of teams) assert.ok(t.members.length >= 4 && t.members.length <= 5, `team of ${t.members.length}`);
});

test('team size follows the option', () => {
  const { teams } = makeTeams(students(30), { seed: 3, size: 5, iterations: 2000 });
  assert.equal(teams.length, 6);
  assert.ok(teams.every((t) => t.members.length === 5));
});

test('the same seed gives the same teams', () => {
  const a = makeTeams(students(24), { seed: 99, iterations: 2000 });
  const b = makeTeams(students(24), { seed: 99, iterations: 2000 });
  assert.deepEqual(a.teams.map((t) => t.members.map((m) => m.id)), b.teams.map((t) => t.members.map((m) => m.id)));
});

test('friends who name each other end up in different teams', () => {
  const pool = students(16);
  pool[0].knows = 's1@x.test, s2@x.test';
  pool[3].knows = 'S4@X.TEST';
  const { teams } = makeTeams(pool, { seed: 5 });
  const teamOf = new Map(teams.flatMap((t, i) => t.members.map((m) => [m.id, i])));
  assert.notEqual(teamOf.get('s0'), teamOf.get('s1'));
  assert.notEqual(teamOf.get('s0'), teamOf.get('s2'));
  assert.notEqual(teamOf.get('s3'), teamOf.get('s4'));
});

test('knowsPairs ignores unknown emails and self-references', () => {
  const pool = students(3);
  pool[0].knows = 's0@x.test; nobody@x.test s1@x.test';
  assert.deepEqual([...knowsPairs(pool)], ['s0|s1']);
});

test('the key holder is someone with GitHub', () => {
  const team = students(4).map((s, i) => ({ ...s, github: i === 0 ? 'gh' : null, github_comfort: i === 0 ? 1 : 3 }));
  const roles = assignRoles(team);
  assert.equal(roles.find((m) => m.role === KEY_ROLE).id, 's0');
  assert.equal(new Set(roles.map((m) => m.role)).size, 4);
});

test('warnings name the problems', () => {
  const team = students(3).map((s) => ({ ...s, coding: 1, github: null, branch: 'CSE' }));
  const w = teamWarnings(assignRoles(team), new Set());
  assert.ok(w.includes('no confident coder'));
  assert.ok(w.includes('nobody has GitHub yet'));
  assert.ok(w.includes('all from one branch'));
});

test('refreshTeam recomputes roles after a manual move', () => {
  const pool = students(5);
  const r = refreshTeam(pool.slice(0, 5).map((m) => ({ ...m, role: 'old' })), pool);
  assert.equal(r.members.length, 5);
  assert.ok(r.members.every((m) => m.role !== 'old'));
  assert.equal(new Set(r.members.map((m) => m.role)).size, 5);
});

test('pickNames skips used names and falls back to numbers', () => {
  assert.deepEqual(pickNames(2, ['Team Godavari']), ['Team Krishna', 'Team Kaveri']);
  const all = pickNames(TEAM_NAMES.length + 2, []);
  assert.deepEqual(all.slice(-2), ['Team 1', 'Team 2']);
  assert.equal(new Set(all).size, all.length);
});

test('no students, no teams', () => {
  assert.deepEqual(makeTeams([]), { teams: [], cost: 0 });
  assert.equal(makeTeams(students(3)).teams.length, 1);
});
