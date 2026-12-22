// The whole board lives in this one object. It handles one request at a time, so a person can never be claimed twice.
import { DurableObject } from 'cloudflare:workers';
import { isSenior } from '../public/rank.js';
import { AGES, CAP, FORM_END, LENGTH, START, STREAMS } from '../public/days.js';

export const TEAM = 3;
const HOLD_MS = 5 * 60 * 1000; // a tapped name stays reserved this long after that person's last tap

class Refuse extends Error {}
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
// Mobile numbers are compared on their last 10 digits, so +91, a leading 0 and spaces make no difference.
const phone = (v) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
const mail = (v) => { const s = clean(v).toLowerCase(); return /^\S+@\S+\.\S+$/.test(s) ? s : ''; };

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
    // Columns added later. bu = Business Unit; dept holds the Current Function and desig the Job Level.
    // email and mobile are only ever used to check who is signing in: they are never sent to any page.
    const have = new Set(this.rows('PRAGMA table_info(people)').map((c) => c.name));
    for (const c of ['loc', 'bu', 'email', 'mobile']) if (!have.has(c)) this.sql.exec(`ALTER TABLE people ADD COLUMN ${c} TEXT DEFAULT ''`);
    // byhand = 1: the organiser moved this job level to the other cohort, so a later list upload leaves it alone.
    if (!this.rows('PRAGMA table_info(bands)').some((c) => c.name === 'byhand')) this.sql.exec('ALTER TABLE bands ADD COLUMN byhand INTEGER DEFAULT 0');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  meta(k) { return this.rows('SELECT v FROM meta WHERE k = ?', k)[0].v; }
  // Group forming closes by itself when 10 January ends. 2 = the organiser reopened it by hand after that.
  open() { const v = this.meta('open'); return v === 2 || (v === 1 && Date.now() < FORM_END) ? 1 : 0; }
  // A person who came in through the YouMatter app is known by their place on the list, not by their device.
  static cid(me) { return `@${me}`; }

  // ---- cohorts: 1 = Cohort 1 (VP & above), 0 = Cohort 2 (AVP & below). Groups never mix the two. ----
  bander() {
    const set = new Map(this.rows('SELECT desig, senior FROM bands').map((b) => [b.desig, b.senior]));
    return (desig) => set.get(desig.toLowerCase()) ?? (isSenior(desig) ? 1 : 0);
  }

  // ---- what each visitor sees ----
  // Groups are kept in memory between requests, so a tap does not re-read thousands of rows.
  board() {
    if (!this.mem) {
      const groups = new Map();
      for (const m of this.rows('SELECT no, person FROM members ORDER BY no, slot')) {
        if (!groups.has(m.no)) groups.set(m.no, [m.no]);
        groups.get(m.no).push(m.person);
      }
      this.mem = { groups, owners: new Map(this.rows('SELECT no, cid FROM groups').map((g) => [g.no, g.cid])) };
    }
    return this.mem;
  }
  shared() {
    const { groups, owners } = this.board();
    return {
      open: this.open(), roster: this.meta('roster'), groups: [...groups.values()],
      steps: this.rows('SELECT 1 FROM steps LIMIT 1').length ? this.meta('steps') : 0,
      holds: this.rows('SELECT person, cid, slot FROM holds WHERE exp > ?', Date.now()),
      owners: [...owners].map(([no, cid]) => ({ no, cid })),
    };
  }
  // Other people's browser ids never leave the server: each visitor only learns "mine" or "someone else's".
  view(cid, s = this.shared()) {
    const mine = Array(TEAM).fill(null);
    const held = [];
    for (const h of s.holds) h.cid === cid ? (mine[h.slot] = h.person) : held.push(h.person);
    const me = cid[0] === '@' ? Number(cid.slice(1)) : 0; // signed in: the first place is always theirs
    if (me) mine[0] = me;
    return {
      v: (this.v ||= Date.now()), open: s.open, roster: s.roster, steps: s.steps, groups: s.groups, held, mine, me,
      myGroups: s.owners.filter((g) => g.cid === cid).map((g) => g.no),
    };
  }
  // Tells every open page what changed. Only the difference is sent, so it stays small with thousands of people.
  changed(before) {
    this.v = Math.max(Date.now(), this.v + 1);
    const s = this.shared();
    let msg;
    if (before) {
      const was = new Set(before.groups.map((g) => g[0])); const now = new Set(s.groups.map((g) => g[0]));
      const ga = s.groups.filter((g) => !was.has(g[0])); const gr = before.groups.filter((g) => !now.has(g[0])).map((g) => g[0]);
      const h0 = new Set(before.holds.map((h) => h.person)); const h1 = new Set(s.holds.map((h) => h.person));
      if (ga.length + gr.length <= 200) {
        const ha = s.holds.filter((h) => !h0.has(h.person)); const hr = before.holds.filter((h) => !h1.has(h.person));
        msg = JSON.stringify({ v: this.v, delta: 1, open: s.open, roster: s.roster, steps: s.steps, ga, gr, ha: ha.map((h) => h.person), hr: hr.map((h) => h.person) });
        // Whoever made the change, or owns what changed, gets their own full picture straight after.
        const own = (list) => list.map((g) => g.cid);
        const moved = new Set([...own(ha), ...own(hr), ...own(s.owners.filter((g) => !was.has(g.no))), ...own(before.owners.filter((g) => !now.has(g.no)))]);
        for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch { /* closing */ } }
        for (const cid of moved) {
          const mine = JSON.stringify(this.view(cid, s));
          for (const ws of this.ctx.getWebSockets(cid)) { try { ws.send(mine); } catch { /* closing */ } }
        }
        return;
      }
    }
    msg = JSON.stringify({ v: this.v, reload: 1 });
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(msg); } catch { /* closing */ }
    }
  }
  // The one-woman rule applies once the list has genders in it.
  needWoman() { return this.rows("SELECT 1 FROM traits WHERE gender = 'F' LIMIT 1").length > 0; }
  // Within a cohort the rule holds while any woman of that cohort is still without a group. After that, all-men groups are allowed.
  womanFree(senior, band) {
    return this.rows("SELECT DISTINCT p.desig FROM people p JOIN traits t ON t.person = p.id WHERE t.gender = 'F' AND p.id NOT IN (SELECT person FROM members)").some((p) => band(p.desig) === senior);
  }

  // ---- scores ----
  // Only people in a group take part. Everyone's average uses the same number of days: 1 January to the last day loaded.
  // k is 0 or 1 for one stream; anything else counts the whole challenge.
  scores(k) {
    const [from, length] = STREAMS[k] ?? [START, LENGTH];
    const last = this.rows('SELECT MAX(day) AS d FROM steps')[0].d;
    const players = this.rows(`SELECT m.person AS id, m.no, COALESCE(SUM(MIN(s.n, ?)), 0) AS total, t.age, t.gender FROM members m
      LEFT JOIN steps s ON s.person = m.person AND s.day >= ? AND s.day < ? LEFT JOIN traits t ON t.person = m.person GROUP BY m.person`, CAP, from, from + length);
    return { days: last ? Math.max(0, Math.min(length, last - from + 1)) : 0, players };
  }
  // One person's ranks. Employees only ever get this for the sample person the organiser has chosen,
  // because it shows that person's age group and gender.
  score(id, k) {
    const { days, players } = this.scores(k);
    const me = players.find((x) => x.id === Number(id));
    if (!me || !days) return null;
    const among = (label, test) => {
      const set = players.filter(test).sort((a, b) => b.total - a.total);
      const rank = (x) => 1 + set.findIndex((y) => y.total === x.total);
      // The top 100, and this person if they are further down
      const list = set.slice(0, 100).map((x) => [x.id, x.total, rank(x)]);
      if (!list.some((x) => x[0] === me.id)) list.push([me.id, me.total, rank(me)]);
      return { label, rank: rank(me), of: set.length, top: set[0].total, list };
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
  totals() {
    const last = this.rows('SELECT MAX(day) AS d FROM steps')[0].d;
    const days = ([from, length]) => (last ? Math.max(0, Math.min(length, last - from + 1)) : 0);
    const cols = STREAMS.map(([f, n], k) => `SUM(CASE WHEN day >= ${f} AND day < ${f + n} THEN MIN(n, ${CAP}) ELSE 0 END) AS s${k}`).join(', ');
    const rows = this.rows(`SELECT person, SUM(MIN(n, ${CAP})) AS t, ${cols} FROM steps WHERE day >= ${START} AND day < ${START + LENGTH} GROUP BY person ORDER BY person`);
    return { ids: rows.map((r) => r.person), all: { days: days([START, LENGTH]), t: rows.map((r) => r.t) }, streams: STREAMS.map((x, k) => ({ days: days(x), t: rows.map((r) => r[`s${k}`]) })) };
  }
  // more = further parts of the same sheet are on their way, so pages are told only at the end
  loadSteps(list, more) {
    if (!Array.isArray(list) || !list.length) throw new Refuse('No steps found in that file.');
    const byEmp = new Map(); const byName = new Map();
    for (const p of this.rows('SELECT id, name, emp FROM people')) {
      if (p.emp) byEmp.set(p.emp.toLowerCase(), p.id);
      const k = p.name.toLowerCase(); byName.set(k, byName.has(k) ? null : p.id); // null = two people share the name
    }
    const unknown = []; const bad = []; const who = new Set(); let saved = 0;
    for (const r of list) {
      const id = (r.emp && byEmp.get(clean(r.emp).toLowerCase())) || (!r.emp && byName.get(clean(r.name).toLowerCase()));
      if (!id) { unknown.push(clean(r.name) || clean(r.emp)); continue; }
      for (const [day, n] of r.days) {
        if (!Number.isInteger(day) || day < START || day >= START + LENGTH || !Number.isFinite(n) || n < 0 || n > 150000) { bad.push(clean(r.name) || clean(r.emp)); continue; }
        who.add(id);
        if (this.sql.exec('INSERT INTO steps VALUES (?, ?, ?) ON CONFLICT (person, day) DO UPDATE SET n = excluded.n WHERE n != excluded.n', id, day, Math.round(n)).rowsWritten) saved++;
      }
    }
    if (!more) this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'");
    return { stepPeople: who.size, saved, unknown: [...new Set(unknown)], bad: [...new Set(bad)] };
  }

  // ---- holds ----
  sweep() { return this.sql.exec('DELETE FROM holds WHERE exp <= ?', Date.now()).rowsWritten > 0; }
  async schedule() {
    const next = this.rows('SELECT MIN(exp) AS t FROM holds')[0].t;
    if (next) await this.ctx.storage.setAlarm(next + 50);
  }
  async alarm() { const before = this.shared(); if (this.sweep()) this.changed(before); await this.schedule(); }

  // ---- what employees can do ----
  act(cid, { do: what, id, slot, no }, me = 0) {
    if (!this.open() && what !== 'clear') throw new Refuse('Group forming is closed.');
    this.sweep();
    // Signed in: this person takes the first place themselves and picks the other two.
    const self = me && this.rows('SELECT p.desig, t.gender, m.no FROM people p LEFT JOIN traits t ON t.person = p.id LEFT JOIN members m ON m.person = p.id WHERE p.id = ?', me)[0];
    if (self?.no && (what === 'pick' || what === 'form')) throw new Refuse(`You are already in Group ${self.no}.`);
    if (what === 'pick') {
      if (!Number.isInteger(id) || !Number.isInteger(slot) || slot < 0 || slot >= TEAM) throw new Refuse('Please try that again.');
      if (me && (slot === 0 || id === me)) throw new Refuse('The first place is yours. Pick two teammates.');
      if (!this.rows('SELECT 1 FROM people WHERE id = ?', id).length) throw new Refuse('That name is no longer on the list.');
      const team = this.rows('SELECT no FROM members WHERE person = ?', id)[0];
      if (team) throw new Refuse(`Just taken: already in Group ${team.no}.`);
      const hold = this.rows('SELECT cid FROM holds WHERE person = ?', id)[0];
      if (hold && hold.cid !== cid) throw new Refuse('Someone else is picking that person right now.');
      const band = this.bander();
      const mine = band(this.rows('SELECT desig FROM people WHERE id = ?', id)[0].desig);
      const others = this.rows('SELECT p.desig FROM holds h JOIN people p ON p.id = h.person WHERE h.cid = ? AND h.slot != ? AND h.person != ?', cid, slot, id);
      if (self) others.push(self);
      if (others.some((o) => band(o.desig) !== mine)) throw new Refuse(self ? 'You can only team up with people from your own cohort.' : 'Everyone in a group must be from the same cohort.');
      const women = this.rows("SELECT COUNT(*) AS n FROM holds h JOIN traits t ON t.person = h.person WHERE t.gender = 'F' AND h.cid = ? AND h.slot != ? AND h.person != ?", cid, slot, id)[0].n
        + this.rows("SELECT 1 FROM traits WHERE person = ? AND gender = 'F'", id).length + (self?.gender === 'F' ? 1 : 0);
      if (others.length === TEAM - 1 && !women && this.womanFree(mine, band)) throw new Refuse('Each group needs at least one woman while women in your cohort are still free. Please pick a woman for the last place.');
      this.sql.exec('DELETE FROM holds WHERE cid = ? AND (slot = ? OR person = ?)', cid, slot, id);
      this.sql.exec('INSERT INTO holds VALUES (?, ?, ?, 0)', id, cid, slot);
      this.sql.exec('UPDATE holds SET exp = ? WHERE cid = ?', Date.now() + HOLD_MS, cid);
    } else if (what === 'drop') {
      this.sql.exec('DELETE FROM holds WHERE cid = ? AND person = ?', cid, Number(id));
    } else if (what === 'clear') {
      this.sql.exec('DELETE FROM holds WHERE cid = ?', cid);
    } else if (what === 'form') {
      const picks = this.rows('SELECT h.person, h.slot, p.desig FROM holds h JOIN people p ON p.id = h.person WHERE h.cid = ? ORDER BY h.slot', cid);
      if (self) picks.unshift({ person: me, slot: 0, desig: self.desig });
      if (picks.length !== TEAM) throw new Refuse(self ? `Please choose ${TEAM - 1} teammates. Picks are released after 5 minutes.` : `Your picks were released after 5 minutes. Please choose ${TEAM} people again.`);
      const band = this.bander();
      if (new Set(picks.map((p) => band(p.desig))).size > 1) throw new Refuse('Everyone in a group must be from the same cohort.');
      if (self?.gender !== 'F' && !this.rows("SELECT 1 FROM holds h JOIN traits t ON t.person = h.person WHERE h.cid = ? AND t.gender = 'F'", cid).length && this.womanFree(band(picks[0].desig), band)) throw new Refuse('Each group needs at least one woman while women in your cohort are still free.');
      const g = this.rows('INSERT INTO groups (cid, at) VALUES (?, ?) RETURNING no', cid, Date.now())[0];
      for (const p of picks) this.sql.exec('INSERT INTO members VALUES (?, ?, ?)', p.person, g.no, p.slot);
      const mem = this.board(); mem.groups.set(g.no, [g.no, ...picks.map((p) => p.person)]); mem.owners.set(g.no, cid);
      this.sql.exec('DELETE FROM holds WHERE cid = ?', cid);
      // Nobody else can still be picking these three, and none of them can go on picking for a group of their own.
      for (const p of picks) this.sql.exec('DELETE FROM holds WHERE person = ? OR cid = ?', p.person, Board.cid(p.person));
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
    this.mem = null;
  }

  // ---- what the organiser can do ----
  // Make a group (no number given) or change who is in one. The organiser may go past the cohort and one-woman rules,
  // but only by saying so (force), and never past "one group per person".
  setGroup(no, ids, force) {
    ids = Array.isArray(ids) ? ids.map(Number) : [];
    if (ids.length !== TEAM || new Set(ids).size !== TEAM || !ids.every(Number.isInteger)) throw new Refuse(`A group needs ${TEAM} different people.`);
    const who = ids.map((id) => this.rows('SELECT p.id, p.name, p.desig, t.gender, m.no FROM people p LEFT JOIN traits t ON t.person = p.id LEFT JOIN members m ON m.person = p.id WHERE p.id = ?', id)[0]);
    if (who.some((p) => !p)) throw new Refuse('One of those people is no longer on the list.');
    if (no !== null && !this.rows('SELECT 1 FROM groups WHERE no = ?', no).length) throw new Refuse(`Group ${no} no longer exists.`);
    const busy = who.find((p) => p.no && p.no !== no);
    if (busy) throw new Refuse(`${busy.name} is already in Group ${busy.no}. Remove them from that group first.`);
    const band = this.bander(); const warn = [];
    if (new Set(who.map((p) => band(p.desig))).size > 1) warn.push('it mixes Cohort 1 and Cohort 2');
    if (this.needWoman() && !who.some((p) => p.gender === 'F')) warn.push('it has no woman');
    if (warn.length && !force) return { warn: `This group breaks the usual rules: ${warn.join(' and ')}.` };
    if (no === null) no = this.rows("INSERT INTO groups (cid, at) VALUES ('organiser', ?) RETURNING no", Date.now())[0].no;
    else {
      // The person who formed it keeps the right to undo it only while they are still in it.
      const owner = this.rows('SELECT cid FROM groups WHERE no = ?', no)[0].cid;
      if (owner[0] !== '@' || !ids.includes(Number(owner.slice(1)))) this.sql.exec("UPDATE groups SET cid = 'organiser' WHERE no = ?", no);
      this.sql.exec('DELETE FROM members WHERE no = ?', no);
    }
    ids.forEach((id, slot) => {
      this.sql.exec('INSERT INTO members VALUES (?, ?, ?)', id, no, slot);
      this.sql.exec('DELETE FROM holds WHERE person = ? OR cid = ?', id, Board.cid(id));
    });
    this.mem = null;
    return { saved: no };
  }
  loadRoster(list, cats) {
    if (!Array.isArray(list) || !list.length) throw new Refuse('No names found in that list.');
    if (list.length > 20000) throw new Refuse('That list is too long (20,000 people at most).');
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
      const p = { name: clean(row.name), dept: clean(row.dept) || 'Other', desig: clean(row.desig) || 'Other', emp: clean(row.emp), loc: clean(row.loc), bu: clean(row.bu), email: mail(row.email), mobile: phone(row.mobile) };
      if (!p.name) continue;
      const ukey = (p.emp ? `#${p.emp}` : `${p.name}|${p.dept}|${p.desig}`).toLowerCase();
      if (seen.has(ukey)) { repeats.push(p.name); continue; }
      seen.add(ukey);
      traits.set(ukey, { age: [0, 1, 2, 3].includes(row.age) ? row.age : null, gender: ['M', 'F'].includes(row.gender) ? row.gender : null });
      const old = known.get(full(p));
      if (old?.length === 1 && incoming.get(full(p)).size === 1 && old[0].ukey !== ukey && !this.rows('SELECT 1 FROM people WHERE ukey = ?', ukey).length) {
        this.sql.exec('UPDATE people SET ukey = ? WHERE id = ?', ukey, old[0].id);
      }
      this.sql.exec(`INSERT INTO people (ukey, name, dept, desig, emp, loc, bu, email, mobile) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (ukey) DO UPDATE SET name = excluded.name, dept = excluded.dept, desig = excluded.desig, emp = excluded.emp, loc = excluded.loc,
          bu = excluded.bu, email = excluded.email, mobile = excluded.mobile`,
        ukey, p.name, p.dept, p.desig, p.emp, p.loc, p.bu, p.email, p.mobile);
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
    // The file's own Category column, one answer per designation
    for (const [desig, senior] of Object.entries(cats ?? {})) {
      if (clean(desig)) this.sql.exec('INSERT INTO bands (desig, senior) VALUES (?, ?) ON CONFLICT (desig) DO UPDATE SET senior = excluded.senior WHERE bands.byhand = 0', clean(desig).toLowerCase(), senior ? 1 : 0);
    }
    this.sql.exec("UPDATE meta SET v = 0 WHERE k = 'sample'"); // the score card lists people by age group and gender, so a new list always hides it
    this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'roster'");
    // Two people with one mobile number or email could be signed in as each other, so the organiser is told.
    const twice = (c) => this.rows(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM people WHERE ${c} != '' GROUP BY ${c} HAVING COUNT(*) > 1)`)[0].n;
    return { loaded: seen.size, repeats, kept, shared: [twice('mobile'), twice('email')] };
  }
  adminView() {
    const band = this.bander();
    return {
      open: this.open(), late: Date.now() >= FORM_END, joinKey: this.env.JOIN_KEY, watching: this.ctx.getWebSockets().length,
      days: this.scores().days,
      contacts: this.rows("SELECT SUM(mobile != '') AS mobile, SUM(email != '') AS email FROM people")[0],
      people: this.rows(`SELECT p.id, p.name, p.dept, p.desig, p.emp, p.loc, p.bu, m.no, m.slot, t.age, t.gender, (SELECT SUM(MIN(n, ${CAP})) FROM steps s WHERE s.person = p.id AND s.day >= ${START} AND s.day < ${START + LENGTH}) AS total
        FROM people p LEFT JOIN members m ON m.person = p.id LEFT JOIN traits t ON t.person = p.id ORDER BY p.name`).map((p) => ({ ...p, senior: band(p.desig) })),
      groups: this.rows('SELECT no, at FROM groups ORDER BY no'),
    };
  }
  admin(what, body) {
    // A light check the organiser page makes, so it only fetches the whole list when something changed
    if (what === 'pulse') return { pulse: [this.rows('SELECT COUNT(*) AS n, MAX(no) AS m FROM groups')[0], this.meta('roster'), this.meta('steps'), this.open()].map((x) => JSON.stringify(x)).join(), watching: this.ctx.getWebSockets().length };
    const before = what === 'state' || what === 'sheet' || what === 'score' ? null : this.shared();
    let extra = {};
    this.mem = null;
    if (what === 'roster') extra = this.loadRoster(body.people, body.cats);
    else if (what === 'steps') { extra = this.loadSteps(body.rows, body.more); if (body.more) return extra; }
    else if (what === 'score') return { score: this.score(Number(body.id), body.stream) };
    else if (what === 'sample') {
      this.sql.exec("UPDATE meta SET v = ? WHERE k = 'sample'", Number(body.id) || 0);
      this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'");
    }
    else if (what === 'sheet') return { ...this.adminView(), cells: this.rows('SELECT person, day, n FROM steps').map((c) => [c.person, c.day, c.n]) };
    else if (what === 'nosteps') { this.sql.exec('DELETE FROM steps'); this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'steps'"); }
    else if (what === 'open') {
      this.sql.exec("UPDATE meta SET v = ? WHERE k = 'open'", body.open ? (Date.now() >= FORM_END ? 2 : 1) : 0);
      if (!body.open) this.sql.exec('DELETE FROM holds');
    } else if (what === 'band') {
      const desig = clean(body.desig).toLowerCase();
      if (!desig) throw new Refuse('Please try that again.');
      this.sql.exec('INSERT INTO bands (desig, senior, byhand) VALUES (?, ?, 1) ON CONFLICT (desig) DO UPDATE SET senior = excluded.senior, byhand = 1', desig, body.senior ? 1 : 0);
      this.sql.exec("UPDATE meta SET v = v + 1 WHERE k = 'roster'");
    } else if (what === 'remove') this.removeGroup(Number(body.no));
    else if (what === 'group') { extra = this.setGroup(body.no == null ? null : Number(body.no), body.members, !!body.force); if (extra.warn) return extra; }
    else if (what === 'reset') {
      for (const t of ['members', 'groups', 'holds', "sqlite_sequence WHERE name = 'groups'"]) this.sql.exec(`DELETE FROM ${t}`);
    } else if (what !== 'state') throw new Refuse('Unknown action.');
    if (what !== 'state') this.changed(before);
    return { ...this.adminView(), ...extra };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      // Asked by the app itself (never reachable from outside): who is this employee number?
      if (path === '/who') {
        // By employee number, mobile number or official email, whichever YouMatter signed. A value two people share signs nobody in.
        const by = ['emp', 'mobile', 'email'].find((k) => url.searchParams.has(k));
        const v = by === 'mobile' ? phone(url.searchParams.get(by)) : clean(url.searchParams.get(by)).toLowerCase();
        const hit = by && v ? this.rows(`SELECT id FROM people WHERE ${by === 'emp' ? 'lower(emp)' : by} = ? LIMIT 2`, v) : [];
        return Response.json({ id: hit.length === 1 ? hit[0].id : 0 });
      }
      if (path.startsWith('/api/admin/')) {
        if (request.method !== 'POST') throw new Refuse('Not found.');
        const body = await request.json();
        return Response.json(this.ctx.storage.transactionSync(() => this.admin(path.slice(11), body)));
      }
      if (path === '/api/people') {
        // Compact: each function, job level, location and business unit is written once, and people point at them by number.
        // Mobile numbers and email addresses are never part of this.
        const band = this.bander(); const lists = [[], [], [], []]; const at = lists.map(() => new Map());
        const no = (i, v) => { if (!at[i].has(v)) { at[i].set(v, lists[i].length); lists[i].push(v); } return at[i].get(v); };
        const people = this.rows('SELECT p.id, p.name, p.dept, p.desig, p.loc, p.bu, p.emp, t.age, t.gender FROM people p LEFT JOIN traits t ON t.person = p.id ORDER BY p.name COLLATE NOCASE')
          .map((p) => [p.id, p.name, no(0, p.dept), no(1, p.desig), no(2, p.loc ?? ''), { F: 1, M: 2 }[p.gender] ?? 0, p.age ?? -1, band(p.desig), no(3, p.bu ?? ''), p.emp ?? '']);
        return Response.json({ roster: this.meta('roster'), woman: this.needWoman() ? 1 : 0, depts: lists[0], desigs: lists[1], locs: lists[2], bus: lists[3], people });
      }
      if (path === '/api/scores') return Response.json(this.totals());
      if (path === '/api/sample') return Response.json(this.score(this.meta('sample'), url.searchParams.get('stream') ?? undefined));
      // x-person is set by the app after it has checked the YouMatter sign-in; visitors cannot send it themselves.
      const me = Number(request.headers.get('x-person')) || 0;
      if (me && !this.rows('SELECT 1 FROM people WHERE id = ?', me).length) return Response.json({ error: 'Please open the Step Challenge again from the YouMatter app.', signin: 1 }, { status: 401 });
      const cid = me ? Board.cid(me) : request.headers.get('x-client') || url.searchParams.get('c') || '';
      if (!me && !/^[\w-]{16,64}$/.test(cid)) throw new Refuse('Please reload the page.');
      if (path === '/api/live') {
        if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a live connection', { status: 426 });
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server, [cid]);
        server.serializeAttachment({ cid });
        server.send(JSON.stringify(this.view(cid)));
        return new Response(null, { status: 101, webSocket: client });
      }
      if (path === '/api/state') return Response.json(this.view(cid));
      if (path === '/api/act' && request.method === 'POST') {
        const body = await request.json();
        const before = this.shared();
        let out;
        try {
          out = this.ctx.storage.transactionSync(() => this.act(cid, body, me));
        } catch (e) {
          this.mem = null; // re-read after anything that was rolled back
          if (!(e instanceof Refuse)) throw e;
          return Response.json({ error: e.message, state: this.view(cid) }, { status: 409 });
        }
        await this.schedule();
        this.changed(before);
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
