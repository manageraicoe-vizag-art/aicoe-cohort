import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collegeKey, typedColleges } from '../../web/js/colleges.js';

const st = (college_other, college_id = 'other') => ({ college_id, college_other });

test('the same college typed differently has one key', () => {
  assert.equal(collegeKey('ADITYA  University.'), collegeKey('Aditya university'));
  assert.equal(collegeKey('Science & Arts'), collegeKey('science and arts'));
  assert.notEqual(collegeKey('Aditya University'), collegeKey('Aditya Institute of Technology and Management (AITAM)'));
  assert.equal(collegeKey('--'), '--');
});

test('typed colleges: spellings together, most used first, listed colleges left out', () => {
  const list = typedColleges([st('Else'), st('Aditya university'), st('Aditya University'), st('Aditya University'), st('ADITYA UNIVERSITY'), st(null, 'gitam')]);
  assert.deepEqual(list.map((g) => [g.name, g.students.length]), [['Aditya University', 4], ['Else', 1]]);
  assert.deepEqual(list[0].spellings.map(([, n]) => n), [2, 1, 1]);
  assert.deepEqual(typedColleges([]), []);
});
