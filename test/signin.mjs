// Checks the YouMatter sign-in against the local server: who gets in, and that the signed-in person is always the first member.
// WARNING: replaces the employee list and deletes all groups on the server it points at, so it only runs on localhost.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
const B = 'http://127.0.0.1:8803';
const SECRET = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/^SSO_SECRET=(.+)$/m)[1].trim();
const hmac = (text, secret = SECRET) => createHmac('sha256', secret).update(text).digest('hex');
const link = (emp, { exp = Math.floor(Date.now() / 1000) + 300, secret = SECRET, by = 'emp' } = {}) => `${B}/in?${by}=${encodeURIComponent(emp)}&exp=${exp}&sig=${hmac(`${emp}.${exp}`, secret)}`;
const open = (url) => fetch(url, { redirect: 'manual' });
const admin = async (w, b = {}) => (await fetch(`${B}/api/admin/${w}`, { method: 'POST', headers: { 'x-key': 'local-admin', 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
// what one signed-in employee's page does
async function enter(emp) {
  const r = await open(link(emp)); assert.equal(r.status, 302, `${emp} should get in`);
  const [path, token] = r.headers.get('location').split('#s=');
  assert.equal(path, '/j/localtest');
  const head = { 'x-key': 'localtest', 'x-client': '', 'x-me': token, 'content-type': 'application/json' };
  return {
    token,
    state: async () => (await fetch(`${B}/api/state`, { headers: head })).json(),
    act: async (body) => { const q = await fetch(`${B}/api/act`, { method: 'POST', headers: head, body: JSON.stringify(body) }); return { status: q.status, ...(await q.json()) }; },
  };
}

const before = await admin('state');
assert(before.groups.length === 0 || process.argv.includes('--force'), 'Groups exist locally; pass --force to delete them');
await admin('reset');
const who = [['M1', 'M'], ['M2', 'M'], ['M3', 'M'], ['M4', 'M'], ['M5', 'M'], ['W1', 'F'], ['W2', 'F'], ['W3', 'F'], ['M6', 'M'], ['M7', 'M']];
// M6 and M7 share a mobile number and an email, as a mistake in a list might
const st = await admin('roster', { people: [...who.map(([emp, gender], i) => ({ emp, name: `Person ${emp}`, dept: 'Ops', bu: 'Operations', desig: 'Manager', gender, age: 1, mobile: `98200000${String(Math.min(i, 8)).padStart(2, '0')}`, email: `P${Math.min(i, 8)}@Example.com` })), { emp: 'VP1', name: 'Person VP1', dept: 'Ops', desig: 'Vice President', gender: 'M', age: 2 }], cats: { Manager: 0, 'Vice President': 1 } });
const id = Object.fromEntries(st.people.map((p) => [p.emp, p.id]));

// A job level the organiser moved by hand stays where they put it when a list with a Category column is loaded again
await admin('band', { desig: 'Vice President', senior: false });
const again = await admin('roster', { people: st.people.map(({ emp, name, dept, desig, bu, gender, age }) => ({ emp, name, dept, desig, bu, gender, age, mobile: emp === 'M7' || emp === 'M6' ? '9820000008' : `98200000${String(who.findIndex((w) => w[0] === emp)).padStart(2, '0')}`, email: emp === 'M7' || emp === 'M6' ? 'p8@example.com' : `p${who.findIndex((w) => w[0] === emp)}@example.com` })), cats: { Manager: 0, 'Vice President': 1 } });
assert.equal(again.people.find((p) => p.emp === 'VP1').senior, 0, 'a cohort set by hand survives a new list');
await admin('band', { desig: 'Vice President', senior: true });

// ---- who gets in ----
assert.equal((await open(link('M1', { secret: 'not-the-secret' }))).status, 403, 'a link signed with another secret is refused');
assert.equal((await open(link('M1', { exp: Math.floor(Date.now() / 1000) - 5 }))).status, 403, 'an old link is refused');
assert.equal((await open(link('M1', { exp: Math.floor(Date.now() / 1000) + 86400 }))).status, 403, 'a link made to last a day is refused');
assert.equal((await open(link('M1').replace('emp=M1', 'emp=M2'))).status, 403, 'changing the employee number breaks the link');
const out = await open(link('NOT-STAFF')); assert.equal(out.status, 403); assert.match(await out.text(), /for SUD Life employees/, 'someone not on the list sees why');
assert.equal((await open(`${B}/in`)).status, 403);
// ---- by the mobile number or email on the list ----
assert.deepEqual(st.shared, [1, 1], 'the organiser is told about a shared mobile number and email');
const tok = async (r) => { assert.equal(r.status, 302); return Number(r.headers.get('location').split('#s=')[1].split('.')[0]); };
assert.equal(await tok(await open(link('9820000001', { by: 'mobile' }))), id.M2, 'the mobile number signs that employee in');
assert.equal(await tok(await open(link('+91 98200 00005', { by: 'mobile' }))), id.W1, 'with +91 and spaces too');
assert.equal(await tok(await open(link('p2@example.COM', { by: 'email' }))), id.M3, 'so does the official email');
assert.equal((await open(link('9999999999', { by: 'mobile' }))).status, 403, 'a number not on the list is turned away');
assert.equal((await open(link('9820000008', { by: 'mobile' }))).status, 403, 'a number two people share signs nobody in');
assert.equal((await open(link('p8@example.com', { by: 'email' }))).status, 403);
assert.equal((await open(link('9820000001', { by: 'mobile' }).replace('mobile=9820000001', 'mobile=9820000002'))).status, 403, 'changing the number breaks the link');

// ---- the signed-in person is the first member ----
const a = await enter('m1'); // employee numbers match whatever the capitals
let s = await a.state();
assert.equal(s.me, id.M1); assert.deepEqual(s.mine, [id.M1, null, null]);
assert.equal((await a.act({ do: 'pick', id: id.M2, slot: 0 })).status, 409, 'the first place cannot be given to someone else');
assert.equal((await a.act({ do: 'pick', id: id.M1, slot: 1 })).status, 409, 'cannot pick yourself');
assert.equal((await a.act({ do: 'form' })).status, 409, 'needs two teammates');
assert.equal((await a.act({ do: 'pick', id: id.VP1, slot: 1 })).status, 409, 'only your own cohort');
assert.equal((await a.act({ do: 'pick', id: id.M2, slot: 1 })).status, 200);
assert.match((await a.act({ do: 'pick', id: id.M3, slot: 2 })).error, /woman/, 'you plus two men is refused while a woman is free');
s = (await a.act({ do: 'pick', id: id.W1, slot: 2 })).state; assert.deepEqual(s.mine, [id.M1, id.M2, id.W1]);
const made = await a.act({ do: 'form' }); assert.equal(made.status, 200);
assert.deepEqual(made.state.groups.find((g) => g[0] === made.formed).slice(1), [id.M1, id.M2, id.W1]);
assert.match((await a.act({ do: 'pick', id: id.M3, slot: 1 })).error, /already in Group/, 'one group per person');

// ---- a teammate who was added sees the group but cannot undo it; the one who formed it can ----
const b = await enter('M2');
s = await b.state(); assert.equal(s.me, id.M2); assert.deepEqual(s.myGroups, []);
assert.match((await b.act({ do: 'form' })).error, /already in Group/);
assert.equal((await b.act({ do: 'undo', no: made.formed })).status, 409);
// a woman signing in fills the rule by herself
const w = await enter('W2');
await w.act({ do: 'pick', id: id.M3, slot: 1 }); await w.act({ do: 'pick', id: id.M4, slot: 2 });
assert.equal((await w.act({ do: 'form' })).status, 200, 'a woman with two men is a valid group');

// ---- two people picking each other: whoever confirms first wins, and the other is told ----
const c = await enter('M5'); const d = await enter('M6');
assert.equal((await c.act({ do: 'pick', id: id.M6, slot: 1 })).status, 200); // c is holding d
assert.equal((await d.act({ do: 'pick', id: id.M7, slot: 1 })).status, 200);
assert.equal((await d.act({ do: 'pick', id: id.W3, slot: 2 })).status, 200);
assert.equal((await d.act({ do: 'form' })).status, 200, 'd forms their own group although c was picking them');
s = await c.state(); assert.deepEqual(s.mine, [id.M5, null, null], "c's pick of d is released");
assert.equal((await a.act({ do: 'undo', no: made.formed })).status, 200, 'the person who formed a group can undo it');

// ---- nobody can pretend ----
const anon = { 'x-key': 'localtest', 'x-client': 'signin-test-device-1' };
assert.equal((await (await fetch(`${B}/api/state`, { headers: { ...anon, 'x-person': String(id.M3) } })).json()).me, 0, 'a visitor cannot name themselves');
const [, until, sig] = a.token.split('.');
assert.equal((await (await fetch(`${B}/api/state`, { headers: { ...anon, 'x-me': `${id.M3}.${until}.${sig}` } })).json()).me, 0, "one person's sign-in does not work for another");
assert.equal((await (await fetch(`${B}/api/state`, { headers: { ...anon, 'x-me': `${id.M1}.1.${hmac(`session.${id.M1}.1`)}` } })).json()).me, 0, 'a sign-in that has run out is ignored');

// ---- live connection knows who you are; the organiser's test link works ----
const live = await new Promise((ok, no) => { const x = new WebSocket(`${B.replace('http', 'ws')}/api/live?k=localtest&c=&m=${a.token}`); x.onmessage = (e) => { ok(JSON.parse(e.data)); x.close(); }; x.onerror = no; });
assert.equal(live.me, id.M1);
const t = await admin('signin', { emp: 'W1' }); assert.equal((await open(B + t.link)).status, 302);

// ---- the organiser adds, changes and removes groups ----
await admin('reset');
await admin('open', { open: false }); // works while group forming is closed
let g = await admin('group', { members: [id.M1, id.M2, id.M3] });
assert.match(g.warn, /no woman/); assert.equal((await admin('state')).groups.length, 0, 'a warning saves nothing');
g = await admin('group', { members: [id.M1, id.M2, id.W1] }); assert.equal(g.saved, 1); assert.equal(g.groups.length, 1);
assert.match((await admin('group', { members: [id.M1, id.M3, id.W2] })).error, /already in Group 1/, 'nobody twice, even for the organiser');
assert.match((await admin('group', { members: [id.M3, id.M3, id.W2] })).error, /different people/);
assert.match((await admin('group', { members: [id.M3, id.VP1, id.W2] })).warn, /mixes Cohort/);
g = await admin('group', { no: 1, members: [id.M1, id.M4, id.W1] }); assert.equal(g.saved, 1, 'one member swapped');
let ppl = Object.fromEntries(g.people.map((p) => [p.emp, p.no]));
assert.deepEqual([ppl.M1, ppl.M4, ppl.W1, ppl.M2], [1, 1, 1, null], 'the person taken out is free again');
g = await admin('group', { members: [id.M2, id.M3, id.M5], force: true }); assert.equal(g.saved, 2, 'the organiser can go past the one-woman rule on purpose');
assert.match((await admin('group', { no: 99, members: [id.M6, id.M7, id.W2] })).error, /no longer exists/);
await admin('open', { open: true });
// someone who formed their own group keeps the right to undo it only while still in it
await admin('reset');
const o = await enter('M1'); await o.act({ do: 'pick', id: id.M2, slot: 1 }); await o.act({ do: 'pick', id: id.W1, slot: 2 });
const own = (await o.act({ do: 'form' })).formed;
await admin('group', { no: own, members: [id.M1, id.M3, id.W1] }); assert.deepEqual((await o.state()).myGroups, [own], 'still theirs after a teammate is swapped');
await admin('group', { no: own, members: [id.M4, id.M3, id.W1] }); assert.deepEqual((await o.state()).myGroups, [], 'no longer theirs once they are taken out');
assert.equal((await admin('remove', { no: own })).groups.length, 0);
await admin('reset');
console.log('PASS: YouMatter sign-in. Bad, old and altered links refused; non-employees turned away; the signed-in person is always first; cohort, one-woman and one-group rules hold; the organiser can add, change and remove groups.');
