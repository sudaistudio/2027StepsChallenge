// Crowd test against the local server: many people at once, checking nobody is ever double-booked.
// WARNING: replaces the employee list and deletes all groups on the server it points at, so it only runs on localhost.
import assert from 'node:assert/strict';
const B = 'http://127.0.0.1:8803';
const post = async (path, key, body, cid) => { const r = await fetch(B + path, { method: 'POST', headers: { 'x-key': key, 'x-client': cid ?? '', 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const admin = (w, b = {}) => post(`/api/admin/${w}`, 'local-admin', b);
const id = (n) => `tester-${String(n).padStart(12, '0')}`;
const act = (n, b) => post('/api/act', 'localtest', b, id(n));

const before = await admin('state');
assert(before.groups.length === 0 || process.argv.includes('--force'), 'Groups exist locally; pass --force to delete them');
await admin('reset');
const list = Array.from({ length: 400 }, (_, i) => ({ name: `Person ${i}`, dept: `D${i % 8}`, bu: `BU${i % 3}`, desig: 'Manager', emp: `T${i}`, email: `t${i}@example.com`, mobile: String(9100000000 + i) }));
assert.equal((await admin('roster', { people: [...list, list[0]] })).repeats.length, 1);
assert.equal((await post('/api/admin/state', 'localtest', {})).status, 401, 'employee link must not open the organiser page');
assert.equal((await post('/api/act', 'wrong', {}, id(1))).status, 401);
const res = await fetch(`${B}/api/people`, { headers: { 'x-key': 'localtest' } });
const sent = await res.text();
const people = JSON.parse(sent).people.map(([id]) => ({ id }));
assert.equal(people.length, 400); assert(!/example\.com|91000\d{5}|mobile|email/.test(sent), 'mobile numbers and email addresses must stay private');
assert.equal(JSON.parse(sent).people.filter((p) => /^T\d+$/.test(p[9])).length, 400, 'employee IDs are there for the search'); assert.deepEqual(JSON.parse(sent).bus.sort(), ['BU0', 'BU1', 'BU2']);

// 60 people tap the same name at the same moment
const rush = await Promise.all(Array.from({ length: 60 }, (_, n) => act(n, { do: 'pick', id: people[0].id, slot: 0 })));
assert.equal(rush.filter((r) => r.status === 200).length, 1, 'exactly one winner');
assert.equal((await act(rush.findIndex((r) => r.status === 200), { do: 'form' })).status, 409, 'one pick is not a group');
await Promise.all(Array.from({ length: 60 }, (_, n) => act(n, { do: 'clear' })));

// 100 live viewers, then 150 people scrambling for random names until no full group is left
const views = await Promise.all(Array.from({ length: 100 }, (_, n) => new Promise((ok) => {
  const w = new WebSocket(`${B.replace('http', 'ws')}/api/live?k=localtest&c=${id(1000 + n)}`);
  // the first message is the whole picture; after that only what changed is sent
  w.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.delta) { const gone = new Set(m.gr); w.last.groups = [...w.last.groups.filter((x) => !gone.has(x[0])), ...m.ga]; w.deltas = (w.deltas ?? 0) + 1; } else if (!m.reload) w.last = m;
    ok(w);
  };
})));
let refused = 0;
await Promise.all(Array.from({ length: 150 }, async (_, n) => {
  for (let tries = 0; tries < 400; tries++) {
    const s = (await act(n, { do: 'clear' })).state;
    const gone = new Set([...s.held, ...s.groups.flatMap((g) => g.slice(1))]);
    const free = people.filter((p) => !gone.has(p.id));
    if (free.length < 3) { if (s.groups.length >= 133) return; await new Promise((r) => setTimeout(r, 30)); continue; }
    let ok = true;
    for (let slot = 0; slot < 3 && ok; slot++) { const r = await act(n, { do: 'pick', id: free[Math.floor(Math.random() * free.length)].id, slot }); ok = r.status === 200 && r.state.mine[slot]; if (!ok) refused++; }
    if (ok && (await act(n, { do: 'form' })).status === 200) return;
  }
}));
const end = await admin('state');
const placed = end.people.filter((p) => p.no);
assert.equal(placed.length, end.groups.length * 3, 'every group has exactly three');
await new Promise((r) => setTimeout(r, 500));
for (const w of views) assert.equal(w.last.groups.length, end.groups.length, 'every viewer is up to date');
for (const w of views) { const ids = w.last.groups.flatMap((x) => x.slice(1)); assert.equal(new Set(ids).size, placed.length, 'no person appears twice on any screen'); assert(w.deltas > 50, 'viewers get small updates'); }
views.forEach((w) => w.close());

const total = end.groups.length;

// categories never mix
await admin('reset');
await admin('band', { desig: 'Assistant Vice President', senior: false }); // in case an earlier list moved it
const mixed = (await admin('roster', { people: [['SVP A', 'Senior Vice President'], ['VP B', 'Vice President'], ['CEO C', 'MD & CEO'], ['AVP D', 'Assistant Vice President'], ['DVP E', 'DVP'], ['Head F', 'Zonal Head'], ['Mgr G', 'Chief Manager']].map(([name, desig]) => ({ name, desig, dept: 'X' })) })).people;
const who = (n) => mixed.find((p) => p.name.endsWith(` ${n}`));
assert.deepEqual('ABCDEFG'.split('').map((n) => who(n).senior), [1, 1, 1, 0, 0, 0, 0], 'first guess at categories');
assert.equal((await act(1, { do: 'pick', id: who('A').id, slot: 0 })).status, 200);
assert.equal((await act(1, { do: 'pick', id: who('D').id, slot: 1 })).status, 409, 'SVP cannot add an AVP');
assert.equal((await act(1, { do: 'pick', id: who('B').id, slot: 1 })).status, 200);
assert.equal((await act(1, { do: 'pick', id: who('F').id, slot: 2 })).status, 409);
await admin('band', { desig: 'Zonal Head', senior: true });
assert.equal((await act(1, { do: 'pick', id: who('F').id, slot: 2 })).status, 200, 'organiser moved Zonal Head up');
await admin('band', { desig: 'Zonal Head', senior: false });
assert.equal((await act(1, { do: 'form' })).status, 409, 'moved back before confirming: still refused');
await act(1, { do: 'pick', id: who('C').id, slot: 2 });
assert.equal((await act(1, { do: 'form' })).status, 200);
await admin('reset'); await admin('roster', { people: list });
for (const [i, n] of [0, 1, 2].entries()) await act(1, { do: 'pick', id: (await admin('state')).people[n].id, slot: i });
await act(1, { do: 'form' });
end.groups = (await admin('state')).groups;

// every group needs at least one woman, once the list says who is a woman
await admin('reset');
const sexes = (await admin('roster', { people: ['M', 'M', 'M', 'M', 'F', 'F', null, 'M', 'M'].map((gender, i) => ({ name: `G${i}`, dept: 'X', desig: 'Manager', emp: `G${i}`, gender, loc: i % 2 ? 'Pune BO' : 'Lucknow BO' })) })).people;
const g = (i) => sexes.find((p) => p.name === `G${i}`).id;
const sent2 = await (await fetch(`${B}/api/people`, { headers: { 'x-key': 'localtest' } })).json();
assert.equal(sent2.woman, 1); assert.deepEqual(sent2.locs.sort(), ['Lucknow BO', 'Pune BO']);
await act(2, { do: 'pick', id: g(0), slot: 0 }); await act(2, { do: 'pick', id: g(1), slot: 1 });
assert.equal((await act(2, { do: 'pick', id: g(2), slot: 2 })).status, 409, 'three men: the third is refused');
assert.equal((await act(2, { do: 'pick', id: g(6), slot: 2 })).status, 409, 'gender not known does not count as a woman');
assert.equal((await act(2, { do: 'form' })).status, 409);
assert.equal((await act(2, { do: 'pick', id: g(4), slot: 2 })).status, 200, 'a woman takes the last place');
assert.equal((await act(2, { do: 'pick', id: g(3), slot: 2 })).status, 409, 'she cannot be swapped for a man');
assert.equal((await act(3, { do: 'pick', id: g(4), slot: 0 })).status, 409, 'and nobody else can take her');
assert.equal((await act(2, { do: 'form' })).status, 200);
assert.equal((await act(3, { do: 'pick', id: g(4), slot: 0 })).status, 409, 'no duplicate booking after the group is formed');
await act(3, { do: 'pick', id: g(5), slot: 0 }); await act(3, { do: 'pick', id: g(2), slot: 1 });
assert.equal((await act(3, { do: 'pick', id: g(3), slot: 2 })).status, 200, 'a woman first, then two men');
assert.equal((await act(3, { do: 'form' })).status, 200);
// both women are now in groups, so the men who are left may team up
for (const [slot, i] of [6, 7, 8].entries()) assert.equal((await act(4, { do: 'pick', id: g(i), slot })).status, 200, 'all-men group once every woman is placed');
const noW = await act(4, { do: 'form' }); assert.equal(noW.status, 200);
await act(2, { do: 'undo', no: noW.formed - 2 }); await act(4, { do: 'undo', no: noW.formed }); // a woman is free again
await act(4, { do: 'pick', id: g(6), slot: 0 }); await act(4, { do: 'pick', id: g(7), slot: 1 });
assert.equal((await act(4, { do: 'pick', id: g(8), slot: 2 })).status, 409, 'the rule is back when a woman becomes free');
await admin('reset'); await admin('roster', { people: list });
for (const [i, n] of [0, 1, 2].entries()) await act(1, { do: 'pick', id: (await admin('state')).people[n].id, slot: i });
await act(1, { do: 'form' });
end.groups = (await admin('state')).groups;

// undo, removal, closing
const g0 = end.groups[0].no;
assert.equal((await act(9999, { do: 'undo', no: g0 })).status, 409, 'strangers cannot undo');
await admin('remove', { no: g0 });
await admin('open', { open: false });
assert.equal((await act(1, { do: 'pick', id: people[0].id, slot: 0 })).status, 409, 'closed means closed');
await admin('open', { open: true });
const left = await admin('roster', { people: list.slice(0, 10) });
assert.equal(left.people.filter((p) => p.no).length, (end.groups.length - 1) * 3, 'reloading the list keeps formed groups');
const noIds = await admin('roster', { people: list.map((p) => ({ ...p, emp: '' })) });
assert.equal(noIds.people.length, 400, 'changing the ID column must not duplicate people');
assert.equal((await admin('roster', { people: list })).people.length, 400);
await admin('reset'); await admin('roster', { people: list });
console.log(`PASS: ${total} groups, ${placed.length} people placed, ${refused} clashes refused, 100 live viewers in step`);
