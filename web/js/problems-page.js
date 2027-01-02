// problems.html: the problem statements, each with its base table to download. The content is in js/problems/.
import { esc } from './api.js';
import { COLUMNS, GROUPS, headerOf, LINKS_CHECKED, PROBLEMS, search, tableCsv, UNOPENED } from './problems/index.js';

const $ = (s, r = document) => r.querySelector(s);

function body(p) {
  const head = headerOf(p), g = GROUPS.find((x) => x.id === p.group);
  const unopened = p.sources.some(([, url]) => UNOPENED.has(url));
  return `<p>${esc(p.statement)}</p>
    <p class="warn">${esc(g.note)}</p>
    <h4>Base table</h4>
    <p>One row is ${esc(p.row)}. <strong>Reaching 50 rows:</strong> ${esc(p.plan)}</p>
    <div class="scroll" tabindex="0" role="region" aria-label="Base table for ${esc(p.title)}"><table>
      <thead><tr>${head.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${p.seeds.map((r) => `<tr>${head.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <p class="row" style="margin-top:12px"><button type="button" data-csv="${p.id}">Download base table</button></p>
    <h4>What goes in each column</h4>
    <div class="scroll cols" tabindex="0" role="region" aria-label="Columns for ${esc(p.title)}"><table>
      <thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">How to fill it</th><th scope="col">Format example</th></tr></thead>
      <tbody>${head.map((c) => `<tr><th scope="row">${esc(c)}</th>${COLUMNS[c].map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <p>Users will filter by <strong>${esc(p.filters[0])}</strong> and <strong>${esc(p.filters[1])}</strong>. Set these at the top of <code>prepare.py</code>: <code>FILTER_1 = "${esc(p.filters[0])}"</code> and <code>FILTER_2 = "${esc(p.filters[1])}"</code>.</p>
    <h4>Official sources to start from</h4>
    <ul class="links">${p.sources.map(([name, url, gives]) => `<li>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>` : `<strong>${esc(name)}</strong>`}: ${esc(gives)}${UNOPENED.has(url) ? ' <span class="un">(not checked)</span>' : ''}</li>`).join('')}</ul>
    <p class="hint">${unopened ? `"Not checked" links didn't open for us on ${LINKS_CHECKED}. Try them yourself, or search for the office's current page.` : `These links opened on ${LINKS_CHECKED}.`} Find the exact page for each row.</p>
    <h4>Questions your app should handle</h4>
    <ul class="links">${p.questions.map((q) => `<li>${esc(q)}</li>`).join('')}<li>${esc(p.refuse)} <strong>Your app should refuse this one.</strong></li></ul>`;
}

/** Fill a problem's details the first time it is opened. */
function fill(el) {
  const box = $('.body', el);
  if (!box.innerHTML) box.innerHTML = body(PROBLEMS.find((p) => p.id === el.id));
}

function draw() {
  const found = search($('#q').value, $('#group').value);
  $('#count').textContent = found.length === PROBLEMS.length ? `${PROBLEMS.length} problem statements` : `${found.length} of ${PROBLEMS.length} problem statements`;
  $('#problems').innerHTML = GROUPS.map((g) => {
    const mine = found.filter((p) => p.group === g.id);
    return mine.length ? `<section class="group"><h3>${esc(g.name)}</h3>${mine.map((p) =>
      `<details class="problem" id="${p.id}"><summary><span class="n">${p.number}</span><span>${esc(p.title)}</span></summary><div class="body"></div></details>`).join('')}</section>` : '';
  }).join('') || '<p class="empty">Nothing matches. Try another word, or choose "All topics".</p>';
}

/** A link such as problems.html#heart-hospitals opens that problem. */
function openFromLink() {
  const p = PROBLEMS.find((x) => x.id === location.hash.slice(1));
  if (!p) return;
  if (!document.getElementById(p.id)) { $('#q').value = ''; $('#group').value = ''; draw(); }
  const el = document.getElementById(p.id);
  fill(el);
  el.open = true;
  el.scrollIntoView();
}

$('#group').innerHTML = `<option value="">All topics</option>${GROUPS.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}`;
$('#q').addEventListener('input', draw);
$('#group').addEventListener('change', draw);
// "toggle" doesn't bubble, so listen on the way down
$('#problems').addEventListener('toggle', (e) => {
  if (!e.target.open) return;
  fill(e.target);
  history.replaceState(null, '', `#${e.target.id}`);
}, true);
$('#problems').addEventListener('click', (e) => {
  const id = e.target.closest('[data-csv]')?.dataset.csv;
  if (!id) return;
  const a = document.createElement('a');
  // the byte order mark makes Excel read the file as UTF-8
  a.href = URL.createObjectURL(new Blob(['\ufeff', tableCsv(PROBLEMS.find((p) => p.id === id))], { type: 'text/csv;charset=utf-8' }));
  a.download = `${id}-table.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
window.addEventListener('hashchange', openFromLink);
draw();
openFromLink();
