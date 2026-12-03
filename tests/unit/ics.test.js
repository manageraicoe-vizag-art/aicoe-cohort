import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, icsText, icsTime, toIcs } from '../../web/js/ics.js';

const cohort = { id: 'ai-builders-jan-2027', name: 'AI Builders, January', session_link: 'https://meet.example/abc' };
const sessions = [
  { id: 's1', title: 'Week 1 live: Data', starts_at: '2027-01-10T05:30:00Z', duration_min: 60, summary: 'Bring your data; we start on time.' },
  { id: 's2', title: 'Setup recording', starts_at: null, duration_min: 20 },
];

test('times and text are escaped the iCalendar way', () => {
  assert.equal(icsTime(Date.parse('2027-01-10T05:30:00Z')), '20270110T053000Z');
  assert.equal(icsText('a,b;c\\d\ne'), 'a\\,b\;c\\\\d\\ne');
});

test('long lines are folded at 75 octets, multi-byte characters kept whole', () => {
  const line = 'DESCRIPTION:' + 'x'.repeat(200);
  const folded = fold(line);
  for (const part of folded.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), line);
  const rupees = 'SUMMARY:' + '₹'.repeat(40);
  assert.equal(fold(rupees).replace(/\r\n /g, ''), rupees);
  assert.equal(fold('SHORT:1'), 'SHORT:1');
});

test('a calendar with one event per live session', () => {
  const ics = toIcs(sessions, cohort, { now: Date.parse('2027-01-01T00:00:00Z'), url: 'https://cohort.example/learn.html?c=x' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  const unfolded = ics.replace(/\r\n /g, '');
  assert.match(unfolded, /UID:s1@ai-builders-jan-2027\.cohort\.rtih/);
  assert.match(unfolded, /DTSTART:20270110T053000Z\r\nDTEND:20270110T063000Z/);
  assert.match(unfolded, /SUMMARY:AI Builders\\, January: Week 1 live: Data/);
  assert.match(unfolded, /Join: https:\/\/meet\.example\/abc/);
  assert.match(unfolded, /TRIGGER:-PT30M/);
  assert.doesNotMatch(ics, /[^\r]\n/); // every line ends in CRLF
});
