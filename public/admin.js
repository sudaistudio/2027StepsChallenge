import { AGES, LENGTH, START, ageGroup, dayName } from './days.js';
import { bySeniority } from './rank.js';
import { readXlsx, writeXlsx } from './xlsx.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let key = sessionStorage.getItem('osc-admin') || '';
let A = null;
let pending = null;

let timer;
function toast(text, bad = false) {
  const t = $('toast'); t.textContent = text; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(timer); timer = setTimeout(() => { t.hidden = true; }, 6000);
}
async function call(what, body = {}) {
  const res = await fetch(`/api/admin/${what}`, { method: 'POST', headers: { 'x-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) throw Object.assign(new Error(out.error), { status: res.status });
  A = out; draw(); return out;
}
const tell = (p) => p.catch((e) => { toast(e.message, true); return null; });

// ---------- view ----------
const teams = () => {
  const by = new Map(A.groups.map((g) => [g.no, { ...g, who: [] }]));
  for (const p of A.people) if (p.no) by.get(p.no).who[p.slot] = p;
  return [...by.values()];
};
const BAND = ['Below VP', 'VP and above'];
const category = (g) => (new Set(g.who.map((p) => p.senior)).size > 1 ? 'Mixed: please check' : BAND[g.who[0].senior]);
function draw() {
  $('gate').hidden = true; $('desk').hidden = false;
  const free = A.people.filter((p) => !p.no).length;
  $('sum').textContent = `${A.groups.length} groups formed. ${free} of ${A.people.length} people still free. ${A.watching} people have the page open now. ${A.open ? 'Group forming is open.' : 'Group forming is closed.'}`;
  $('toggle').textContent = A.open ? 'Close group forming' : 'Reopen group forming';
  $('link').textContent = `${location.origin}/j/${A.joinKey}`;
  const size = {};
  for (const p of A.people) size[p.desig] = { senior: p.senior, n: (size[p.desig]?.n ?? 0) + 1 };
  $('catBox').hidden = $('stepBox').hidden = !A.people.length;
  const missing = A.people.filter((p) => p.age === null || !p.gender).length;
  $('stepInfo').textContent = `${A.days ? `Steps are loaded up to ${dayName(START + A.days - 1)} for ${A.people.filter((p) => p.total !== null).length} people.` : 'No steps loaded yet.'}${missing ? ` ${missing} people have no age group or gender on the list, so they will not see those ranks.` : ''}`;
  for (const [box, v] of [['senior', 1], ['junior', 0]]) {
    $(box).replaceChildren(...Object.keys(size).filter((d) => size[d].senior === v).sort(bySeniority)
      .map((d) => el('button', { textContent: `${d} (${size[d].n})`, onclick: () => tell(call('band', { desig: d, senior: !v })) })));
  }
  const total = [1, 0].map((v) => A.people.filter((p) => p.senior === v).length);
  const spare = (n) => (n % 3 ? `${n % 3} will be left over` : 'nobody left over');
  $('left').textContent = `In groups of three: VP and above has ${total[0]} people (${spare(total[0])}). Below VP has ${total[1]} people (${spare(total[1])}).`;
  const list = teams();
  $('groups').replaceChildren(...(list.length ? list.map((g) => el('tr', {}, el('td', {}, el('b', { textContent: `Group ${g.no}` }), el('span', { textContent: category(g) })),
    ...g.who.map((p) => el('td', {}, p.name, el('span', { textContent: `${p.desig}, ${p.dept}` }))),
    el('td', {}, el('button', { className: 'plain danger', textContent: 'Remove', onclick: () => { if (confirm(`Remove Group ${g.no}? Its members become free again.`)) tell(call('remove', { no: g.no })); } }))))
    : [el('tr', {}, el('td', { textContent: 'No groups yet.' }))]));
}

// ---------- employee list ----------
const HEADS = {
  dob: /birth|\bdob\b/i,
  age: /\bage\b/i,
  gender: /gender|\bsex\b/i,
  emp: /(emp|staff|personnel|pers)\w*[\s._-]*(id|code|no|num)|^\s*(id|code|sap id|user id)\s*$/i, // never "Sr No"
  dept: /dep(artmen)?t|function|team|vertical/i,
  desig: /desig|title|grade|level|band|position/i,
  name: /name/i,
};
function toPeople(rows) {
  const at = rows.findIndex((r) => r.some((c) => HEADS.name.test(c)) && r.some((c) => HEADS.dept.test(c) || HEADS.desig.test(c)));
  if (at < 0) throw new Error('Could not find the headings. The first row needs Name, Department and Designation.');
  const cols = {};
  const used = new Set();
  // "Department Name" must count as department, so name is matched last.
  for (const k of ['dob', 'age', 'gender', 'dept', 'desig', 'name', 'emp']) {
    const ok = (strict) => rows[at].findIndex((c, i) => !used.has(i) && HEADS[k].test(c) && (!strict || !/manager|report|supervisor/i.test(c)));
    cols[k] = ok(true);
    if (cols[k] >= 0) used.add(cols[k]);
  }
  for (const [k, word] of [['name', 'Name'], ['dept', 'Department'], ['desig', 'Designation']]) if (cols[k] < 0) throw new Error(`Could not find the ${word} column.`);
  return rows.slice(at + 1).filter((r) => String(r[cols.name] ?? '').trim())
    .map((r) => Object.fromEntries(Object.entries(cols).map(([k, i]) => [k, i < 0 ? '' : String(r[i] ?? '').trim()])))
    .map(({ dob, age, gender, ...p }) => ({ ...p, age: ageOf(age, dob), gender: /^(m|male|man)$/i.test(gender) ? 'M' : /^(f|female|woman)$/i.test(gender) ? 'F' : null }));
}
// "34", "26-35", "26 to 35" and "46 and above" all work. Date of birth is turned into an age on 1 January 2027 here, and goes no further.
function ageOf(age, dob) {
  const n = Number(age.match(/\d+/)?.[0] ?? NaN);
  if (/(below|under|less|<|up ?to)/i.test(age) && n <= 26) return 0;
  if (n >= 0 && n < 100) return ageGroup(/(>|above|over|more than)\s*\d/i.test(age) ? n + 1 : n);
  const day = toDay(dob);
  return day === null ? null : ageGroup(2027 - new Date(day * 864e5).getUTCFullYear() - (new Date(day * 864e5).toISOString().slice(5, 10) > '01-01' ? 1 : 0));
}
// Dates as Excel stores them (a number), or written 2027-01-05, 05/01/2027 (day first), 5 Jan 2027 or 5-Jan.
function toDay(v) {
  const s = String(v ?? '').trim(); if (!s) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(s)) return Math.floor(Number(s)) - 25569;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return Date.UTC(m[1], m[2] - 1, m[3]) / 864e5;
  const year = (y) => (y === undefined ? 2027 : y.length === 2 ? (Number(y) > 27 ? 1900 : 2000) + Number(y) : Number(y));
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/); if (m) return Date.UTC(year(m[3]), m[2] - 1, m[1]) / 864e5;
  m = s.match(/^(\d{1,2})[\s-]*([a-z]{3})[a-z]*[\s,-]*(\d{2,4})?$/i);
  const mon = m ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) : -1;
  return mon >= 0 && mon % 3 === 0 ? Date.UTC(year(m[3]), mon / 3, m[1]) / 864e5 : null;
}
function splitText(text) {
  const sep = text.split('\n')[0].includes('\t') ? '\t' : ',';
  const rows = [[]]; let cell = ''; let quoted = false;
  const s = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep || c === '\n') { rows.at(-1).push(cell); cell = ''; if (c === '\n') rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}
async function preview(get) {
  pending = null; $('load').disabled = true; $('preview').textContent = '';
  try {
    pending = await get();
    const count = (k) => new Set(pending.map((p) => p[k])).size;
    const eg = pending[0];
    if (!eg) throw new Error('No names found under the headings.');
    $('preview').textContent = `Found ${pending.length} people, ${count('dept')} departments, ${count('desig')} designations. First one: ${eg.name}, ${eg.desig}, ${eg.dept}. Age group found for ${pending.filter((p) => p.age !== null).length}, gender for ${pending.filter((p) => p.gender).length}.`;
    $('load').disabled = false;
  } catch (e) { pending = null; $('preview').textContent = e.message === 'not a zip' ? 'That file could not be read. Save it as .xlsx or .csv and try again.' : e.message; }
}
async function fromFile(f, parse) {
  if (!/\.xlsx$/i.test(f.name)) return parse(splitText(await f.text()));
  let problem;
  for (const rows of await readXlsx(await f.arrayBuffer())) { try { return parse(rows); } catch (e) { problem ??= e; } }
  throw problem ?? new Error('That workbook is empty.');
}
$('file').onchange = () => { const f = $('file').files[0]; if (f) preview(() => fromFile(f, toPeople)); };

// ---------- steps ----------
let stepRows = null;
function toSteps(rows) {
  const at = rows.findIndex((r) => r.some((c) => HEADS.emp.test(c) || HEADS.name.test(c)));
  if (at < 0) throw new Error('Could not find the headings. The sheet needs Employee ID, or Name.');
  const head = rows[at]; const find = (re) => head.findIndex((c) => re.test(c));
  const emp = find(HEADS.emp); const name = head.findIndex((c) => HEADS.name.test(c) && !/depart|manager/i.test(c));
  const dated = find(/^\s*(date|day)\s*$/i); const count = find(/step/i);
  const num = (v) => { const s = String(v ?? '').replace(/[,\s]/g, ''); return s === '' ? null : Number(s); };
  const days = head.map((c, i) => [i, i === emp || i === name ? null : toDay(c)]).filter(([, d]) => d !== null && d >= START && d < START + LENGTH);
  const out = rows.slice(at + 1).map((r) => {
    const cells = days.length ? days.map(([i, d]) => [d, num(r[i])]) : dated >= 0 && count >= 0 ? [[toDay(r[dated]), num(r[count])]] : [];
    return { emp: String(r[emp] ?? '').trim(), name: String(r[name] ?? '').trim(), days: cells.filter(([, n]) => n !== null).map(([d, n]) => [d, Number.isNaN(n) ? -1 : n]) };
  }).filter((r) => (r.emp || r.name) && r.days.length);
  if (!days.length && !(dated >= 0 && count >= 0)) throw new Error('Could not find the days. Use the step sheet, or columns named Employee ID, Date and Steps.');
  if (!out.length) throw new Error('The sheet has no steps filled in yet.');
  return out;
}
$('stepFile').onchange = async () => {
  const f = $('stepFile').files[0]; if (!f) return;
  stepRows = null; $('stepLoad').disabled = true;
  try {
    stepRows = await fromFile(f, toSteps);
    const last = stepRows.reduce((m, r) => Math.max(m, ...r.days.map(([d]) => d ?? 0)), 0);
    $('stepPreview').textContent = `Found steps for ${new Set(stepRows.map((r) => r.emp || r.name)).size} people, up to ${dayName(last)}.`;
    $('stepLoad').disabled = false;
  } catch (e) { $('stepPreview').textContent = e.message === 'not a zip' ? 'That file could not be read. Save it as .xlsx or .csv and try again.' : e.message; }
};
$('stepLoad').onclick = async () => {
  const out = stepRows && await tell(call('steps', { rows: stepRows })); if (!out) return;
  stepRows = null; $('stepLoad').disabled = true; $('stepFile').value = '';
  const some = (l) => l.slice(0, 8).join(', ') + (l.length > 8 ? ` and ${l.length - 8} more` : '');
  $('stepPreview').textContent = [`Steps loaded for ${out.stepPeople} people. ${out.saved} numbers are new or changed.`,
    out.unknown.length && `Not on the employee list, so skipped: ${some(out.unknown)}.`,
    out.bad.length && `Skipped numbers that are not valid steps (0 to 1,50,000 a day) for: ${some(out.bad)}.`].filter(Boolean).join(' ');
};
$('noSteps').onclick = () => { if (prompt('This deletes everyone\'s steps and cannot be undone. Type DELETE to go ahead.') === 'DELETE') tell(call('nosteps').then(() => toast('All steps deleted.'))); };
$('sheet').onclick = async () => {
  const out = await tell(call('sheet')); if (!out) return;
  const have = new Map(out.cells.map((c) => [`${c.person}:${c.day}`, c.n])); const days = Array.from({ length: LENGTH }, (_, i) => START + i);
  save([{ name: 'Steps', rows: [['Employee ID', 'Name', 'Department', 'Group', ...days.map(dayName)],
    ...A.people.map((p) => [p.emp, p.name, p.dept, p.no ?? '', ...days.map((d) => have.get(`${p.id}:${d}`) ?? '')])] }], 'You Matter step sheet');
};
function save(sheets, title) {
  const a = el('a', { href: URL.createObjectURL(writeXlsx(sheets)), download: `${title} ${new Date().toLocaleDateString('en-CA')}.xlsx` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$('paste').oninput = () => { if ($('paste').value.trim()) preview(async () => toPeople(splitText($('paste').value))); };
$('load').onclick = async () => {
  if (!pending) return;
  if (A.people.length && !confirm('Replace the current employee list? People already in a group stay in it.')) return;
  const out = await tell(call('roster', { people: pending }));
  if (!out) return;
  pending = null; $('load').disabled = true; $('paste').value = ''; $('file').value = '';
  $('preview').textContent = [`${out.loaded} people loaded.`,
    out.repeats.length && `Skipped as exact repeats: ${out.repeats.join(', ')}. If these are different people, add an Employee ID column and load again.`,
    out.kept.length && `Not in the new list but kept because they are in a group: ${out.kept.join(', ')}.`].filter(Boolean).join(' ');
};

// ---------- actions ----------
$('excel').onclick = async () => {
  if (!(await tell(call('state')))) return;
  const when = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const four = (p) => [p?.name ?? '', p?.emp ?? '', p?.dept ?? '', p?.desig ?? ''];
  const heads = [1, 2, 3].flatMap((n) => [`Member ${n}`, `Employee ID ${n}`, `Department ${n}`, `Designation ${n}`]);
  const list = teams();
  const avg = (n) => (A.days ? Math.round(n / A.days) : 0);
  const more = (p) => [BAND[p.senior], p.age === null ? '' : AGES[p.age], { M: 'Male', F: 'Female' }[p.gender] ?? '', p.total ?? 0, avg(p.total ?? 0)];
  const extra = ['Category', 'Age group', 'Gender', 'Total steps', 'Average per day'];
  const sums = list.map((g) => ({ g, n: g.who.reduce((t, p) => t + (p.total ?? 0), 0) })).sort((a, b) => b.n - a.n);
  save([
    { name: 'Group ranking', rows: [['Rank', 'Group', 'Category', 'Total steps', 'Average per day', 'Members'], ...sums.map(({ g, n }) => [1 + sums.filter((x) => x.n > n).length, g.no, category(g), n, avg(n), g.who.map((p) => p.name).join(', ')])] },
    { name: 'Groups', rows: [['Group', 'Category', ...heads, 'Formed on (IST)'], ...list.map((g) => [g.no, category(g), ...[0, 1, 2].flatMap((i) => four(g.who[i])), when(g.at)])] },
    { name: 'Members', rows: [['Group', 'Name', 'Employee ID', 'Department', 'Designation', ...extra, 'Formed the group'], ...list.flatMap((g) => g.who.map((p, i) => [g.no, ...four(p), ...more(p), i ? '' : 'Yes']))] },
    { name: 'Not in a group', rows: [['Name', 'Employee ID', 'Department', 'Designation', 'Category'], ...A.people.filter((p) => !p.no).map((p) => [...four(p), BAND[p.senior]])] },
  ], 'You Matter 2027 Step Challenge groups');
};
$('toggle').onclick = () => tell(call('open', { open: !A.open }));
$('copy').onclick = () => navigator.clipboard.writeText($('link').textContent).then(() => toast('Link copied.'), () => toast('Could not copy. Select the link and copy it.', true));
$('reset').onclick = () => { if (prompt(`This deletes all ${A.groups.length} groups and cannot be undone. Type DELETE to go ahead.`) === 'DELETE') tell(call('reset').then(() => toast('All groups deleted.'))); };

async function open() {
  try { await call('state'); sessionStorage.setItem('osc-admin', key); } catch (e) { sessionStorage.removeItem('osc-admin'); toast(e.message, true); }
}
$('enter').onsubmit = (e) => { e.preventDefault(); key = $('pass').value.trim(); open(); };
if (key) open();
setInterval(() => { if (A && !document.hidden) call('state').catch(() => {}); }, 10000);
