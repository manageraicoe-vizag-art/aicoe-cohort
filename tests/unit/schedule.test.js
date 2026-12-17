import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceBySession, attendanceSummary, byWeek, canJoin, embedUrl, istLabel, split, until } from '../../web/js/schedule.js';

const now = Date.parse('2027-01-17T05:45:00Z'); // 15 minutes into week 2's session
const sessions = [
  { id: 'w1', week: 1, title: 'Week 1', kind: 'live', starts_at: '2027-01-10T05:30:00Z', duration_min: 60 },
  { id: 'w2', week: 2, title: 'Week 2', kind: 'live', starts_at: '2027-01-17T05:30:00Z', duration_min: 60 },
  { id: 'w4', week: 4, title: 'Week 4', kind: 'live', starts_at: '2027-01-31T05:30:00Z', duration_min: 60 },
  { id: 'w3', week: 3, title: 'Week 3', kind: 'live', starts_at: '2027-01-24T05:30:00Z', duration_min: 60 },
  { id: 'r0', week: null, title: 'Setup', kind: 'recorded', starts_at: null, duration_min: 20 },
];

test('split puts each session in live, upcoming, past or recorded', () => {
  const s = split(sessions, now);
  assert.deepEqual(s.live.map((x) => x.id), ['w2']);
  assert.deepEqual(s.upcoming.map((x) => x.id), ['w3', 'w4']);
  assert.deepEqual(s.past.map((x) => x.id), ['w1']);
  assert.deepEqual(s.recorded.map((x) => x.id), ['r0']);
});

test('the join button opens 15 minutes early and closes at the end', () => {
  const w3 = sessions[3];
  assert.equal(canJoin(w3, Date.parse('2027-01-24T05:14:00Z')), false);
  assert.equal(canJoin(w3, Date.parse('2027-01-24T05:15:00Z')), true);
  assert.equal(canJoin(w3, Date.parse('2027-01-24T06:29:00Z')), true);
  assert.equal(canJoin(w3, Date.parse('2027-01-24T06:30:00Z')), false);
  assert.equal(canJoin(sessions[4], now), false);
});

test('until', () => {
  const t = Date.parse('2027-01-10T05:30:00Z');
  assert.equal(until('2027-01-10T05:30:00Z', t), 'now');
  assert.equal(until('2027-01-10T05:31:00Z', t), 'in 1 minute');
  assert.equal(until('2027-01-10T07:30:00Z', t), 'in 2 hours');
  assert.equal(until('2027-01-13T05:30:00Z', t), 'in 3 days');
});

test('istLabel', () => assert.equal(istLabel('2027-01-24T05:30:00Z'), 'Sun 24 Jan, 11:00 am IST'));

test('byWeek groups and sorts, no week last', () => {
  assert.deepEqual(byWeek(sessions).map(([w, l]) => [w, l.length]), [[1, 1], [2, 1], [3, 1], [4, 1], [null, 1]]);
});

test('attendance for a student counts only live sessions that have ended', () => {
  const att = [{ session_id: 'w1', student_id: 'me' }, { session_id: 'w2', student_id: 'me' }, { session_id: 'w1', student_id: 'other' }];
  assert.deepEqual(attendanceSummary(sessions, att, 'me', now), { held: 1, attended: 1, share: 1 });
  assert.deepEqual(attendanceSummary(sessions, att, 'me', Date.parse('2027-02-01T00:00:00Z')), { held: 4, attended: 2, share: 0.5 });
  assert.deepEqual(attendanceSummary(sessions, [], 'me', 0), { held: 0, attended: 0, share: null });
});

test('attendance per session counts only the given participants', () => {
  const att = [{ session_id: 'w1', student_id: 'a' }, { session_id: 'w1', student_id: 'b' }, { session_id: 'w1', student_id: 'gone' }];
  const r = attendanceBySession(sessions.slice(0, 2), att, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.deepEqual(r, [{ id: 'w1', attended: 2, of: 3 }, { id: 'w2', attended: 0, of: 3 }]);
});

test('recordings from YouTube and Drive can be embedded; other links cannot', () => {
  assert.equal(embedUrl('https://www.youtube.com/watch?v=abc123&t=10'), 'https://www.youtube-nocookie.com/embed/abc123');
  assert.equal(embedUrl('https://youtu.be/abc123'), 'https://www.youtube-nocookie.com/embed/abc123');
  assert.equal(embedUrl('https://www.youtube.com/live/abc123'), 'https://www.youtube-nocookie.com/embed/abc123');
  assert.equal(embedUrl('https://drive.google.com/file/d/FILE_ID/view?usp=sharing'), 'https://drive.google.com/file/d/FILE_ID/preview');
  assert.equal(embedUrl('https://example.com/video.mp4'), null);
  assert.equal(embedUrl('https://www.youtube.com/channel/x'), null);
  assert.equal(embedUrl('not a url'), null);
});

test('attendance CSV: one column per session held, totals, safe cells', async () => {
  const { attendanceCsv, csvCell } = await import('../../web/js/schedule.js');
  const att = [{ session_id: 'w1', student_id: 'a' }, { session_id: 'w2', student_id: 'a' }, { session_id: 'w1', student_id: 'b' }];
  const people = [
    { id: 'a', reference: 'AB-00001', name: 'Kiran, K', email: 'a@x.test', college: 'GVP', team: 'Team Godavari' },
    { id: 'b', reference: 'AB-00002', name: '=cmd', email: 'b@x.test', college: 'GVP', team: '' },
  ];
  const csv = attendanceCsv(sessions, att, people, now).split('\n');
  assert.equal(csv[0], 'reference,name,email,college,team,week 1: Week 1,week 2: Week 2,attended,of');
  assert.equal(csv[1], 'AB-00001,"Kiran, K",a@x.test,GVP,Team Godavari,1,1,2,2');
  assert.equal(csv[2], "AB-00002,'=cmd,b@x.test,GVP,,1,0,1,2");
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
});
