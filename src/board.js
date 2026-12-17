// The whole board lives in this one object. It handles one request at a time, so a person can never be claimed twice.
import { DurableObject } from 'cloudflare:workers';
import { isSenior } from '../public/rank.js';
import { AGES, LENGTH, START, STREAMS } from '../public/days.js';

export const TEAM = 3;
const HOLD_MS = 5 * 60 * 1000; // a tapped name stays reserved this long after that person's last tap

class Refuse extends Error {}
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.v = 0;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY AUTOINCREMENT, ukey TEXT UNIQUE, name TEXT, dept TEXT, desig TEXT, emp TEXT);
      CREATE TABLE IF NOT EXISTS groups (no INTEGER PRIMARY KEY AUTOINCREMENT, cid TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS members (person INTEGER PRIMARY KEY, no INTEGER, slot INTEGER);
      CREATE TABLE IF NOT EXISTS holds (person INTEGER PRIMARY KEY, cid TEXT, slot INTEGER, exp INTEGER, UNIQUE (cid, slot));
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER);
      CREATE TABLE IF NOT EXISTS bands (desig TEXT PRIMARY KEY, senior INTEGER);
      CREATE TABLE IF NOT EXISTS traits (person INTEGER PRIMARY KEY, age INTEGER, gender TEXT);
      CREATE TABLE IF NOT EXISTS steps (person INTEGER, day INTEGER, n INTEGER, PRIMARY KEY (person, day)) WITHOUT ROWID;
      INSERT OR IGNORE INTO meta VALUES ('open', 1), ('roster', 1), ('steps', 1), ('sample', 0);
    `);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  meta(k) { return this.rows('SELECT v FROM meta WHERE k = ?', k)[0].v; }

  // ---- categories: 1 = VP and above, 0 = below VP. Groups never mix the two. ----
  bander() {
    const set = new Map(this.rows('SELECT desig, senior FROM bands').map((b) => [b.desig, b.senior]));
    return (desig) => set.get(desig.toLowerCase()) ?? (isSenior(desig) ? 1 : 0);
  }

  // ---- what each visitor sees ----
  shared() {
    const groups = new Map();
    for (const m of this.rows('SELECT no, person FROM members ORDER BY no, slot')) {
      if (!groups.has(m.no)) groups.set(m.no, [m.no]);
      groups.get(m.no).push(m.person);
    }
    return {
      open: this.meta('open'), roster: this.meta('roster'), groups: [...groups.values()],
      steps: this.rows('SELECT 1 FROM steps LIMIT 1').length ? this.meta('steps') : 0,
      holds: this.rows('SELECT person, cid, slot FROM holds WHERE exp > ?', Date.now()),
      owners: this.rows('SELECT no, cid FROM groups'),
    };
  }
  // Other people's browser ids never leave the server: each visitor only learns "mine" or "someone else's".
  view(cid, s = this.shared()) {
    const mine = Array(TEAM).fill(null);
    const held = [];
    for (const h of s.holds) h.cid === cid ? (mine[h.slot] = h.person) : held.push(h.person);
    return {
      v: this.v, open: s.open, roster: s.roster, steps: s.steps, groups: s.groups, held, mine,
      myGroups: s.owners.filter((g) => g.cid === cid).map((g) => g.no),
    };
  }
  changed() {
    this.v = Math.max(Date.now(), this.v + 1);
    const s = this.shared();
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(JSON.stringify(this.view(ws.deserializeAttachment().cid, s))); } catch { /* closing */ }
    }
  }

  // ---- scores ----
  // Only people in a group take part. Everyone's average uses the same number of days: 1 January to the last day loaded.
  // k is 0 to 3 for one stream; anything else counts the whole challenge.
  scores(k) {
    const [from, length] = STREAMS[k] ?? [START, LENGTH];
    const last = this.rows('SELECT MAX(day) AS d FROM steps')[0].d;
    const players = this.rows(`SELECT m.person AS id, m.no, COALESCE(SUM(s.n), 0) AS total, t.age, t.gender FROM members m
      LEFT JOIN steps s ON s.person = m.person AND s.day >= ? AND s.day < ? LEFT JOIN traits t ON t.person = m.person GROUP BY m.person`, from, from + length);
    return { days: last ? Math.max(0, Math.min(length, last - from + 1)) : 0, players };
  }
  // One person's ranks. Employees only ever get this for the sample person the organiser has chosen,
  // because it shows that person's age group and gender.
  score(id, k) {
    const { days, players } = this.scores(k);
    const me = players.find((x) => x.id === Number(id));
    if (!me || !days) return null;
    const among = (label, test) => {
      const set = players.filter(test);
      return { label, rank: 1 + set.filter((x) => x.total > me.total).length, of: set.length, top: Math.max(...set.map((x) => x.total)), list: set.map((x) => [x.id, x.total]).sort((a, b) => b[1] - a[1]) };
    };
    const sex = { M: 'Men', F: 'Women' }[me.gender];
    const age = me.age === null ? null : AGES[me.age];
    return {
      id: me.id, total: me.total, days,
      all: among('Everyone', () => true),
      age: age && among(`Age ${age}`, (x) => x.age === me.age),
      sex: sex && among(sex, (x) => x.gender === me.gender),
      both: age && sex && among(`${sex}, age ${age}`, (x) => x.age === me.age && x.gender === me.gender),
    };
  }
  loadSteps(list) {
    if (!Array.isArray(list) || !list.length) throw new Refuse('No steps found in that file.');
    const byEmp = new Map(); const byName = new Map();
    for (const p of this.rows('SELECT id, name, emp FROM people')) {
      if (p.emp) byEmp.set(p.emp.toLowerCase(), p.id);
      const k = p.name.toLowerCase(); byName.set(k, byName.has(k) ? null : p.id); // null = two people share the name
    }
    const now = new Map(this.rows('SELECT person, day, n FROM steps').map((s) => [`${s.person}:${s.day}`, s.n]));
    const unknown = []; const bad = []; const who = new Set(); let saved = 0;
    for (const r of list) {
      const id = (r.emp && byEmp.get(clean(r.emp).toLowerCase())) || (!r.emp && byName.get(clean(r.name).toLowerCase()));
      if (!id) { unknown.push(clean(r.name) || clean(r.emp)); continue; }
      for (const [day, n] of r.days) {
        if (!Number.isInteger(day) || day < START || day >= START + LENGTH || !Number.isFinite(n) || n < 0 || n > 150000) { bad.push(clean(r.name) || clean(r.emp)); continue; }
        who.add(id); const v = Math.round(n);
        if (now.get(`${id}:${day}`) === v) continue;
        this.sql.exec('INSERT INTO steps VALUES (?, ?, ?) ON CONFLICT (person, day) DO UPDATE SET n = excluded.n', id, day, v); saved++;
      }
    }
    if (!who.size) throw new Refuse('No steps could be matched to your employee list. Check the Employee IDs and the dates.');
    this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'");
    return { stepPeople: who.size, saved, unknown: [...new Set(unknown)], bad: [...new Set(bad)] };
  }

  // ---- holds ----
  sweep() { return this.sql.exec('DELETE FROM holds WHERE exp <= ?', Date.now()).rowsWritten > 0; }
  async schedule() {
    const next = this.rows('SELECT MIN(exp) AS t FROM holds')[0].t;
    if (next) await this.ctx.storage.setAlarm(next + 50);
  }
  async alarm() { if (this.sweep()) this.changed(); await this.schedule(); }

  // ---- what employees can do ----
  act(cid, { do: what, id, slot, no }) {
    if (!this.meta('open') && what !== 'clear') throw new Refuse('Group forming is closed.');
    this.sweep();
    if (what === 'pick') {
      if (!Number.isInteger(id) || !Number.isInteger(slot) || slot < 0 || slot >= TEAM) throw new Refuse('Please try that again.');
      if (!this.rows('SELECT 1 FROM people WHERE id = ?', id).length) throw new Refuse('That name is no longer on the list.');
      const team = this.rows('SELECT no FROM members WHERE person = ?', id)[0];
      if (team) throw new Refuse(`Just taken: already in Group ${team.no}.`);
      const hold = this.rows('SELECT cid FROM holds WHERE person = ?', id)[0];
      if (hold && hold.cid !== cid) throw new Refuse('Someone else is picking that person right now.');
      const band = this.bander();
      const mine = band(this.rows('SELECT desig FROM people WHERE id = ?', id)[0].desig);
      const others = this.rows('SELECT p.desig FROM holds h JOIN people p ON p.id = h.person WHERE h.cid = ? AND h.slot != ? AND h.person != ?', cid, slot, id);
      if (others.some((o) => band(o.desig) !== mine)) throw new Refuse('A group must be all VP and above, or all below VP.');
      this.sql.exec('DELETE FROM holds WHERE cid = ? AND (slot = ? OR person = ?)', cid, slot, id);
      this.sql.exec('INSERT INTO holds VALUES (?, ?, ?, 0)', id, cid, slot);
      this.sql.exec('UPDATE holds SET exp = ? WHERE cid = ?', Date.now() + HOLD_MS, cid);
    } else if (what === 'drop') {
      this.sql.exec('DELETE FROM holds WHERE cid = ? AND person = ?', cid, Number(id));
    } else if (what === 'clear') {
      this.sql.exec('DELETE FROM holds WHERE cid = ?', cid);
    } else if (what === 'form') {
      const picks = this.rows('SELECT h.person, h.slot, p.desig FROM holds h JOIN people p ON p.id = h.person WHERE h.cid = ? ORDER BY h.slot', cid);
      if (picks.length !== TEAM) throw new Refuse(`Your picks were released after 5 minutes. Please choose ${TEAM} people again.`);
      const band = this.bander();
      if (new Set(picks.map((p) => band(p.desig))).size > 1) throw new Refuse('A group must be all VP and above, or all below VP.');
      const g = this.rows('INSERT INTO groups (cid, at) VALUES (?, ?) RETURNING no', cid, Date.now())[0];
      for (const p of picks) this.sql.exec('INSERT INTO members VALUES (?, ?, ?)', p.person, g.no, p.slot);
      this.sql.exec('DELETE FROM holds WHERE cid = ?', cid);
      return { formed: g.no };
    } else if (what === 'undo') {
      if (!this.rows('SELECT 1 FROM groups WHERE no = ? AND cid = ?', Number(no), cid).length) throw new Refuse('Only the person who formed this group can undo it.');
      this.removeGroup(Number(no));
    } else throw new Refuse('Unknown action.');
    return {};
  }
  removeGroup(no) {
    this.sql.exec('DELETE FROM members WHERE no = ?', no);
    this.sql.exec('DELETE FROM groups WHERE no = ?', no);
  }

  // ---- what the organiser can do ----
  loadRoster(list) {
    if (!Array.isArray(list) || !list.length) throw new Refuse('No names found in that list.');
    if (list.length > 3000) throw new Refuse('That list is too long (3,000 people at most).');
    const seen = new Set();
    const repeats = [];
    const traits = new Map();
    // Someone already on the board may come back with an ID added or changed. Match them by name, department and
    // designation when that is unambiguous, so a person in a group never reappears as a free second copy.
    const full = (p) => `${p.name}|${p.dept}|${p.desig}`.toLowerCase();
    const incoming = new Map();
    for (const r of list) { const k = `${clean(r.name)}|${clean(r.dept) || 'Other'}|${clean(r.desig) || 'Other'}`.toLowerCase(); incoming.set(k, (incoming.get(k) ?? new Set()).add(clean(r.emp))); }
    const known = new Map();
    for (const p of this.rows('SELECT * FROM people')) known.set(full(p), [...(known.get(full(p)) ?? []), p]);
    for (const row of list) {
      const p = { name: clean(row.name), dept: clean(row.dept) || 'Other', desig: clean(row.desig) || 'Other', emp: clean(row.emp) };
      if (!p.name) continue;
      const ukey = (p.emp ? `#${p.emp}` : `${p.name}|${p.dept}|${p.desig}`).toLowerCase();
      if (seen.has(ukey)) { repeats.push(p.name); continue; }
      seen.add(ukey);
      traits.set(ukey, { age: [0, 1, 2, 3].includes(row.age) ? row.age : null, gender: ['M', 'F'].includes(row.gender) ? row.gender : null });
      const old = known.get(full(p));
      if (old?.length === 1 && incoming.get(full(p)).size === 1 && old[0].ukey !== ukey && !this.rows('SELECT 1 FROM people WHERE ukey = ?', ukey).length) {
        this.sql.exec('UPDATE people SET ukey = ? WHERE id = ?', ukey, old[0].id);
      }
      this.sql.exec(`INSERT INTO people (ukey, name, dept, desig, emp) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (ukey) DO UPDATE SET name = excluded.name, dept = excluded.dept, desig = excluded.desig, emp = excluded.emp`,
        ukey, p.name, p.dept, p.desig, p.emp);
    }
    if (!seen.size) throw new Refuse('No names found in that list.');
    // Anyone missing from the new list goes, unless they are already in a group.
    const kept = [];
    for (const p of this.rows('SELECT p.id, p.ukey, p.name, m.no FROM people p LEFT JOIN members m ON m.person = p.id')) {
      if (seen.has(p.ukey)) continue;
      if (p.no) { kept.push(p.name); continue; }
      this.sql.exec('DELETE FROM holds WHERE person = ?', p.id);
      for (const t of ['traits', 'steps']) this.sql.exec(`DELETE FROM ${t} WHERE person = ?`, p.id);
      this.sql.exec('DELETE FROM people WHERE id = ?', p.id);
    }
    const ids = new Map(this.rows('SELECT id, ukey FROM people').map((p) => [p.ukey, p.id]));
    for (const [ukey, t] of traits) {
      this.sql.exec(`INSERT INTO traits VALUES (?, ?, ?) ON CONFLICT (person) DO UPDATE SET
        age = COALESCE(excluded.age, age), gender = COALESCE(excluded.gender, gender)`, ids.get(ukey), t.age, t.gender);
    }
    this.sql.exec("UPDATE meta SET v = 0 WHERE k = 'sample'"); // the score card lists people by age group and gender, so a new list always hides it
    this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'roster'");
    return { loaded: seen.size, repeats, kept };
  }
  adminView() {
    const band = this.bander();
    return {
      open: this.meta('open'), joinKey: this.env.JOIN_KEY, watching: this.ctx.getWebSockets().length,
      days: this.scores().days,
      people: this.rows(`SELECT p.id, p.name, p.dept, p.desig, p.emp, m.no, m.slot, t.age, t.gender, (SELECT SUM(n) FROM steps s WHERE s.person = p.id) AS total
        FROM people p LEFT JOIN members m ON m.person = p.id LEFT JOIN traits t ON t.person = p.id ORDER BY p.name`).map((p) => ({ ...p, senior: band(p.desig) })),
      groups: this.rows('SELECT no, at FROM groups ORDER BY no'),
    };
  }
  admin(what, body) {
    let extra = {};
    if (what === 'roster') extra = this.loadRoster(body.people);
    else if (what === 'steps') extra = this.loadSteps(body.rows);
    else if (what === 'score') return { score: this.score(Number(body.id), body.stream) };
    else if (what === 'sample') {
      this.sql.exec("UPDATE meta SET v = ? WHERE k = 'sample'", Number(body.id) || 0);
      this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'");
    }
    else if (what === 'sheet') return { ...this.adminView(), cells: this.rows('SELECT person, day, n FROM steps') };
    else if (what === 'nosteps') { this.sql.exec('DELETE FROM steps'); this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'"); }
    else if (what === 'open') {
      this.sql.exec("UPDATE meta SET v = ? WHERE k = 'open'", body.open ? 1 : 0);
      if (!body.open) this.sql.exec('DELETE FROM holds');
    } else if (what === 'band') {
      const desig = clean(body.desig).toLowerCase();
      if (!desig) throw new Refuse('Please try that again.');
      this.sql.exec('INSERT INTO bands VALUES (?, ?) ON CONFLICT (desig) DO UPDATE SET senior = excluded.senior', desig, body.senior ? 1 : 0);
      this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'roster'");
    } else if (what === 'remove') this.removeGroup(Number(body.no));
    else if (what === 'reset') {
      for (const t of ['members', 'groups', 'holds', "sqlite_sequence WHERE name = 'groups'"]) this.sql.exec(`DELETE FROM ${t}`);
    } else if (what !== 'state') throw new Refuse('Unknown action.');
    if (what !== 'state') this.changed();
    return { ...this.adminView(), ...extra };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith('/api/admin/')) {
        if (request.method !== 'POST') throw new Refuse('Not found.');
        const body = await request.json();
        return Response.json(this.ctx.storage.transactionSync(() => this.admin(path.slice(11), body)));
      }
      if (path === '/api/people') {
        const band = this.bander();
        return Response.json({ roster: this.meta('roster'), people: this.rows('SELECT id, name, dept, desig FROM people ORDER BY name COLLATE NOCASE').map((p) => ({ ...p, senior: band(p.desig) })) });
      }
      if (path === '/api/scores') {
        const one = (k) => { const { days, players } = this.scores(k); return { days, totals: Object.fromEntries(players.map((p) => [p.id, p.total])) }; };
        return Response.json({ ...one(), streams: STREAMS.map((_, k) => one(k)) });
      }
      if (path === '/api/sample') return Response.json(this.score(this.meta('sample'), url.searchParams.get('stream') ?? undefined));
      const cid = request.headers.get('x-client') || url.searchParams.get('c') || '';
      if (!/^[\w-]{16,64}$/.test(cid)) throw new Refuse('Please reload the page.');
      if (path === '/api/live') {
        if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a live connection', { status: 426 });
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ cid });
        server.send(JSON.stringify(this.view(cid)));
        return new Response(null, { status: 101, webSocket: client });
      }
      if (path === '/api/state') return Response.json(this.view(cid));
      if (path === '/api/act' && request.method === 'POST') {
        const body = await request.json();
        let out;
        try {
          out = this.ctx.storage.transactionSync(() => this.act(cid, body));
        } catch (e) {
          if (!(e instanceof Refuse)) throw e;
          return Response.json({ error: e.message, state: this.view(cid) }, { status: 409 });
        }
        await this.schedule();
        this.changed();
        return Response.json({ ...out, state: this.view(cid) });
      }
      return Response.json({ error: 'Not found.' }, { status: 404 });
    } catch (e) {
      if (e instanceof Refuse || e instanceof SyntaxError) return Response.json({ error: e instanceof Refuse ? e.message : 'Please try that again.' }, { status: 400 });
      throw e;
    }
  }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ } }
}
