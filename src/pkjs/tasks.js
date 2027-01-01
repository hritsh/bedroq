// Bedroq: looking at the list on the Mac and changing it by voice or from the Tasks screen.
// ask(text) says what was wanted, or null; create(env) talks to the bridge.

var brand = require('./brand');
var capture = require('./capture');
var times = require('./when');

var CACHE = 'bedroq.tasks'; // the last Today list, so the screen opens at once
var SHOWN = 16;
var TITLES = { today: 'Today', tomorrow: 'Tomorrow', week: 'This week', late: 'Late', inbox: 'Inbox', all: 'All tasks', ideas: 'Ideas', space: 'The Space', soon: 'Due soon' };
var HEAT = { late: 'L', soon: 'H', today: 'T', tomorrow: 'M', week: 'W' }; // the watch draws them in the Mac's colours

var LEAD = new RegExp('^(?:(?:ok|okay|hey|hi|' + brand.wake + '|please|can you|could you|will you|so|and)[,.\\s]+)*(?:(?:show|tell|give|read)\\s+me\\s+)?', 'i');
var THINGS = '(?:tasks?|to[\\s-]?dos?(?:\\s+lists?)?|task\\s+list|list|reminders\\s+list|plate|inbox|bedroq|bedrock)';
var DAY = '(?:\\s+(?:for\\s+|from\\s+|due\\s+)?(today|tonight|tomorrow|this week|the week))?';
var LOOKS = [
  new RegExp('^(?:what(?:\'s|s| is| are)?|what do i have|do i have (?:anything|something)|is there anything|anything)\\s+(?:(?:left|still|due)\\s+)?(?:on|in)\\s+(?:my\\s+|the\\s+)?(' + THINGS + ')' + DAY + '$', 'i'),
  new RegExp('^(?:(?:show|list|open|see|check|view|read|get)\\s+)?(?:(?:all\\s+)?(?:of\\s+)?my\\s+|the\\s+|all\\s+(?:my\\s+)?)?(' + THINGS + ')' + DAY + '$', 'i'),
  new RegExp('^(?:what|which)\\s+(tasks?|to[\\s-]?dos?|things)\\s+(?:do i have|are (?:there|due|left)|have i got)(?:\\s+(?:left|to do|due))?' + DAY + '$', 'i'),
  new RegExp('^what\\s+(?:do i (?:have|need|got)|have i got|should i|am i supposed|is there|\'s left|is left)()(?:\\s+(?:to\\s+)?(?:do|left|due|get done|to do))*(?:\\s+(?:now|next))?' + DAY + '$', 'i'),
  new RegExp('^(?:what(?:\'s|s| is)|anything|is anything|show me what(?:\'s|s| is))\\s+()due' + DAY + '$', 'i')
];
var LATE = /^(?:what(?:'s|s| is| am i| tasks are)?|anything|is anything|show|list|my)\s*(?:my\s+|me\s+)?(?:late|overdue|running late|behind)(?:\s+(?:on|tasks?|to[\s-]?dos?))?$/i;
var SPACE = /^(?:(?:show|open|see|check|view|get|list|what(?:'s|s| is))\s+(?:me\s+)?(?:on\s+)?)?(?:my\s+|the\s+)?space$/i;
var SOON = /^(?:(?:show|list|see|check|what(?:'s|s| is))\s+(?:me\s+)?)?(?:due|coming up)(?:\s+soon)?$/i;
var PUT = /^(?:put|place|add|pin|stick|throw)\s+(.+?)\s+(?:on|onto|in|into|to)\s+(?:my\s+|the\s+)?space$/i;
var TAKE = /^(?:take|remove|clear|get|pull)\s+(.+?)\s+(?:off|from|out of)\s+(?:of\s+)?(?:my\s+|the\s+)?space$/i;
var DONE = [
  /^(?:mark|check|tick|cross|set)\s+(?:off\s+)?(.+?)\s+(?:as\s+)?(?:done|complete|completed|finished|off)$/i,
  /^(?:check|tick|cross)\s+off\s+(.+)$/i,
  /^complete\s+(.+)$/i,
  /^i(?:'m| am|'ve| have)?\s+(?:just\s+)?(?:already\s+)?(?:did|done|finished|completed)\s+(?:with\s+)?(.+)$/i,
  /^(?:done|finished)\s+(?:with\s+)?(.+)$/i,
  /^(.+?)\s+is\s+(?:done|finished|complete|completed)$/i
];
var MOVE = /^(?:move|push|reschedule|postpone|shift|change|bump)\s+(.+)$/i;
var NOT_TASKS = /\b(?:alarms?|timers?|meetings?|events?|calendar|emails?|messages?|lights?|volume|songs?|music|threads?|chats?)\b/i;

function clean(text) {
  return String(text || '').replace(/[\u2018\u2019]/g, '\'').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
}

function viewOf(thing, day) {
  day = String(day || '').toLowerCase();
  if (/inbox/i.test(thing)) return 'inbox';
  return day === 'tomorrow' ? 'tomorrow' : /week/.test(day) ? 'week' : 'today';
}

function ask(text, now) {
  var t = clean(text).replace(LEAD, '');
  var m, i;
  if (LATE.test(t)) return { op: 'list', view: 'late' };
  if (SPACE.test(t)) return { op: 'list', view: 'space' };
  if (SOON.test(t)) return { op: 'list', view: 'soon' };
  if ((m = PUT.exec(t))) return { op: 'space', name: m[1] };
  if ((m = TAKE.exec(t))) return { op: 'unspace', name: m[1] };
  for (i = 0; i < LOOKS.length; i++) {
    if ((m = LOOKS[i].exec(t))) return { op: 'list', view: viewOf(m[1], m[2]) };
  }
  if (NOT_TASKS.test(t)) return null;
  for (i = 0; i < DONE.length; i++) {
    if ((m = DONE[i].exec(t)) && !/^(?:it|that|this|here|there|what.*|i|we|you|everything|all|nothing)$/i.test(m[1])) return { op: 'done', name: m[1] };
  }
  if ((m = MOVE.exec(t))) {
    var w = times.find(m[1].replace(/\s+to\s+(?=\S+(?:\s\S+){0,5}$)/i, ' '), now);
    if (w && w.rest && !w.several && !w.past) return { op: 'when', name: w.rest, when: w };
  }
  return null;
}

function pad(n) { return (n < 10 ? '0' : '') + n; }

// env: send, request, load, save, clock, now, changed(items, gone) for what buzzes on the watch.
function create(env) {
  var shown = { token: 0, view: '', items: [] };
  var asked = 0;
  var choosing = null; // { op, date, time, requestId, words }: what "Which one?" is for

  function when(item, view) {
    var now = env.now();
    var w = capture.itemWhen(item, now);
    if (!w) return (item.lists || [])[0] || (item.kind !== 'task' ? item.kind.charAt(0).toUpperCase() + item.kind.slice(1) : '');
    var time = w.time ? env.clock(new Date(w.day.getFullYear(), w.day.getMonth(), w.day.getDate(), w.time.h, w.time.m)) : '';
    if (item.late_since) {
      var since = capture.itemWhen({ date: item.late_since }, now);
      return 'Late' + (since ? ', ' + capture.dayWords(since.day, now) : '');
    }
    if (view === 'today' || view === 'tomorrow') return time || (item.lists || [])[0] || '';
    return capture.whenWords(w, now, env.clock);
  }

  // First line: token, title, how many more there are. Then one task a line: flags, words, when.
  // The token stays the same while the watch is showing these very rows, so a tick made while the
  // fresh copy was on its way still counts. { text, same }
  function pack(res, title) {
    var items = (res.items || []).slice(0, SHOWN), used = 0, lines = [];
    items.every(function (it) {
      var flag = it.kind !== 'task' ? 'N' : HEAT[it.heat] || (it.late_since ? 'L' : '-');
      var line = flag + (it.sub ? 's' : '') + (it.space ? 'p' : '') + '\t' + capture.cut(it.title, 72).replace(/\t/g, ' ') + '\t' + capture.cut(when(it, res.view), 24);
      used += line.length + 1;
      if (used >= 1150) return false;
      lines.push(line);
      return true;
    });
    var rows = [title + '\t' + Math.max(0, (res.total || lines.length) - lines.length)].concat(lines).join('\n');
    items = items.slice(0, lines.length);
    var ids = items.map(function (it) { return it.id; }).join(' ');
    var same = rows === shown.rows && ids === shown.ids;
    shown = { token: same ? shown.token : (shown.token % 30000) + 1, view: res.view, items: items, rows: rows, ids: ids };
    return { text: shown.token + '\t' + rows, same: same };
  }

  function stats(res) {
    if (!res.counts) return;
    env.send({ STATS: res.counts.today + '\t' + res.counts.late + '\t' + res.counts.inbox });
  }

  // Sends a list to the watch: the kept one at once, then the fresh one if it differs.
  function kept(view) { return view === 'today' ? CACHE : view === 'space' ? CACHE + '.space' : ''; }
  function forget() { env.save(CACHE, null); env.save(CACHE + '.space', null); }

  function list(view, requestId) {
    view = TITLES[view] ? view : 'today';
    var mine = ++asked;
    var cached = kept(view) ? env.load(kept(view), null) : null;
    var day = env.now().toDateString();
    var sent = false;
    function push(res) {
      var body = pack(res, TITLES[view]);
      if (sent && body.same) return;
      sent = true;
      var msg = { TASKS: body.text };
      if (requestId) { msg.REQ_ID = requestId; requestId = 0; }
      env.send(msg);
    }
    if (cached && cached.day === day && cached.res) push(cached.res);
    env.request('GET', '/tasks?view=' + view, null, function (status, res) {
      if (status === 200 && res && res.ok) {
        if (kept(view)) env.save(kept(view), { day: day, res: res });
        if (mine === asked) push(res);
        stats(res);
        return;
      }
      if (mine === asked && !sent) {
        var msg = { TASKS: '!Can\'t reach your list. Check the phone\'s connection.' };
        if (requestId) msg.REQ_ID = requestId;
        env.send(msg);
      }
    }, 9000);
  }

  // Quietly, when Bedroq opens: the counts for the home screen and a warm copy of Today.
  function warm() {
    env.request('GET', '/tasks?view=today', null, function (status, res) {
      if (status !== 200 || !res || !res.ok) return;
      env.save(CACHE, { day: env.now().toDateString(), res: res });
      stats(res);
    }, 9000);
  }

  function change(body, done) {
    env.request('POST', '/task', body, function (status, res) {
      if (status === 200 && res && res.ok && res.item) {
        if (body.op === 'done') env.changed([], [res.item.id]);
        else env.changed([res.item], []);
        forget();
      }
      done(status, res);
    }, 9000);
  }

  // Select on the Tasks screen: "token<tab>row<tab>op".
  function act(text) {
    var p = String(text).split('\t');
    var item = +p[0] === shown.token ? shown.items[+p[1]] : null;
    if (p[2] === 'pick') {
      if (item && choosing) finish(choosing.a, { id: item.id, op: choosing.body.op, date: choosing.body.date, time: choosing.body.time }, choosing.requestId, item.title);
      choosing = null;
      return;
    }
    if (!item) { list(shown.view || 'today'); return; }
    change({ id: item.id, op: p[2] }, function (status, res) {
      if (status === 200 && res && res.ok) { warm(); return; }
      env.send({ TASKS: '!That didn\'t save. Check the phone\'s connection.' });
    });
  }

  // "Mark the essay done", "move the dentist to Friday". otherwise() when nothing on the list fits.
  function speak(a, requestId, otherwise) {
    var body = { op: a.op, name: a.name };
    if (a.op === 'when') {
      body.date = a.when.day.getFullYear() + '-' + pad(a.when.day.getMonth() + 1) + '-' + pad(a.when.day.getDate());
      if (a.when.time) body.time = pad(a.when.time.h) + ':' + pad(a.when.time.m);
    }
    finish(a, body, requestId, a.name, otherwise);
  }

  function finish(a, body, requestId, name, otherwise) {
    change(body, function (status, res) {
      if (status === 200 && res && res.ok) {
        var words = a.op === 'when' ? capture.whenWords(a.when, env.now(), env.clock) : '';
        var said = { done: ['done', 'Done!', 'Ticked off your list'], when: ['moved', 'Moved', ''],
          space: ['moved', 'On the Space', ''], unspace: ['moved', 'Off the Space', ''] }[a.op];
        env.send({ REQ_ID: requestId, CARD: capture.card(1, said[0], said[1], res.item.title, words, said[2]) });
        warm();
        return;
      }
      if (status === 200 && res && res.error === 'which') {
        choosing = { a: a, body: body, requestId: requestId };
        env.send({ REQ_ID: requestId, TASKS: pack({ view: 'which', items: res.items, total: res.items.length }, 'Which one?').text });
        return;
      }
      if (status === 200 && res && res.error === 'none' && otherwise) { otherwise(); return; }
      env.send({ REQ_ID: requestId, CARD: capture.card(0, 'done', 'Didn\'t save', name, '', status ? 'The list said no' : 'No connection') });
    });
  }

  return { list: list, warm: warm, act: act, speak: speak, change: change };
}

module.exports = { ask: ask, create: create };
