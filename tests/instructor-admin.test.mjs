// The instructor's admin tools: cash given or taken, and multiplayer on or off for one founder.
//   A1  the engine: adminCash gives, takes no more than the run holds, refuses nonsense, and leaves a ledger row and a note
//   A2  a student applies a grant once, only from the instructor, only when it is addressed to them
//   A3  multiplayer off: the founder forgets and ignores classmates and their offers, their snapshot goes to the instructor alone; on brings it back
//   A4  the instructor's session: grant and setVisible send what the student expects, refuse bad input, and a hidden founder who comes back is hidden again
//   A5  the relay lets only the instructor send grant and visible, and delivers them to the founder they are addressed to alone
//   A6  the dashboard: every real student's row has an amount, Give, Take and the visibility switch; a demo student has none
// Run: node --test tests/instructor-admin.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const { Session } = await import('../js/session.js');
const { Game } = await import('../js/engine.js');
const { adminCell } = await import('../js/ui/instructor.js');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const J = (o) => JSON.parse(JSON.stringify(o));
const fromTeacher = (m) => ({ from: 'TEACH', role: 'instructor', ...m });

const student = (pid = 'V') => { store.clear(); const s = new Session(); s.pid = pid; s.mode = 'student'; s.startGame({ perks: ['pro'], specialty: 'ops', handle: pid }); const out = []; s.room = { send: (m) => out.push(m), close() {}, kind: 'local', state: 'open' }; s.roomInfo = { code: 'ADM1', relay: '', role: 'student' }; s.instructorPid = 'TEACH'; s.instructorSeen = Date.now(); return { s, out }; };
const teacher = () => { store.clear(); const s = new Session(); s.pid = 'TEACH'; s.mode = 'instructor'; const out = []; s.room = { send: (m) => out.push(m), close() {}, kind: 'local', state: 'open' }; s.roomInfo = { code: 'ADM1', relay: '', role: 'instructor' }; return { s, out }; };
const snapMsg = (from) => J({ t: 'snap', from, role: 'student', handle: from, snap: { pid: from, handle: from, nw: 10 } });

test('A1: adminCash gives cash, takes no more than the run holds, refuses nonsense, and leaves a ledger row and a note', () => {
  const g = new Game({ perks: ['pro'], seed: 3, handle: 'V', pid: 'V' }); g.s.cash = 100;
  const up = g.adminCash(250); assert.equal(up.ok, true); assert.equal(up.applied, 250); assert.equal(g.s.cash, 350);
  const down = g.adminCash(-1000); assert.equal(down.ok, true); assert.equal(down.applied, -350, 'it takes what there is, not more'); assert.equal(g.s.cash, 0, 'and never drives cash negative');
  assert.equal(g.adminCash(-5).ok, false, 'nothing left to take');
  for (const bad of [0, NaN, Infinity, 'x', 1e9, null]) assert.equal(g.adminCash(bad).ok, false, `${bad} is refused`);
  assert.deepEqual(g.s.ledger.filter((r) => r.type === 'admin').map((r) => r.amt), [250, -350], 'one ledger row each');
  assert.ok(g.s.news.some((n) => /Your instructor gave you \$250/.test(n.text)) && g.s.news.some((n) => /Your instructor took \$350/.test(n.text)), 'and the founder is told');
  g.s.over = true; assert.equal(g.adminCash(10).ok, false, 'a run that is over is left alone');
});

test('A2: a student applies a grant once, only from the instructor, and only when it is addressed to them', () => {
  const { s } = student('V'), cash0 = s.game.s.cash;
  s._onMsg(J(fromTeacher({ t: 'grant', to: 'V', amount: 250, id: 'g1' }))); assert.equal(s.game.s.cash, cash0 + 250);
  s._onMsg(J(fromTeacher({ t: 'grant', to: 'V', amount: 250, id: 'g1' }))); assert.equal(s.game.s.cash, cash0 + 250, 'the same message twice is applied once');
  s._onMsg(J({ t: 'grant', from: 'EVIL', role: 'student', to: 'V', amount: 9999, id: 'g2' })); assert.equal(s.game.s.cash, cash0 + 250, 'a classmate cannot grant');
  s._onMsg(J({ t: 'grant', from: 'EVIL', role: 'instructor', to: 'V', amount: 9999, id: 'g3' })); assert.equal(s.game.s.cash, cash0 + 250, 'nor can one who claims to be the instructor when the instructor is known');
  s._onMsg(J(fromTeacher({ t: 'grant', to: 'OTHER', amount: 500, id: 'g4' }))); assert.equal(s.game.s.cash, cash0 + 250, 'a grant for another founder is not mine (the same-browser room has no relay to keep it back)');
  s._onMsg(J(fromTeacher({ t: 'grant', to: 'V', amount: -100, id: 'g5' }))); assert.equal(s.game.s.cash, cash0 + 150, 'a negative amount takes');
  s._onMsg(J(fromTeacher({ t: 'grant', to: 'V', amount: 'lots', id: 'g6' }))); assert.equal(s.game.s.cash, cash0 + 150, 'a made-up amount does nothing');
});

test('A3: with multiplayer off a founder forgets and ignores classmates and their offers, their snapshot goes to the instructor alone, and on brings it back', () => {
  const { s, out } = student('V');
  s._onMsg(snapMsg('P2')); assert.ok(s.peers.has('P2'), 'a classmate is known');
  s._onMsg(J(fromTeacher({ t: 'visible', to: 'V', visible: false })));
  assert.equal(s.mpHidden, true); assert.ok(!s.peers.has('P2'), 'and forgotten');
  s._onMsg(snapMsg('P3')); assert.ok(!s.peers.has('P3'), 'a classmate who speaks now is not heard');
  s._onMsg(J({ t: 'offer', from: 'P3', role: 'student', to: 'V', offer: { id: 'OP3-1' } })); assert.equal(s.incoming.length, 0, 'nor an offer');
  out.length = 0; s._sendSnap(true);
  assert.equal(out.length, 1); assert.equal(out[0].t, 'snap'); assert.equal(out[0].to, 'TEACH', 'the snapshot is addressed to the instructor alone');
  assert.equal(s.propose({ to: 'P2', giveIds: [], want: { assets: [], cash: 1 } }).ok, false, 'and there is no one to trade with');
  s._onMsg(J(fromTeacher({ t: 'visible', to: 'V', visible: true })));
  assert.equal(s.mpHidden, false); out.length = 0; s._sendSnap(true); assert.equal(out.at(-1).to, undefined, 'the snapshot goes to the room again');
  s._onMsg(snapMsg('P3')); assert.ok(s.peers.has('P3'), 'and classmates are heard');
  s._onMsg(J({ t: 'visible', from: 'EVIL', role: 'student', to: 'V', visible: false })); assert.equal(s.mpHidden, false, 'a classmate cannot switch it');
  // a snapshot addressed to someone else is not this founder's to read
  s._onMsg(J({ ...snapMsg('P4'), to: 'ELSE' })); assert.ok(!s.peers.has('P4'));
});

test('A4: the instructor\'s grant and setVisible send what the student expects, refuse bad input, and a hidden founder who comes back is hidden again', () => {
  const { s, out } = teacher();
  s._onMsg(snapMsg('V'));
  const r = s.grant('V', 150); assert.equal(r.ok, true); assert.deepEqual({ t: out[0].t, to: out[0].to, amount: out[0].amount }, { t: 'grant', to: 'V', amount: 150 }); assert.match(out[0].id, /^adm-/);
  assert.equal(s.grant('V', -40).ok, true); assert.equal(out[1].amount, -40);
  for (const bad of [0, NaN, 'x', 5e6]) assert.equal(s.grant('V', bad).ok, false); assert.equal(s.grant('', 5).ok, false); assert.equal(out.length, 2, 'refused amounts are not sent');
  assert.deepEqual(s.adminLog.map((x) => x.amount), [-40, 150]);
  out.length = 0; assert.equal(s.setVisible('V', false).ok, true); assert.deepEqual(out, [{ t: 'visible', to: 'V', visible: false }]); assert.equal(s.isHidden('V'), true);
  out.length = 0; s._onMsg(J({ t: 'hello', from: 'V', role: 'student', handle: 'V' })); assert.ok(out.some((m) => m.t === 'visible' && m.to === 'V' && m.visible === false), 'a founder who comes back is told again');
  out.length = 0; s.setVisible('V', true); assert.equal(s.isHidden('V'), false); assert.equal(out[0].visible, true);
  const st = student('W').s; assert.equal(st.grant('V', 5).ok, false, 'a student cannot grant'); assert.equal(st.setVisible('V', false).ok, false);
});

const haveRelay = existsSync(join(ROOT, 'server/node_modules/ws'));
test('A5: the relay lets only the instructor send grant and visible, and delivers them to the founder they are addressed to alone', { skip: !haveRelay && 'run npm install in server/', timeout: 30000 }, async () => {
  const { createRelay } = await import('../server/relay.mjs');
  const relay = createRelay({ env: { PORT: '0' }, log: () => {} }), port = await relay.listen(0), KEY = 'key-0000000000000000';
  const open = (pid, role) => new Promise((res) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/?room=ADMR&pid=${pid}&key=${KEY}${role ? '&role=' + role : ''}`); ws.got = []; ws.addEventListener('message', (e) => ws.got.push(JSON.parse(e.data))); ws.addEventListener('open', () => res(ws)); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const teach = await open('TEACH', 'instructor'), a = await open('A'), b = await open('B');
    a.send(JSON.stringify({ t: 'grant', to: 'B', amount: 5, id: 'x1' })); a.send(JSON.stringify({ t: 'visible', to: 'B', visible: false })); await wait(200);
    assert.ok(!b.got.some((m) => m.t === 'grant' || m.t === 'visible'), 'a student cannot send either');
    teach.send(JSON.stringify({ t: 'grant', to: 'B', amount: 75, id: 'x2' })); teach.send(JSON.stringify({ t: 'visible', to: 'A', visible: false })); await wait(250);
    const g = b.got.find((m) => m.t === 'grant'); assert.ok(g && g.amount === 75 && g.role === 'instructor' && g.from === 'TEACH', JSON.stringify(b.got));
    assert.ok(!a.got.some((m) => m.t === 'grant'), 'a grant addressed to B does not reach A'); assert.ok(a.got.some((m) => m.t === 'visible' && m.visible === false), 'a visible addressed to A reaches A'); assert.ok(!b.got.some((m) => m.t === 'visible'), 'and not B');
    for (const ws of [teach, a, b]) ws.close();
  } finally { await relay.close(); }
});

test('A6: every real student\'s row has an amount, Give, Take and the visibility switch, a demo student has none, and a hidden one says so', () => {
  const S = { isHidden: (p) => p === 'H' };
  const row = adminCell(S, { pid: 'V1', handle: 'Ana', synth: false });
  assert.match(row, /<label class="sr" for="amt-V1">[^<]*Ana<\/label><input id="amt-V1"[^>]*type="number"[^>]*data-amt/); assert.match(row, /data-act="give" data-pid="V1"/); assert.match(row, /data-act="take" data-pid="V1"/);
  assert.match(row, /data-act="vis" data-pid="V1" data-visible="true" aria-pressed="true"[^>]*>Visible</);
  assert.match(adminCell(S, { pid: 'H', handle: 'Hid' }), /data-visible="false" aria-pressed="false"[^>]*>Hidden</);
  assert.doesNotMatch(adminCell(S, { pid: 'D1', handle: 'Demo', synth: true }), /data-act/); assert.match(adminCell(S, { pid: 'X<y', handle: '<b>' }), /X&lt;y/, 'escaped');
});
