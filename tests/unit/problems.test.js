import test from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, GROUPS, headerOf, PROBLEMS, search, tableCsv, TRACKING, UNOPENED } from '../../web/js/problems/index.js';

test('every problem statement is complete', () => {
  const ids = new Set(), groups = new Set(GROUPS.map((g) => g.id));
  for (const p of PROBLEMS) {
    assert.ok(/^[a-z0-9-]+$/.test(p.id) && !ids.has(p.id), `id ${p.id}`);
    ids.add(p.id);
    assert.ok(groups.has(p.group), `${p.id}: group ${p.group}`);
    for (const k of ['title', 'statement', 'row', 'plan', 'refuse']) assert.ok(p[k], `${p.id}: ${k}`);
    assert.equal(p.questions.length, 3, `${p.id}: questions`);
    assert.ok(p.sources.length >= 3, `${p.id}: sources`);
    for (const [name, url, gives] of p.sources) assert.ok(name && gives && (url === '' || /^https:\/\//.test(url)), `${p.id}: source ${name}`);
  }
  const urls = new Set(PROBLEMS.flatMap((p) => p.sources.map((x) => x[1])));
  for (const u of UNOPENED) assert.ok(urls.has(u), `not a source any more: ${u}`);
  for (const g of groups) assert.ok(PROBLEMS.some((p) => p.group === g), `empty group ${g}`);
});

test('every base table has exactly 10 explained columns, ending with the source link', () => {
  for (const p of PROBLEMS) {
    assert.equal(p.columns.length, 10, p.id);
    assert.equal(new Set(p.columns).size, 10, p.id);
    assert.equal(p.columns[9], 'source link', p.id);
    for (const c of headerOf(p)) assert.equal(COLUMNS[c]?.length, 3, `${p.id}: no explanation for "${c}"`);
    for (const f of p.filters) assert.ok(p.columns.includes(f), `${p.id}: filter ${f}`);
    assert.equal(p.filters.length, 2, p.id);
    for (const f of p.filters) assert.ok(!/sentence/.test(COLUMNS[f][1]), `${p.id}: "${f}" is too long to filter by`);
  }
});

test('starting rows fit the table, are different, and never claim a source', () => {
  for (const p of PROBLEMS) {
    assert.ok(p.seeds.length >= 7, `${p.id}: ${p.seeds.length} rows`);
    assert.equal(new Set(p.seeds.map((r) => `${r[0]}|${r[1]}`)).size, p.seeds.length, `${p.id}: repeated row`);
    for (const r of p.seeds) assert.ok(r[0] && r.length < 10, `${p.id}: ${r[0]}`);
  }
});

test('tableCsv: header, one line per starting row, quoted cells', () => {
  const p = PROBLEMS.find((x) => x.id === 'heart-hospitals');
  const lines = tableCsv(p).trim().split('\r\n');
  assert.equal(lines[0], [...p.columns, ...TRACKING].join(','));
  assert.equal(lines.length, p.seeds.length + 1);
  const wia = tableCsv(PROBLEMS.find((x) => x.id === 'cancer-hospitals'));
  assert.ok(wia.includes('"National Cancer Institute, AIIMS"'));
});

test('search: every word must match; a group narrows it', () => {
  assert.ok(search('heart delhi').some((p) => p.id === 'heart-hospitals'));
  assert.equal(search('zzzz').length, 0);
  assert.equal(search('', 'compliance').length, 12);
  assert.equal(search('').length, PROBLEMS.length);
});
