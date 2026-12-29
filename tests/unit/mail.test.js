import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mailGroups, plural, sendProgress, startTicks } from '../../web/js/mail.js';

const colleges = [{ id: 'au', name: 'Andhra University' }, { id: 'gitam', name: 'GITAM' }, { id: 'viit', name: 'VIIT' }, { id: 'other', name: 'Other' }];
const st = (id, college_id, college_other = null, status = 'confirmed') => ({ id, college_id, college_other, status });
const students = [st(1, 'gitam'), st(2, 'gitam'), st(3, 'gitam', null, 'withdrawn'), st(4, 'au'), st(5, 'other', 'Aditya University'),
  st(6, 'other', 'ADITYA UNIVERSITY'), st(7, 'other', 'PBR VITS'), st(8, 'other', 'Gone College', 'withdrawn')];
const shape = (gs) => gs.map((g) => [g.id, g.students.map((s) => s.id)]);

test('groups: colleges in list order, typed colleges on their own, nobody withdrawn, empty ones left out', () => {
  const gs = mailGroups(students, colleges);
  assert.deepEqual(shape(gs), [['au', [4]], ['gitam', [1, 2]], ['other:adityauniversity', [5, 6]], ['other:pbrvits', [7]]]);
  assert.equal(gs[2].name, 'Aditya University (typed under Other)');
  assert.equal(gs.flatMap((g) => g.students).length, 6);
  assert.deepEqual(mailGroups([], colleges), []);
});

test('groups: a student under Other with no college typed is still written to', () => {
  assert.deepEqual(shape(mailGroups([st(1, 'other'), st(2, 'other', 'X College')], colleges)), [['other:xcollege', [2]], ['other', [1]]]);
});

test('the college chosen at the top is ticked to start with', () => {
  const gs = mailGroups(students, colleges);
  assert.deepEqual(startTicks(gs, '', ''), []);
  assert.deepEqual(startTicks(gs, 'gitam', ''), ['gitam']);
  assert.deepEqual(startTicks(gs, 'viit', ''), []); // nobody there to email
  assert.deepEqual(startTicks(gs, 'other', ''), ['other:adityauniversity', 'other:pbrvits']);
  assert.deepEqual(startTicks(gs, 'other', 'pbrvits'), ['other:pbrvits']);
});

test('plural', () => {
  assert.equal(plural(1), '1 student');
  assert.equal(plural(14), '14 students');
  assert.equal(plural(2, 'email'), '2 emails');
});

test('progress of a background send: sent, failed and still waiting', () => {
  const rows = [{ student_id: 'a', status: 'sent' }, { student_id: 'b', status: 'failed' }];
  assert.deepEqual(sendProgress(['a', 'b', 'c'], rows), { total: 3, sent: 1, notSent: ['b'], waiting: ['c'], done: false });
  assert.deepEqual(sendProgress(['a', 'b'], rows), { total: 2, sent: 1, notSent: ['b'], waiting: [], done: true });
});
