// Checks the YouMatter sign-in against the local server: who gets in, and that the signed-in person is always the first member.
// WARNING: replaces the employee list and deletes all groups on the server it points at, so it only runs on localhost.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
const B = 'http://127.0.0.1:8803';
const SECRET = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/^SSO_SECRET=(.+)$/m)[1].trim();
const hmac = (text, secret = SECRET) => createHmac('sha256', secret).update(text).digest('hex');
const link = (emp, { exp = Math.floor(Date.now() / 1000) + 300, secret = SECRET } = {}) => `${B}/in?emp=${encodeURIComponent(emp)}&exp=${exp}&sig=${hmac(`${emp}.${exp}`, secret)}`;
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
const st = await admin('roster', { people: [...who.map(([emp, gender]) => ({ emp, name: `Person ${emp}`, dept: 'Ops', desig: 'Manager', gender, age: 1 })), { emp: 'VP1', name: 'Person VP1', dept: 'Ops', desig: 'Vice President', gender: 'M', age: 2 }], cats: { Manager: 0, 'Vice President': 1 } });
const id = Object.fromEntries(st.people.map((p) => [p.emp, p.id]));

// ---- who gets in ----
assert.equal((await open(link('M1', { secret: 'not-the-secret' }))).status, 403, 'a link signed with another secret is refused');
assert.equal((await open(link('M1', { exp: Math.floor(Date.now() / 1000) - 5 }))).status, 403, 'an old link is refused');
assert.equal((await open(link('M1', { exp: Math.floor(Date.now() / 1000) + 86400 }))).status, 403, 'a link made to last a day is refused');
assert.equal((await open(link('M1').replace('emp=M1', 'emp=M2'))).status, 403, 'changing the employee number breaks the link');
const out = await open(link('NOT-STAFF')); assert.equal(out.status, 403); assert.match(await out.text(), /for SUD Life employees/, 'someone not on the list sees why');
assert.equal((await open(`${B}/in`)).status, 403);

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
await admin('reset');
console.log('PASS: YouMatter sign-in. Bad, old and altered links refused; non-employees turned away; the signed-in person is always first; cohort, one-woman and one-group rules hold.');
