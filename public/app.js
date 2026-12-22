import { bySeniority } from './rank.js';
import { AGES, CAP, FORM_END, FORM_START, START, STREAMS } from './days.js';
import { burst, fly, stage } from './fx.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const KEY = location.pathname.split('/')[2];

let CID;
try { CID = localStorage.getItem('osc-id'); } catch { /* private mode */ }
if (!CID) {
  CID = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem('osc-id', CID); } catch { /* private mode */ }
}

// Opened from the YouMatter app: the sign-in arrives after the # in the address, is kept on this device, and is taken out of the address.
let ME = '';
try {
  const got = location.hash.match(/^#s=([\w.]+)$/);
  if (got) { localStorage.setItem('osc-me', got[1]); history.replaceState(null, '', location.pathname); }
  ME = localStorage.getItem('osc-me') || '';
} catch { ME = location.hash.match(/^#s=([\w.]+)$/)?.[1] ?? ''; }

let people = new Map();
let S = null;            // latest live state
let roster = null;       // roster version the names belong to
let band = null;         // 1 = VP and above, 0 = below VP
const F = { sex: null, age: null, bu: null, dept: null, loc: null, desig: null }; // the six filters; null = all
let q = '';              // typed part of a name
let openF = null;        // the filter whose choices are showing
let shown = 60;          // names on screen
let needW = false;       // every group needs at least one woman
let picking = false;
let busy = false;
let expectClear = false; // our own picks are about to disappear on purpose

// ---------- talking to the server ----------
async function call(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-key': KEY, 'x-client': CID, ...(ME && { 'x-me': ME }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const out = await res.json();
  if (out.signin) { $('signin').hidden = false; $('start').hidden = true; $('counts').textContent = ''; }
  if (out.state) apply(out.state);
  if (!res.ok) throw Object.assign(new Error(out.error), { told: true });
  return out;
}
async function act(body) {
  if (busy) return null;
  busy = true;
  try { return await call('/api/act', body); } catch (e) { toast(e.told ? e.message : 'No connection. Please try again.', true); return null; } finally { busy = false; }
}

let loading = null;
async function loadPeople() {
  loading ||= call('/api/people').finally(() => { loading = null; });
  const out = await loading;
  people = new Map(out.people.map(([id, name, d, g, l, sex, age, senior, u, emp]) => [id, { id, name, dept: out.depts[d], desig: out.desigs[g], loc: out.locs[l], bu: out.bus?.[u] ?? '', emp: String(emp ?? ''), sex, age, senior, low: name.toLowerCase(), eid: String(emp ?? '').toLowerCase() }]));
  roster = out.roster; needW = !!out.woman;
  for (const k in F) if (F[k] !== null && !inBand().some((p) => p[k] === F[k])) F[k] = null;
  drawFilters(); drawNames(); paint(); loadCard();
}
// Steps are fetched again only when new ones are loaded or the groups change.
let every = null;    // the whole challenge, plus .streams with the same for each stream
const ALL = STREAMS.length;
let stream = ALL;    // 0 or 1 for one stream, or ALL for both: everything below the buttons follows this
let scores = null;   // { days, totals: { personId: steps } } for the chosen stream; null while it has no steps
const streamName = () => (stream === ALL ? 'All Streams' : `Stream ${stream + 1}`);
function choose(k) {
  stream = k;
  const set = k === ALL ? every : every?.streams?.[k];
  scores = set?.days ? set : null;
  [...$('miles').children].forEach((b, i) => { b.disabled = !every; b.classList.toggle('on', !!every && i === k); b.setAttribute('aria-pressed', !!every && i === k); b.onclick = () => { if (stream !== i) choose(i); }; });
  if (every) light(-1);
  paint(); loadCard();
}
let scoresFor = '';
async function loadScores() {
  const key = S.steps ? String(S.steps) : '';
  if (key === scoresFor) return;
  scoresFor = key;
  try {
    const raw = key ? await call('/api/scores') : null;
    const set = (x) => ({ days: x.days, totals: Object.fromEntries(raw.ids.map((id, i) => [id, x.t[i]])) });
    every = raw && { ...set(raw.all), streams: raw.streams.map(set) };
  } catch { scoresFor = ''; return; }
  choose(stream);
}
function apply(next) {
  if (next.reload) { refresh(); return; }
  if (next.delta) { // only what changed since the last update
    if (!S) { refresh(); return; }
    if (next.v <= S.v) return;
    const gone = new Set(next.gr); const freed = new Set(next.hr);
    next = { v: next.v, open: next.open, roster: next.roster, steps: next.steps, mine: S.mine, me: S.me, myGroups: S.myGroups.filter((n) => !gone.has(n)),
      groups: next.ga.length || gone.size ? [...S.groups.filter((g) => !gone.has(g[0])), ...next.ga] : S.groups,
      held: [...S.held.filter((id) => !freed.has(id)), ...next.ha.filter((id) => !S.mine.includes(id))] };
  }
  if (S && next.v < S.v) return; // an older update arriving late
  const lost = S && picking && !expectClear && picks(S).length && !picks(next).length;
  const was = S && myGroup();
  S = next;
  const now = myGroup();
  if (now && !was && picking) { show(false); toast(`You are in Group ${now[0]}.`); }
  if (S.roster !== roster) loadPeople().catch(() => setTimeout(() => apply(S), 3000));
  loadScores();
  if (!S.open && picking) show(false);
  if (lost && S.open) toast('Your picks were released after 5 minutes. Please choose again.', true);
  paint();
}

// Live connection, with a slow refresh as backup for office networks that block it.
let ws;
let wait = 1000;
// The netlify.app address cannot carry live connections, so those go straight to the app behind it.
const LIVE = location.hostname.endsWith('.netlify.app') ? 'wss://step-challenge-teams.xploreai-timepad.workers.dev' : location.origin.replace(/^http/, 'ws');
let lastHeard = 0;
function connect() {
  if (ws && ws.readyState < 2) return;
  ws = new WebSocket(`${LIVE}/api/live?k=${encodeURIComponent(KEY)}&c=${CID}${ME ? `&m=${ME}` : ''}`);
  ws.onopen = () => { wait = 1000; lastHeard = Date.now(); };
  ws.onmessage = (e) => { lastHeard = Date.now(); if (e.data !== 'pong') apply(JSON.parse(e.data)); };
  ws.onclose = () => { setTimeout(connect, wait + Math.random() * 1000); wait = Math.min(wait * 2, 30000); };
}
const refresh = () => call('/api/state').then(apply).catch(() => {});
setInterval(() => {
  if (document.hidden) return;
  if (ws?.readyState === 1) {
    if (Date.now() - lastHeard > 70000) ws.close(); else ws.send('ping');
  }
}, 25000);
setInterval(() => { if (!document.hidden && ws?.readyState !== 1) refresh(); }, 8000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { connect(); refresh(); } });

// ---------- drawing ----------
let toastTimer;
function toast(text, bad = false) {
  const t = $('toast');
  t.textContent = text; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}
const chip = (label, on, click) => {
  const b = el('button', { className: 'pick', onclick: click }, label, el('small'));
  b.setAttribute('aria-pressed', on);
  return b;
};
// Signed in through YouMatter: S.me is this person. Their own picks are the places after the first.
const picks = (s) => s.mine.filter((id) => id && id !== s.me);
const myGroup = () => (S?.me ? S.groups.find((g) => g.slice(1).includes(S.me)) : undefined);
const isMine = (no) => S.myGroups.includes(no) || myGroup()?.[0] === no;
const inBand = () => [...people.values()].filter((p) => p.senior === band);
const FILTERS = [
  ['sex', 'Gender', (v) => ['', 'Women', 'Men'][v], (a, b) => a - b],
  ['age', 'Age band', (v) => AGES[v], (a, b) => a - b],
  ['bu', 'Business unit', (v) => v, (a, b) => a.localeCompare(b)],
  ['dept', 'Current function', (v) => v, (a, b) => a.localeCompare(b)],
  ['loc', 'Office location', (v) => v, (a, b) => /^corporate office/i.test(b) - /^corporate office/i.test(a) || a.localeCompare(b)], // Corporate Office first
  ['desig', 'Job level', (v) => v, bySeniority],
];
// People in the chosen category who pass every filter, optionally leaving one filter out
const match = (skip) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return inBand().filter((p) => FILTERS.every(([k]) => k === skip || F[k] === null || p[k] === F[k]) && words.every((w) => p.low.includes(w) || (p.eid && p.eid.startsWith(w))));
};
const again = () => { shown = 60; drawFilters(); drawNames(); paint(); };
function drawFilters() {
  $('bands').replaceChildren(...[[1, 'Cohort 1', 'VP & above'], [0, 'Cohort 2', 'AVP & below']].map(([v, label, who]) => {
    const b = chip(label, v === band, () => { band = v; for (const k in F) F[k] = null; q = $('q').value = ''; openF = null; again(); });
    b.dataset.b = v; b.dataset.who = who; return b;
  }));
  $('filterBox').hidden = $('nameBox').hidden = band === null;
  if (band === null) return;
  $('tabs').replaceChildren(...FILTERS.map(([k, label, show]) => {
    const b = el('button', { className: `pick${F[k] === null ? '' : ' set'}`, onclick: () => { openF = openF === k ? null : k; $('optq').value = ''; drawFilters(); paint(); if (openF) $('opts').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } },
      el('span', { textContent: label }), el('b', { textContent: F[k] === null ? 'All' : show(F[k]) }));
    b.setAttribute('aria-expanded', openF === k);
    return b;
  }));
  drawOpts();
}
// The choices for the open filter, each with how many people are still free
function drawOpts() {
  $('opts').hidden = !openF;
  if (!openF) return;
  const [k, label, show, order] = FILTERS.find((f) => f[0] === openF);
  const taken = new Set(S.groups.flatMap((g) => g.slice(1)));
  const free = new Map(); const all = match(k);
  for (const p of all) { if (p[k] === '' || p[k] < 0 || (k === 'sex' && !p[k])) continue; free.set(p[k], (free.get(p[k]) ?? 0) + (taken.has(p.id) ? 0 : 1)); }
  const values = [...free.keys()].sort(order);
  $('optq').hidden = values.length < 20;
  $('optq').placeholder = `Type to shorten this list of ${values.length}`;
  const words = $('optq').value.toLowerCase().split(/\s+/).filter(Boolean);
  const choose1 = (v) => { F[k] = v; openF = null; again(); $('nameBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  const all1 = chip('All', F[k] === null, () => choose1(null)); all1.lastChild.textContent = all.filter((p) => !taken.has(p.id)).length;
  $('optRow').replaceChildren(all1, ...values.filter((v) => words.every((w) => String(show(v)).toLowerCase().includes(w))).map((v) => {
    const b = chip(show(v), v === F[k], () => choose1(v)); b.lastChild.textContent = free.get(v); return b;
  }));
  $('optRow').setAttribute('aria-label', label);
}
$('optq').oninput = drawOpts;
let typing;
$('q').oninput = () => { clearTimeout(typing); typing = setTimeout(() => { q = $('q').value.trim(); shown = 60; drawFilters(); drawNames(); paint(); }, 180); };
$('more').onclick = () => { shown += 60; drawNames(false); paint(); };
function drawNames(fresh = true) {
  const list = band === null ? [] : match();
  const some = list.slice(0, shown);
  $('names').replaceChildren(...some.map((p, i) => {
    const b = el('button', { onclick: () => tap(p.id) }, el('b', { textContent: p.name }), el('span'));
    b.dataset.id = p.id; b.style.setProperty('--n', i); return b;
  }));
  $('more').hidden = list.length <= shown;
  $('nameNote').textContent = !list.length ? 'Nobody matches. Change a filter, or the name or employee ID you typed.'
    : list.length > shown ? `${num(list.length)} people match. Showing the first ${shown}: type a name or employee ID, or use the filters, to find someone faster.`
    : `${num(list.length)} ${list.length === 1 ? 'person matches' : 'people match'}.`;
  if (fresh) { $('names').classList.remove('in'); void $('names').offsetWidth; $('names').classList.add('in'); }
}
const card = (g, own) => {
  const c = el('div', { className: own ? 'group own' : 'group' }, el('h3', { textContent: `Group ${g[0]}` }));
  c.append(el('ul', {}, ...g.slice(1).map((id) => {
    const p = people.get(id);
    return el('li', {}, p?.name ?? '…', ' ', el('span', { textContent: p ? where(p) : '' }));
  })));
  if (own && S.open && S.myGroups.includes(g[0])) c.append(el('button', { className: 'plain', textContent: 'Undo this group', onclick: (e) => undo(g[0], e.currentTarget) }));
  return c;
};
const num = (n) => Math.round(n).toLocaleString('en-IN');
const where = (p) => [p.desig, p.dept, p.loc].filter(Boolean).join(', ');
let groupsShown = 30;
$('moreGroups').onclick = () => { groupsShown += 30; drawnGroups = ''; paint(); };
const perDay = (n) => (scores?.days ? n / scores.days : 0);
// Numbers run up to their value the first time they appear.
function countUp(node, to) {
  node.textContent = num(to);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return node;
  const t0 = performance.now();
  requestAnimationFrame(function f(t) { const k = Math.min(1, (t - t0) / 1100); node.textContent = num(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); });
  return node;
}
// Equal totals share a rank.
function ranked() {
  const list = S.groups.map(([no, ...ids]) => ({ no, ids, total: ids.reduce((n, id) => n + (scores?.totals[id] ?? 0), 0) }));
  if (!scores) return list.reverse();
  list.sort((a, b) => b.total - a.total || a.no - b.no);
  list.forEach((g, i) => { g.rank = i && list[i - 1].total === g.total ? list[i - 1].rank : i + 1; });
  return list;
}
let drawnScores = null;
const opened = new Set();
function drawBoard(fresh) {
  const list = ranked();
  const top = Math.max(1, ...list.map((g) => g.total));
  const run = scores && scores !== drawnScores; drawnScores = scores;
  const figure = (n) => (scores ? (run ? countUp(el('b'), n) : el('b', { textContent: num(n) })) : el('b', { textContent: '–' }));
  const date = (d) => new Date(d * 864e5).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  const from = STREAMS[stream]?.[0] ?? START;
  $('boardTitle').textContent = every ? `Group dashboard: ${streamName()}` : 'Group dashboard';
  $('boardNote').textContent = scores ? `Steps counted from ${date(from)} to ${date(from + scores.days - 1)}. At most ${num(CAP)} steps a day count for each person. Tap a group to see each person.`
    : every ? `${streamName()} has no steps yet. It starts on ${date(from)}.` : 'Tap a group to see its members. Steps appear here once the challenge is under way.';
  // The best 30, then more on request. Groups formed on this device are always in view.
  $('moreGroups').hidden = list.length <= groupsShown;
  $('board').replaceChildren(...list.filter((g, i) => i < groupsShown || isMine(g.no)).map((g) => {
    const head = el('summary', {},
      el('span', { className: `rank r${g.rank ?? ''}`, textContent: g.rank ?? '–' }),
      el('span', { className: 'gname', textContent: `Group ${g.no}` }),
      figure(g.total), figure(perDay(g.total)));
    head.style.setProperty('--w', scores ? g.total / top : 0);
    const people3 = g.ids.map((id) => {
      const p = people.get(id); const n = scores?.totals[id] ?? 0;
      const who = el('span', { className: 'who' }, p?.name ?? '…', el('small', { textContent: p ? where(p) : '' }));
      const row = el('div', { className: 'mrow' }, who, el('b', { textContent: scores ? num(n) : '–' }), el('b', { textContent: scores ? num(perDay(n)) : '–' }));
      return row;
    });
    const box = el('details', { className: isMine(g.no) ? 'own' : '', open: opened.has(g.no) }, head,
      el('div', { className: 'members' }, el('div', { className: 'mrow head' }, el('span', { textContent: 'Person' }), el('span', { textContent: 'Total steps' }), el('span', { textContent: 'Average per day' })), ...people3));
    box.ontoggle = () => { box.open ? opened.add(g.no) : opened.delete(g.no); };
    return fresh(g, box);
  }));
}

// ---------- score card, for the one sample person the organiser has chosen ----------
async function loadCard() {
  let r = null; const asked = scores;
  try { r = scores && await call(stream === ALL ? '/api/sample' : `/api/sample?stream=${stream}`); } catch { /* no connection: leave it out */ }
  if (asked !== scores) return; // another stream was chosen meanwhile
  $('cardBox').hidden = !r;
  if (r) drawCard(r);
}
// Everyone in one category, best first, with the card's person marked.
function showList(x, id) {
  if (!x.list) { loadCard(); toast('Updating the names. Please tap again in a moment.'); return; }
  const team = new Map(S.groups.flatMap((g) => g.slice(1).map((p) => [p, g[0]])));
  $('listTitle').textContent = `${streamName()}, ${x.label}: ${num(x.of)} people${x.of > 100 ? ', top 100' : ''}`;
  $('listRows').replaceChildren(...x.list.map(([p, total, rank], i) => {
    const row = el('li', { className: p === id ? 'lrow you' : 'lrow' }, el('span', { className: `rank r${rank}`, textContent: rank }),
      el('span', { className: 'who' }, people.get(p)?.name ?? '…', el('small', { textContent: `Group ${team.get(p) ?? '–'}` })),
      el('b', { textContent: num(total) }), el('b', { textContent: num(perDay(total)) }));
    row.style.setProperty('--n', i);
    return row;
  }));
  $('listBox').showModal();
  $('listBox').scrollTop = 0;
}
$('listClose').onclick = () => $('listBox').close();
$('listBox').onclick = (e) => { if (e.target === $('listBox')) $('listBox').close(); }; // a tap outside closes it
function tile(x, mine, id) {
  const t = el('button', { className: 'tile', onclick: () => showList(x, id) }, el('span', { className: 'tname', textContent: x.label }),
    el('span', { className: 'big' }, countUp(el('b'), x.rank), ` of ${x.of}`),
    el('span', { className: 'bar' }, el('i')),
    el('span', { className: 'soft', textContent: x.rank === 1 ? `${num(x.top)} is the top score` : `Top score: ${num(x.top)}` }));
  t.querySelector('i').style.setProperty('--w', x.top ? mine / x.top : 0);
  return t;
}
function drawCard(r) {
  const list = ranked(); const g = list.find((x) => x.ids.includes(r.id)); if (!g) return;
  $('cardTitle').textContent = `Score card: ${people.get(r.id)?.name ?? ''}, ${streamName()}`;
  const stat = (label, value, of) => el('div', {}, el('span', { textContent: label }), el('p', { className: 'big' }, countUp(el('b'), value), of ? ` of ${of}` : ''));
  $('card').replaceChildren(
    el('div', { className: 'stats group3' }, stat(`Group ${g.no} rank`, g.rank, list.length), stat('Group steps', g.total), stat('Group average per day', perDay(g.total))),
    el('div', { className: 'stats' }, stat('Total steps', r.total), stat('Average per day', r.days ? r.total / r.days : 0)),
    el('h3', { className: 'sub', textContent: 'Individual ranks' }),
    el('div', { className: 'tiles' }, ...[r.all, r.age, r.sex, r.both].filter(Boolean).map((x) => tile(x, r.total, r.id))),
  );
}

let drawnGroups = '';
let known = null; // groups already on screen
function paint() {
  if (!S || !people.size) {
    if (S && roster === S.roster) $('counts').textContent = 'The list of names has not been added yet.';
    $('start').disabled = true;
    return;
  }
  const team = new Map(S.groups.flatMap((g) => g.slice(1).map((id) => [id, g[0]])));
  const held = new Set(S.held);
  const n = S.groups.length;
  const me = people.get(S.me); const mine = myGroup();
  $('closed').hidden = !!S.open;
  $('start').disabled = !S.open;
  $('start').hidden = !!mine || !$('signin').hidden;
  const mates = mine?.slice(1).filter((id) => id !== S.me).map((id) => people.get(id)?.name ?? '…').join(' and ');
  $('how').textContent = mine ? `${me?.name.split(' ')[0] ?? 'Welcome'}, you are in Group ${mine[0]} with ${mates}.`
    : `${me ? `Welcome, ${me.name.split(' ')[0]}. ` : ''}Form a group of three: you and two colleagues from your cohort, in any function${needW ? ', with at least one woman in the group' : ''}.`;
  $('ownTitle').textContent = S.me ? 'Your group' : 'Formed on this device';
  $('counts').textContent = `${n} ${n === 1 ? 'group' : 'groups'} formed. ${people.size - team.size} of ${people.size} people still free.`;

  const sig = JSON.stringify([S.groups.length, S.groups.at(-1)?.[0], S.myGroups, mine?.[0], S.open, roster, every && scoresFor, stream]);
  if (sig !== drawnGroups) {
    drawnGroups = sig;
    const fresh = (g, c) => { if (known && !known.has(g[0])) c.classList.add('new'); return c; };
    const own = S.groups.filter((g) => isMine(g[0]));
    $('ownBox').hidden = !own.length || !!every; $('own').replaceChildren(...own.map((g) => fresh(g, card(g, true))));
    $('allBox').hidden = !S.groups.length; drawBoard(fresh);
    known = new Set(S.groups.map((g) => g[0]));
    if (picking) drawOpts();
  }

  // How many are still free, per button
  const anyFree = [...people.values()].filter((p) => !team.has(p.id));
  const locked = people.get(S.mine.find(Boolean))?.senior; // set by the first pick
  for (const b of $('bands').children) {
    const v = Number(b.dataset.b);
    b.lastChild.textContent = `${b.dataset.who} · ${anyFree.filter((p) => p.senior === v).length} free`;
    b.disabled = locked !== undefined && locked !== v;
  }
  // One woman in every group: once two are picked without one, only women can take the last place.
  const picked = S.mine.filter(Boolean);
  const woman = picked.some((id) => people.get(id)?.sex === 1);
  // When every woman of the cohort is in a group, the rest may form all-men groups.
  const cohort = people.get(picked[0])?.senior ?? band;
  const must = needW && anyFree.some((p) => p.sex === 1 && p.senior === cohort);
  const womanOnly = must && !woman && picked.length === 2;
  $('rule').hidden = !needW || (!picked.length && must) || cohort === null;
  $('rule').className = woman || !must ? 'ok' : '';
  $('rule').textContent = woman ? 'One woman in the group ✓' : !must ? `All women in Cohort ${cohort ? 1 : 2} are in a group, so an all-men group is allowed.`
    : womanOnly ? 'Each group needs at least one woman. Pick a woman for the last place.' : 'Each group needs at least one woman.';

  for (const b of $('names').children) {
    const id = Number(b.dataset.id);
    const p = people.get(id);
    const [cls, note] = team.has(id) ? ['taken', `In Group ${team.get(id)}`]
      : id === S.me ? ['mine you', 'You ✓']
      : S.mine.includes(id) ? ['mine', 'Your pick ✓']
      : held.has(id) ? ['held', 'Being picked now'] : womanOnly && p?.sex !== 1 ? ['no', 'Your group needs a woman'] : ['', p ? [p.emp && `ID ${p.emp}`, where(p)].filter(Boolean).join(' · ') : ''];
    b.className = `person ${cls}`;
    b.disabled = cls === 'taken' || cls === 'held' || cls === 'no' || id === S.me;
    b.setAttribute('aria-pressed', cls.startsWith('mine'));
    if (b.lastChild.textContent !== note) b.lastChild.textContent = note;
  }

  const next = S.mine.indexOf(null);
  const ask = band === null ? 'Choose your cohort' : ['Tap your own name', 'Tap your first teammate', 'Tap your second teammate'][next] ?? 'All three chosen. Confirm your group.';
  if ($('ask').textContent !== ask) { $('ask').textContent = ask; $('ask').classList.remove('swap'); void $('ask').offsetWidth; $('ask').classList.add('swap'); }
  const focused = [...$('slots').children].indexOf(document.activeElement);
  $('slots').replaceChildren(...S.mine.map((id, i) => {
    const fixed = id && id === S.me; // signed in: your own place cannot be given away
    const b = el('button', { className: `slot ${id ? 'full' : i === next ? 'next' : ''}`, disabled: !id || fixed, onclick: () => act({ do: 'drop', id }) },
      el('span', { textContent: `${i ? `Teammate ${i}` : 'You'}${id && !fixed ? ' ✕' : ''}` }),
      el('b', { textContent: id ? people.get(id)?.name ?? '…' : '–' }));
    if (id && !fixed) b.setAttribute('aria-label', `Remove ${people.get(id)?.name ?? ''}`);
    return b;
  }));
  if (focused >= 0) $('slots').children[focused].focus();
  $('form').disabled = next >= 0 || (must && !woman);
}

// ---------- taps ----------
function tap(id) {
  if (id === S.me) return null;
  if (S.mine.includes(id)) return act({ do: 'drop', id });
  const slot = S.mine.indexOf(null);
  if (slot < 0) return toast('You already have three. Remove one first.', true);
  const from = document.querySelector(`#names [data-id="${id}"]`)?.getBoundingClientRect();
  return act({ do: 'pick', id, slot }).then((ok) => {
    if (!ok) return;
    const box = $('slots').children[slot];
    fly(from, box.getBoundingClientRect());
    box.classList.add('pop');
  });
}
function show(on) {
  picking = on;
  $('home').hidden = on; $('picker').hidden = !on;
  scrollTo(0, 0);
  scene.redraw();
}
$('start').onclick = () => { band = people.get(S.mine.find(Boolean))?.senior ?? null; for (const k in F) F[k] = null; q = $('q').value = ''; openF = null; shown = 60; drawFilters(); drawNames(); show(true); paint(); };
$('back').onclick = async () => {
  if (picks(S).length) { expectClear = true; await act({ do: 'clear' }); expectClear = false; }
  show(false);
};
$('form').onclick = async () => {
  expectClear = true;
  const out = await act({ do: 'form' });
  expectClear = false;
  if (!out) return;
  show(false);
  const names = out.state.groups.find((g) => g[0] === out.formed).slice(1).map((id) => people.get(id)?.name ?? '');
  $('partyNo').textContent = `Group ${out.formed}`;
  $('partyNames').replaceChildren(...names.map((n) => el('li', { textContent: n })));
  $('party').showModal();
  burst(document.querySelector('#party canvas'));
};
// Second tap confirms. Pop-up questions are blocked inside some apps' browsers.
async function undo(no, b) {
  if (!b.dataset.sure) {
    b.dataset.sure = 1; b.textContent = 'Tap again to undo';
    setTimeout(() => { delete b.dataset.sure; b.textContent = 'Undo this group'; }, 4000);
    return;
  }
  if (await act({ do: 'undo', no })) toast(`Group ${no} undone. All three are free again.`);
}

$('partyOk').onclick = () => $('party').close();

// ---------- where we are in the challenge (India time) ----------
function today() {
  const day = Math.floor((Date.now() + 5.5 * 36e5) / 864e5);
  const left = START - day;
  const now = STREAMS.findIndex(([d, n]) => day >= d && day < d + n);
  if (S?.open && Date.now() >= FORM_END && !today.asked) { today.asked = true; refresh(); } // group forming has just closed
  $('when').textContent = day < FORM_START ? 'Form groups 1 to 10 January · Steps count from 11 January'
    : left > 1 ? `Form your group by 10 January · ${left} days left` : left === 1 ? 'Last day to form your group · Steps count from tomorrow' : now >= 0 ? `Stream ${now + 1}, day ${day - STREAMS[now][0] + 1} of ${STREAMS[now][1]}` : 'Challenge complete';
}
today(); setInterval(today, 60000);

// The opening plays each time the link is opened. A tap, key or scroll skips it.
const title = document.querySelector('#stage h1');
let count = 0;
for (const line of title.querySelectorAll('span')) {
  line.replaceChildren(...line.textContent.split(' ').flatMap((word, w) => {
    const box = el('i', { className: 'word' }, ...[...word].map((ch) => { const c = el('i', { textContent: ch }); c.style.setProperty('--c', count++); return c; }));
    return w ? [' ', box] : [box];
  }));
}
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) document.body.classList.add('opening', 'wordless');
const light = (n) => [...$('miles').children].forEach((li, i) => li.classList.toggle('lit', !every && i === n));
const scene = stage($('fx'), $('stage'), {
  onArc: light,
  onWords: () => document.body.classList.remove('wordless'),
  onMove: (t) => { if (title.style.transform !== t) title.style.transform = t; },
  onReady: () => document.body.classList.remove('opening'),
});

connect();
refresh();
