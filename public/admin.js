import { AGES, CAP, LENGTH, START, ageGroup, dayName } from './days.js';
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
  if (out.people) { A = out; draw(); }
  return out;
}
const tell = (p) => p.catch((e) => { toast(e.message, true); return null; });

// ---------- view ----------
const teams = () => {
  const by = new Map(A.groups.map((g) => [g.no, { ...g, who: [] }]));
  for (const p of A.people) if (p.no) by.get(p.no).who[p.slot] = p;
  return [...by.values()];
};
const BAND = ['Cohort 2 (AVP & below)', 'Cohort 1 (VP & above)'];
const category = (g) => (new Set(g.who.map((p) => p.senior)).size > 1 ? 'Mixed: please check' : BAND[g.who[0].senior]);
function draw() {
  $('gate').hidden = true; $('desk').hidden = false;
  const free = A.people.filter((p) => !p.no).length;
  $('sum').textContent = `${A.groups.length} groups formed. ${free} of ${A.people.length} people still free. ${A.watching} people have the page open now. ${A.open ? 'Group forming is open.' : 'Group forming is closed.'}${A.people.length ? ` Mobile number on file for ${A.contacts.mobile}, email for ${A.contacts.email}.` : ''}`;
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
  const women = [1, 0].map((v) => A.people.filter((p) => p.senior === v && p.gender === 'F').length);
  const freeW = [1, 0].map((v) => A.people.filter((p) => p.senior === v && p.gender === 'F' && !p.no).length);
  const rule = women[0] + women[1] > 0;
  const one = (k) => `${BAND[1 - k]} has ${total[k]} people${rule ? `, ${women[k]} of them women (${freeW[k]} still free)` : ''}${total[k] % 3 ? `; ${total[k] % 3} will be left over` : ''}`;
  $('left').textContent = `${one(0)}. ${one(1)}.${rule ? ' A group needs at least one woman while any woman in its cohort is still free. After that, all-men groups are allowed.' : ''}`;
  drawGroups();
  if (edit) drawEditor();
}
// The groups table: the latest 200, or whatever matches the search box.
function drawGroups() {
  const all = teams();
  const words = $('findGroup').value.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (g) => words.every((w) => String(g.no) === w || g.who.some((p) => p.name.toLowerCase().includes(w) || String(p.emp ?? '').toLowerCase() === w));
  const list = words.length ? all.filter(hit) : all;
  $('groupNote').textContent = words.length ? `${list.length} of ${all.length} groups match.${list.length > 200 ? ' Showing the latest 200.' : ''}`
    : list.length > 200 ? `Showing the latest 200 of ${list.length} groups. Use the search box to find an older one. The Excel download has all of them.` : '';
  $('groups').replaceChildren(...(list.length ? list.slice(-200).reverse().map((g) => el('tr', {}, el('td', {}, el('b', { textContent: `Group ${g.no}` }), el('span', { textContent: category(g) })),
    ...g.who.map((p) => el('td', {}, p.name, el('span', { textContent: `${p.desig}, ${p.dept}` }))),
    el('td', {}, el('button', { className: 'plain', textContent: 'Change', onclick: () => startEdit(g) }),
      el('button', { className: 'plain danger', textContent: 'Remove', onclick: () => { if (confirm(`Remove Group ${g.no}? Its members become free again.`)) tell(call('remove', { no: g.no })); } }))))
    : [el('tr', {}, el('td', { textContent: all.length ? 'No group matches.' : 'No groups yet.' }))]));
}
$('findGroup').oninput = drawGroups;

// ---------- adding or changing one group ----------
let edit = null; // { no: group number or null for a new one, ids: up to three people }
function startEdit(g) {
  edit = { no: g ? g.no : null, ids: g ? g.who.map((p) => p.id) : [] };
  $('editFind').value = ''; $('editor').hidden = false; drawEditor();
  $('editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); $('editFind').focus();
}
function drawEditor() {
  const by = new Map(A.people.map((p) => [p.id, p]));
  edit.ids = edit.ids.filter((id) => by.has(id));
  if (edit.no !== null && !A.groups.some((g) => g.no === edit.no)) { edit = null; $('editor').hidden = true; return; } // removed meanwhile
  $('editTitle').textContent = edit.no === null ? 'New group' : `Change Group ${edit.no}`;
  $('editSlots').replaceChildren(...[0, 1, 2].map((i) => {
    const p = by.get(edit.ids[i]);
    return p ? el('button', { className: 'chosen', title: 'Take out of this group', onclick: () => { edit.ids.splice(i, 1); drawEditor(); } }, el('b', { textContent: `${p.name} ✕` }), el('span', { textContent: `${p.emp ? `${p.emp} · ` : ''}${p.desig}, ${p.dept}` }))
      : el('div', { className: 'chosen empty', textContent: `Person ${i + 1}: not chosen` });
  }));
  const words = $('editFind').value.toLowerCase().split(/\s+/).filter(Boolean);
  const full = edit.ids.length === 3;
  $('editFind').disabled = full;
  $('editFind').placeholder = full ? 'Take someone out to choose another person' : 'Type a name or employee ID to add a person';
  // People who are free, or already in this group, and not yet chosen
  const hits = words.length && !full ? A.people.filter((p) => (!p.no || p.no === edit.no) && !edit.ids.includes(p.id)
    && words.every((w) => p.name.toLowerCase().includes(w) || String(p.emp ?? '').toLowerCase().startsWith(w))).slice(0, 8) : [];
  const taken = words.length && !full && !hits.length ? A.people.find((p) => p.no && p.no !== edit.no && words.every((w) => p.name.toLowerCase().includes(w) || String(p.emp ?? '').toLowerCase() === w)) : null;
  $('editHits').replaceChildren(...hits.map((p) => el('button', { className: 'hit', onclick: () => { edit.ids.push(p.id); $('editFind').value = ''; drawEditor(); if (edit.ids.length < 3) $('editFind').focus(); } },
    el('b', { textContent: p.name }), el('span', { textContent: `${p.emp ? `${p.emp} · ` : ''}${p.desig}, ${p.dept}${p.loc ? `, ${p.loc}` : ''} · ${BAND[p.senior].slice(0, 8)}${p.gender ? ` · ${{ M: 'Man', F: 'Woman' }[p.gender]}` : ''}` }))));
  $('editNote').textContent = taken ? `${taken.name} is already in Group ${taken.no}. Remove them from that group first.` : words.length && !full && !hits.length ? 'Nobody free matches.' : '';
  $('editSave').disabled = !full;
}
$('editFind').oninput = () => drawEditor();
$('addGroup').onclick = () => startEdit(null);
$('editCancel').onclick = () => { edit = null; $('editor').hidden = true; };
$('editSave').onclick = async () => {
  const body = { no: edit.no, members: edit.ids };
  let out = await tell(call('group', body));
  if (out?.warn) { if (!confirm(`${out.warn} Save it anyway?`)) return; out = await tell(call('group', { ...body, force: true })); }
  if (!out?.saved) return;
  toast(`Group ${out.saved} saved.`);
  edit = null; $('editor').hidden = true;
};

// ---------- employee list ----------
const HEADS = {
  dob: /birth|\bdob\b/i,
  age: /\bage\b/i,
  gender: /gender|\bsex\b/i,
  emp: /(emp|staff|personnel|pers)\w*[\s._-]*(id|code|no|num)|^\s*(id|code|sap id|user id)\s*$/i, // never "Sr No"
  cat: /categor/i,
  email: /e-?mail/i,
  mobile: /mobile|phone|contact (no|num)|cell/i,
  bu: /business\s*unit|\bbu\b|division/i,
  loc: /location|branch|office\b|city/i,
  dept: /function|dep(artmen)?t|team|vertical/i, // Current Function
  desig: /desig|title|grade|level|band|position/i, // Job Level
  name: /name/i,
};
function toPeople(rows) {
  const at = rows.findIndex((r) => r.some((c) => HEADS.name.test(c)) && r.some((c) => HEADS.dept.test(c) || HEADS.desig.test(c)));
  if (at < 0) throw new Error('Could not find the headings. The first row needs Full Name, Current Function and Job Level.');
  const cols = {};
  const used = new Set();
  // "Department Name" must count as department, so name is matched last.
  for (const k of ['email', 'mobile', 'dob', 'age', 'gender', 'cat', 'bu', 'loc', 'dept', 'desig', 'name', 'emp']) {
    const ok = (strict) => rows[at].findIndex((c, i) => !used.has(i) && HEADS[k].test(c) && (!strict || !/manager|report|supervisor/i.test(c)));
    cols[k] = ok(true);
    if (cols[k] >= 0) used.add(cols[k]);
  }
  for (const [k, word] of [['name', 'Full Name'], ['dept', 'Current Function'], ['desig', 'Job Level']]) if (cols[k] < 0) throw new Error(`Could not find the ${word} column.`);
  return rows.slice(at + 1).filter((r) => String(r[cols.name] ?? '').trim())
    .map((r) => Object.fromEntries(Object.entries(cols).map(([k, i]) => [k, i < 0 ? '' : String(r[i] ?? '').trim()])))
    .map(({ dob, age, gender, ...p }) => ({ ...p, age: ageOf(age, dob), gender: /^(m|male|man)$/i.test(gender) ? 'M' : /^(f|female|woman)$/i.test(gender) ? 'F' : null }));
}
// "34", "26-35", "26 to 35" and "46 and above" all work. Age is as on 31 December 2026: a date of birth is turned into that age here, and goes no further.
function ageOf(age, dob) {
  const n = Number(age.match(/\d+/)?.[0] ?? NaN);
  if (/(below|under|less|<|up ?to)/i.test(age) && n <= 26) return 0;
  if (n >= 0 && n < 100) return ageGroup(/(>|above|over|more than)\s*\d/i.test(age) ? n + 1 : n);
  const day = toDay(dob);
  return day === null ? null : ageGroup(2026 - new Date(day * 864e5).getUTCFullYear()); // by 31 December everyone has had that year's birthday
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
    const women = pending.filter((p) => p.gender === 'F').length;
    $('preview').textContent = `Found ${pending.length} people, ${pending.some((p) => p.bu) ? count('bu') : 'no'} business units, ${count('dept')} functions, ${count('desig')} job levels, ${pending.some((p) => p.loc) ? count('loc') : 'no'} office locations. First one: ${eg.name}, ${eg.desig}, ${eg.dept}. Mobile number found for ${pending.filter((p) => p.mobile).length}, email for ${pending.filter((p) => p.email).length}: these are kept for sign-in checks only and are never shown. Age band found for ${pending.filter((p) => p.age !== null).length}, gender for ${pending.filter((p) => p.gender).length} (${women} women).${pending.some((p) => p.cat) ? ' Cohorts are taken from the Category column.' : ''}${women ? ' Groups will need at least one woman while women in the cohort are free.' : ''}`;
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
  if (!stepRows) return;
  const out = { stepPeople: 0, saved: 0, unknown: [], bad: [] };
  for (let i = 0; i < stepRows.length; i += 500) { // in parts, so a sheet for thousands of people goes through
    $('stepPreview').textContent = `Loading… ${Math.min(i + 500, stepRows.length)} of ${stepRows.length} people`;
    const part = await tell(call('steps', { rows: stepRows.slice(i, i + 500), more: i + 500 < stepRows.length })); if (!part) return;
    out.stepPeople += part.stepPeople; out.saved += part.saved; out.unknown.push(...part.unknown); out.bad.push(...part.bad);
  }
  stepRows = null; $('stepLoad').disabled = true; $('stepFile').value = '';
  const some = (l) => l.slice(0, 8).join(', ') + (l.length > 8 ? ` and ${l.length - 8} more` : '');
  $('stepPreview').textContent = [out.stepPeople ? `Steps loaded for ${out.stepPeople} people. ${out.saved} numbers are new or changed. At most ${CAP.toLocaleString('en-IN')} steps a day count for each person; the number you loaded is kept as it is.` : 'No steps could be matched to your employee list. Check the Employee IDs and the dates.',
    out.unknown.length && `Not on the employee list, so skipped: ${some(out.unknown)}.`,
    out.bad.length && `Skipped numbers that are not valid steps (0 to 1,50,000 a day) for: ${some(out.bad)}.`].filter(Boolean).join(' ');
};
$('noSteps').onclick = () => { if (prompt('This deletes everyone\'s steps and cannot be undone. Type DELETE to go ahead.') === 'DELETE') tell(call('nosteps').then(() => toast('All steps deleted.'))); };
$('sheet').onclick = async () => {
  const out = await tell(call('sheet')); if (!out) return;
  const have = new Map(out.cells.map(([person, day, n]) => [`${person}:${day}`, n])); const days = Array.from({ length: LENGTH }, (_, i) => START + i);
  save([{ name: 'Steps', rows: [['Employee ID', 'Name', 'Function', 'Group', ...days.map(dayName)],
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
  // The file's Category column decides VP and above or below VP, one answer for each designation.
  const votes = {};
  for (const p of pending) if (p.cat) { votes[p.desig] ??= [0, 0]; votes[p.desig][/above/i.test(p.cat) && !/below/i.test(p.cat) ? 1 : 0]++; }
  const cats = Object.fromEntries(Object.entries(votes).map(([d, [low, high]]) => [d, high > low]));
  const out = await tell(call('roster', { people: pending.map(({ cat, ...p }) => p), cats }));
  if (!out) return;
  pending = null; $('load').disabled = true; $('paste').value = ''; $('file').value = '';
  $('preview').textContent = [`${out.loaded} people loaded.`,
    out.repeats.length && `Skipped as exact repeats: ${out.repeats.join(', ')}. If these are different people, add an Employee ID column and load again.`,
    out.kept.length && `Not in the new list but kept because they are in a group: ${out.kept.join(', ')}.`,
    out.shared?.[0] && `${out.shared[0]} mobile numbers are shared by more than one person, so those people cannot sign in by mobile number.`,
    out.shared?.[1] && `${out.shared[1]} email addresses are shared by more than one person, so those people cannot sign in by email.`].filter(Boolean).join(' ');
};

// ---------- actions ----------
$('excel').onclick = async () => {
  if (!(await tell(call('state')))) return;
  const when = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const four = (p) => [p?.name ?? '', p?.emp ?? '', p?.dept ?? '', p?.desig ?? ''];
  const office = (p) => [p?.bu ?? '', p?.loc ?? ''];
  const heads = [1, 2, 3].flatMap((n) => [`Member ${n}`, `Employee ID ${n}`, `Function ${n}`, `Job level ${n}`]);
  const list = teams();
  const avg = (n) => (A.days ? Math.round(n / A.days) : 0);
  const more = (p) => [BAND[p.senior], p.age === null ? '' : AGES[p.age], { M: 'Male', F: 'Female' }[p.gender] ?? '', p.total ?? 0, avg(p.total ?? 0)];
  const extra = ['Cohort', 'Age group', 'Gender', 'Total steps', 'Average per day'];
  const sums = list.map((g) => ({ g, n: g.who.reduce((t, p) => t + (p.total ?? 0), 0) })).sort((a, b) => b.n - a.n);
  save([
    { name: 'Group ranking', rows: [['Rank', 'Group', 'Cohort', 'Total steps', 'Average per day', 'Members'], ...sums.map(({ g, n }) => [1 + sums.filter((x) => x.n > n).length, g.no, category(g), n, avg(n), g.who.map((p) => p.name).join(', ')])] },
    { name: 'Groups', rows: [['Group', 'Cohort', ...heads, 'Formed on (IST)'], ...list.map((g) => [g.no, category(g), ...[0, 1, 2].flatMap((i) => four(g.who[i])), when(g.at)])] },
    { name: 'Members', rows: [['Group', 'Name', 'Employee ID', 'Function', 'Job level', 'Business unit', 'Office location', ...extra, 'Formed the group'], ...list.flatMap((g) => g.who.map((p, i) => [g.no, ...four(p), ...office(p), ...more(p), i ? '' : 'Yes']))] },
    { name: 'Not in a group', rows: [['Name', 'Employee ID', 'Function', 'Job level', 'Business unit', 'Office location', 'Cohort', 'Gender'], ...A.people.filter((p) => !p.no).map((p) => [...four(p), ...office(p), BAND[p.senior], { M: 'Male', F: 'Female' }[p.gender] ?? ''])] },
  ], 'You Matter 2027 Step Challenge groups');
};
$('tryForm').onsubmit = async (e) => {
  e.preventDefault();
  const out = await tell(call('signin', { emp: $('tryEmp').value.trim() }));
  if (out) window.open(out.link, '_blank', 'noopener');
};
$('toggle').onclick = () => tell(call('open', { open: !A.open }));
$('copy').onclick = () => navigator.clipboard.writeText($('link').textContent).then(() => toast('Link copied.'), () => toast('Could not copy. Select the link and copy it.', true));
$('reset').onclick = () => { if (prompt(`This deletes all ${A.groups.length} groups and cannot be undone. Type DELETE to go ahead.`) === 'DELETE') tell(call('reset').then(() => toast('All groups deleted.'))); };

async function open() {
  try { await call('state'); sessionStorage.setItem('osc-admin', key); } catch (e) { sessionStorage.removeItem('osc-admin'); toast(e.message, true); }
}
$('enter').onsubmit = (e) => { e.preventDefault(); key = $('pass').value.trim(); open(); };
if (key) open();
// A light check every 10 seconds; the whole list is fetched again only when something has changed.
let pulse = '';
setInterval(async () => {
  if (!A || document.hidden) return;
  try { const p = await call('pulse'); if (pulse && p.pulse !== pulse) await call('state'); pulse = p.pulse; } catch { /* next time */ }
}, 10000);
