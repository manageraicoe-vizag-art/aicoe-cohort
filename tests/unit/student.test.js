import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedDetails, YEARS } from '../../web/js/student.js';
import { YEARS as SERVER_YEARS } from '../../supabase/functions/_shared/validate.ts';

const student = { name: 'Kiran Kumar', college_id: 'other', college_other: 'Some College', knows: null, coding: 2 };
const form = (o = {}) => ({ name: 'Kiran Kumar', college_id: 'other', college_other: 'Some College', knows: '', coding: '2', ...o });

test('the page and the server have the same years of study', () => assert.deepEqual(YEARS, SERVER_YEARS));

test('only the details that were changed are sent, and a college with both its parts', () => {
  assert.deepEqual(changedDetails(student, form()), {});
  assert.deepEqual(changedDetails(student, form({ name: ' Kiran K ', coding: '3' })), { name: 'Kiran K', coding: '3' });
  assert.deepEqual(changedDetails(student, form({ college_other: 'New College' })), { college_id: 'other', college_other: 'New College' });
  assert.deepEqual(changedDetails(student, form({ college_id: 'gitam', college_other: '' })), { college_id: 'gitam', college_other: '' });
});
