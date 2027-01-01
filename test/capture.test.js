// Notes, reminders and tasks: what is read from the words, what the watch is told, what is sent on.
const test = require('node:test');
const assert = require('node:assert');
const capture = require('../src/pkjs/capture');
const tasks = require('../src/pkjs/tasks');

const NOW = new Date(2026, 11, 30, 14, 0); // a Wednesday
const read = (t) => capture.read(t, NOW);

function world(answer) {
  const store = {}, sent = [], asked = [];
  let n = 0;
  const env = {
    send: (m) => sent.push(m),
    request: (method, path, body, done) => { asked.push({ method, path, body, done }); const a = answer && answer(method, path, body); if (a) done(a[0], a[1]); },
    wait: () => {}, load: (k, d) => (k in store && store[k] !== null ? JSON.parse(store[k]) : d), save: (k, v) => { store[k] = JSON.stringify(v); },
    clock: (d) => d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'),
    now: () => NOW, log: () => {}, setTimeout: () => 1, id: () => 'id' + (++n), changed: () => {},
  };
  return { env, sent, asked, store, cards: () => sent.filter((m) => m.CARD).map((m) => m.CARD.split('\n')) };
}
const saved = (m, p, b) => (p === '/capture' ? [200, { ok: true, items: [{ id: 'w-' + b.id + '-00', lists: [] }] }] : [200, { ok: true }]);

test('reads a reminder with its day and time', () => {
  const c = read('Remind me to call mum at 5pm tomorrow.');
  assert.equal(c.kind, 'reminder');
  assert.equal(c.title, 'Call mum');
  assert.deepEqual(c.when.time, { h: 17, m: 0 });
  assert.equal(c.when.day.getDate(), 31);
});

test('a note keeps every word', () => {
  assert.equal(read('note that the shop shuts at 5pm on friday').title, 'The shop shuts at 5pm on friday');
});

test('questions and other requests are left alone', () => {
  ['why is the sky blue', 'remind me what she said', 'set a timer for 5 minutes'].forEach((t) => {
    const c = read(t);
    assert.ok(!c || c.ask, t);
  });
});

test('a card at once, settled when it is saved, with a buzz on the watch', () => {
  const w = world(saved);
  capture.create(w.env).save(read('remind me to call mum at 5pm tomorrow'), 7);
  assert.deepEqual(w.cards().map((c) => c[0]), ['2', '1']);
  assert.deepEqual(w.cards()[1].slice(1), ['reminder', 'Reminder set', 'Call mum', 'Tomorrow 17:00', 'Tomorrow\'s list']);
  assert.equal(w.sent[0].RINGS, '+\t' + new Date(2026, 11, 31, 17).getTime() / 1000 + '\tCall mum');
  assert.deepEqual(w.env.load('bedroq.outbox', []), []);
});

test('a note goes to the inbox and to notes', () => {
  const w = world(saved);
  capture.create(w.env).save(read('note that the key is under the mat'), 7);
  const body = w.asked[0].body;
  assert.equal(body.note, 'The key is under the mat');
  assert.equal(body.pieces[0].kind, 'note');
  assert.equal(w.cards()[1][5], 'Inbox and Notes');
});

test('offline: kept, said so, and sent once with the same id later', () => {
  let online = false;
  const w = world((m, p, b) => (online ? saved(m, p, b) : [0, null]));
  const c = capture.create(w.env);
  c.save(read('remind me to buy milk'), 7);
  assert.equal(w.cards()[1][0], '3');
  assert.equal(c.waiting(), 1);
  online = true;
  c.flush();
  assert.equal(c.waiting(), 0);
  const ids = w.asked.filter((a) => a.path === '/capture').map((a) => a.body.id);
  assert.deepEqual(ids, ['id1', 'id1']);
});

test('undo takes back the buzz and the item, even when the item lands later', () => {
  const w = world(null);
  const c = capture.create(w.env);
  c.save(read('remind me to call mum at 5pm tomorrow'), 7);
  let ok;
  c.undo(7, (v) => { ok = v; });
  assert.match(w.sent[1].RINGS, /^-\t/);
  w.asked[1].done(200, { ok: false });
  assert.equal(ok, true);
  w.asked[0].done(200, { ok: true, items: [] });
  assert.equal(w.asked[2].path, '/undo');
  assert.equal(w.cards().length, 1); // no "saved" after it was taken back
});

test('undo while offline is remembered', () => {
  let online = false;
  const w = world((m, p, b) => (online ? saved(m, p, b) : [0, null]));
  const c = capture.create(w.env);
  c.save(read('remind me to buy milk'), 7);
  c.undo(7, () => {});
  online = true;
  c.flush();
  assert.equal(w.asked[w.asked.length - 1].path, '/undo');
  assert.deepEqual(w.env.load('bedroq.undos', []), []);
  assert.equal(w.asked.filter((a) => a.path === '/capture').length, 1);
});

test('a reminder moved or finished on the Mac moves or stops on the watch', () => {
  const w = world(saved);
  const c = capture.create(w.env);
  c.save(read('remind me to call mum at 5pm tomorrow'), 7);
  w.sent.length = 0;
  c.settle([{ id: 'w-id1-00', title: 'Call mum', date: '2026-12-31', time: '18:00' }], []);
  assert.deepEqual(w.sent[0].RINGS.split('\n').map((l) => l[0]), ['-', '+']);
  c.settle([], ['w-id1-00']);
  assert.equal(w.sent[1].RINGS[0], '-');
});

const LIST = [{ id: 'a', title: 'Essay', kind: 'task', date: '2026-12-30', time: '17:00' }, { id: 'b', title: 'Basil', kind: 'task', date: '2026-12-30' }];
const listed = { ok: true, view: 'today', items: LIST, total: 2, counts: { today: 2, late: 0, inbox: 1 } };

test('a tick made while the fresh list was on its way still counts', () => {
  const w = world(null);
  const t = tasks.create(w.env);
  w.env.save('bedroq.tasks', { day: NOW.toDateString(), res: listed });
  t.list('today', 0);
  const token = w.sent[0].TASKS.split('\t')[0];
  w.asked[0].done(200, listed);
  assert.equal(w.sent.filter((m) => m.TASKS).length, 1);
  t.act(token + '\t1\tdone');
  assert.deepEqual(w.asked[1].body, { id: 'b', op: 'done' });
});

test('a tick on a list that has changed since does nothing to the wrong task', () => {
  const w = world(null);
  const t = tasks.create(w.env);
  t.list('today', 0);
  w.asked[0].done(200, listed);
  const token = w.sent[0].TASKS.split('\t')[0];
  t.list('today', 0);
  w.asked[1].done(200, Object.assign({}, listed, { items: [LIST[1]], total: 1 }));
  t.act(token + '\t0\tdone');
  assert.equal(w.asked[2].method, 'GET');
});

test('"Which one?" moves the one picked, not ticks it off', () => {
  const w = world(null);
  const t = tasks.create(w.env);
  t.speak(tasks.ask('move the dentist to friday at 3pm', NOW), 9, () => assert.fail('found nothing'));
  w.asked[0].done(200, { ok: false, error: 'which', items: LIST });
  assert.match(w.sent[0].TASKS, /^\d+\tWhich one\?/);
  t.act(w.sent[0].TASKS.split('\t')[0] + '\t0\tpick');
  assert.deepEqual(w.asked[1].body, { id: 'a', op: 'when', date: '2027-01-01', time: '15:00' });
  w.asked[1].done(200, { ok: true, item: LIST[0] });
  assert.equal(w.cards()[0][2], 'Moved');
  assert.equal(w.sent[1].REQ_ID, 9);
});

test('the Space and what is due soon, by voice', () => {
  assert.deepEqual(tasks.ask('show my space', NOW), { op: 'list', view: 'space' });
  assert.deepEqual(tasks.ask("what's on the space?", NOW), { op: 'list', view: 'space' });
  assert.deepEqual(tasks.ask("what's due soon", NOW), { op: 'list', view: 'soon' });
  assert.deepEqual(tasks.ask('put the essay on my space', NOW), { op: 'space', name: 'the essay' });
  assert.deepEqual(tasks.ask('take the dentist off the space', NOW), { op: 'unspace', name: 'the dentist' });
  assert.equal(tasks.ask('how big is space', NOW), null);
});

test('a row says how close it is, whether it is a step, and whether it is on the Space', () => {
  const w = world(null);
  const t = tasks.create(w.env);
  t.list('space', 0);
  w.asked[0].done(200, { ok: true, view: 'space', total: 3, counts: { today: 1, late: 0, inbox: 0 }, items: [
    { id: 'a', title: 'Essay', kind: 'task', heat: 'soon', space: true },
    { id: 'b', title: 'Outline', kind: 'task', heat: 'none', sub: true },
    { id: 'c', title: 'Milk', kind: 'task', heat: 'late', late_since: '2026-12-20', space: true }] });
  assert.deepEqual(w.sent[0].TASKS.split('\n').slice(1).map((l) => l.split('\t')[0]), ['Hp', '-s', 'Lp']);
  const token = w.sent[0].TASKS.split('\t')[0];
  t.act(token + '\t2\tunspace');
  assert.deepEqual(w.asked[1].body, { id: 'c', op: 'unspace' });
});
