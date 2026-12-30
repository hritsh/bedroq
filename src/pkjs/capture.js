// Bedroq: notes, reminders, tasks and ideas said to the watch, straight into bedroq (the list on
// the Mac) through the bridge on the Air. Times are read here, on the phone, so the card on the
// watch is up before the network answers. The bridge saves each capture once per id, so anything
// that may not have arrived is simply sent again, now or the next time Bedroq opens.

var brand = require('./brand');
var indexkit = require('./indexkit');
var times = require('./when');

var OUTBOX = 'bedroq.outbox';   // captures not known to have arrived: [{ body, at }]
var RINGS = 'bedroq.rings';     // reminders buzzing on the watch: [{ id, when, label }]
var UNDOS = 'bedroq.undos';     // captures taken back that the bridge hasn't heard about: [id]
var OUTBOX_MAX = 200;
var LABEL_BYTES = 63;           // what the watch keeps of a reminder's words

var LEAD = new RegExp('^(?:(?:ok|okay|hey|hi|um|uh|so|' + brand.wake + '|please|can you|could you|would you|will you)[,.\\s]+)*', 'i');
var REMIND = /^(?:remind me|(?:do not|don't) let me forget|(?:set|make|create|add|leave)\s+(?:me\s+)?(?:an?\s+)?(?:new\s+)?reminder|new reminder|reminder)\b[\s,:.-]*(.*)$/i;
var ASKING = /^(?:what|who|whom|whose|where|when|why|how|which|if|of\s+what)\b/i;
var TASK = /^(?:(?:add|make|create|new)\s+(?:me\s+)?(?:an?\s+)?(?:new\s+)?(?:task|to[\s-]?do)|(?:new\s+)?(?:task|to[\s-]?do))\b(?!\s+(?:list|app)\b)[\s,:.-]*(?:to\s+|called\s+|for\s+|that\s+)?(.+)$/i;
var TO_LIST = /^(?:add|put|stick)\s+(.+?)\s+(?:to|on|onto|in|into)\s+(?:my\s+|the\s+)?(?:(?:to[\s-]?do|task)s?(?:\s+list)?|list|inbox|bedroq|bedrock)$/i;
var IDEA = /^(?:(?:new|save\s+(?:this\s+|an?\s+)?|i(?:'ve| have)?\s+(?:just\s+)?(?:had|have|got)?\s*an?\s+|add\s+an?\s+)\s*)?idea\b\s*(?:for|about|is|to|that)?[\s,:.-]+(.+)$/i;
var NOTE = /^(?:(?:take|make|save|add|write|create|leave)\s+(?:me\s+|myself\s+)?(?:an?\s+)?(?:quick\s+|new\s+)?note|new note|quick note|note to self|note)\s*(?:down\b)?\s*(?:(?:that|saying|to say|of|for)\b\s*)?[.:,-]*\s+(.+)$/i;
var NOTE_DOWN = /^(?:jot|write|note)\s+(?:this\s+|that\s+)?down\s*(?:that\s+)?[.:,-]*\s*(.+)$/i;
// The model's: things that hang off something it would have to look up.
var LOOKUP = /\b(?:before|after)\s+(?:my|the|our)\s+(?:next\s+)?(?:\w+\s+)?(?:meeting|class|flight|call|appointment|exam|interview|lecture|event|train)\b/i;
var VERBS = 'buy|get|call|ring|text|email|message|send|submit|finish|start|book|pay|clean|wash|pick|drop|order|cancel|renew|check|fix|write|read|make|do|go|take|bring|return|ask|tell|water|charge|print|pack|update|reply|study|practi[cs]e|schedule|sign|apply';
var SEVERAL = new RegExp('(?:\\band\\b|\\bthen\\b|,|\\balso\\b)\\s+(?:then\\s+|also\\s+)*(?:to\\s+)?(?:remind me\\b|(?:' + VERBS + ')\\s+\\w)', 'i');

function clean(text) {
  return String(text || '').replace(/[\u2018\u2019]/g, '\'').replace(/\s+/g, ' ').trim();
}

function sentence(text) {
  text = clean(text).replace(/^["\u201c]|["\u201d]$/g, '').replace(/[\s,]+please[.!]*$/i, '').replace(/[.!\s,]+$/, '').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

// The watch's fonts have no emoji and nothing outside Latin; those would show as boxes.
function plain(text) {
  return clean(String(text || '').replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
    .replace(/[^\n\x01\x20-\x7e\u00a1-\u017f]/g, ''));
}

// Cut to a number of bytes, on a character: the watch counts bytes.
function cut(text, bytes) {
  text = plain(text);
  var used = 0;
  for (var i = 0; i < text.length; i++) {
    used += text.charCodeAt(i) > 127 ? 2 : 1;
    if (used > bytes) return text.slice(0, i);
  }
  return text;
}

function pad(n) { return (n < 10 ? '0' : '') + n; }
function isoDay(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

// Reads a transcript. Returns null when it isn't something to save, { ask: true } when it is but
// needs the agent, or { kind, text, title, list, when, smart }. `when` is when.js's answer.
function read(text, now) {
  var said = clean(text).replace(LEAD, '');
  var m, out = null;
  if ((m = NOTE_DOWN.exec(said)) || (m = NOTE.exec(said))) out = { kind: 'note', title: sentence(m[1]) };
  else if ((m = REMIND.exec(said))) {
    if (ASKING.test(m[1])) return null; // "remind me what she said": a question
    out = { kind: 'reminder', body: m[1] };
  } else if ((m = IDEA.exec(said))) out = { kind: 'idea', title: sentence(m[1]) };
  else if ((m = TO_LIST.exec(said)) || (m = TASK.exec(said))) out = { kind: 'task', body: m[1] };
  else {
    var li = indexkit.listItem(said);
    if (li) return { kind: 'task', text: said, title: li.item, list: li.list, when: null, smart: false };
  }
  if (!out) return null;
  out.text = said;
  out.when = null;
  out.smart = false;
  if (out.kind === 'note' || out.kind === 'idea') return out.title ? out : null;
  if (times.repeats(out.body) || LOOKUP.test(out.body)) return { ask: true };
  out.when = times.find(out.body, now);
  out.title = sentence((out.when ? out.when.rest : out.body).replace(/^(?:for\s+)?(?:to|that|about|for|and)\s+/i, ''));
  if (!out.title) return { empty: true, kind: out.kind, when: out.when };
  out.smart = !!(out.when && out.when.several) || SEVERAL.test(out.body) || out.body.split(' ').length > 28;
  delete out.body;
  return out;
}

// ------------------------------------------------------------------ words for the card

var WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Today", "Tomorrow", "Friday", "Fri 15 Jan".
function dayWords(day, now) {
  var gap = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (gap === 0) return 'Today';
  if (gap === 1) return 'Tomorrow';
  if (gap === -1) return 'Yesterday';
  if (gap > 1 && gap < 7) return WEEK[day.getDay()];
  return WEEK[day.getDay()].slice(0, 3) + ' ' + day.getDate() + ' ' + MONTH[day.getMonth()] +
    (day.getFullYear() !== now.getFullYear() && Math.abs(gap) > 180 ? ' ' + day.getFullYear() : '');
}

function atTime(day, time) { return new Date(day.getFullYear(), day.getMonth(), day.getDate(), time.h, time.m); }

function whenWords(w, now, clock) {
  if (!w) return '';
  return dayWords(w.day, now) + (w.time ? ' ' + clock(atTime(w.day, w.time)) : '');
}

// An item from the list, as when.js would have read it.
function itemWhen(item, now) {
  var d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(item.date || ''), t = /^(\d\d):(\d\d)$/.exec(item.time || '');
  if (!d) return null;
  var day = new Date(+d[1], d[2] - 1, +d[3]);
  var time = t ? { h: +t[1], m: +t[2] } : null;
  var at = time ? atTime(day, time) : null;
  if (!at) {
    at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9);
    if (at <= now && isoDay(day) === isoDay(now)) at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18);
  }
  return { day: day, time: time, at: at > now ? at : null, past: at <= now };
}

// The card's fields, one per line: state (0 failed, 1 saved, 2 saving, 3 kept on the phone), kind,
// headline, words, when, where. The last two may be empty.
function card(state, kind, headline, title, when, where) {
  return [state, kind, cut(headline, 40), cut(title, 230), cut(when || '', 60), cut(where || '', 60)].join('\n');
}

// ------------------------------------------------------------------ sending

// env: send(message to the watch), request(method, path, body, done, ms), load, save, clock(date) -> "5:00 PM",
// now(), log(text), setTimeout, id() -> a new id.
function create(env) {
  var going = {};    // ids on their way
  var requests = {}; // what each watch request saved: { id, rings }, for Undo
  var retry = null;

  function outbox() { var q = env.load(OUTBOX, []); return Array.isArray(q) ? q : []; }
  function hold(body) {
    var q = outbox().filter(function (e) { return e.body.id !== body.id; });
    q.push({ body: body, at: env.now().getTime() });
    env.save(OUTBOX, q.slice(-OUTBOX_MAX));
  }
  function release(id) { env.save(OUTBOX, outbox().filter(function (e) { return e.body.id !== id; })); }

  function rings() { var r = env.load(RINGS, []); return Array.isArray(r) ? r : []; }
  // Changes to what buzzes, as the watch reads them: "+" or "-", seconds, words.
  function ringLine(sign, r) { return sign + '\t' + r.when + '\t' + r.label; }

  function addRing(id, title, at) {
    var r = { id: id, when: Math.round(at.getTime() / 1000), label: cut(title, LABEL_BYTES).replace(/\t/g, ' ') };
    var nowS = env.now().getTime() / 1000;
    env.save(RINGS, rings().filter(function (x) { return x.id !== id && x.when > nowS - 86400; }).concat([r]).slice(-60));
    return r;
  }
  function dropRings(test) {
    var gone = rings().filter(test);
    if (gone.length) env.save(RINGS, rings().filter(function (x) { return !test(x); }));
    return gone;
  }

  function post(body, done) {
    if (going[body.id]) return;
    going[body.id] = true;
    env.request('POST', '/capture', body, function (status, res) {
      delete going[body.id];
      if (status === 200 && res && res.ok) {
        release(body.id);
        done(res);
      } else if (status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
        release(body.id); // it will never be taken; don't try forever
        done(null, (res && res.error) || 'Error ' + status);
      } else {
        done(null, '');
      }
    }, 9000);
  }

  // Sends what's waiting, oldest first. done(count) once nothing more can go.
  function flush(done) {
    var sent = 0;
    env.load(UNDOS, []).forEach(function (id) { unsave(id); });
    function next() {
      var q = outbox().filter(function (e) { return !going[e.body.id]; });
      if (!q.length) { if (done) done(sent); return; }
      post(q[0].body, function (res, refused) {
        if (res) sent++;
        if (res && res.run_id) env.wait(res.run_id, null, function (run) { if (run && run.capture) settle(run.capture.items, []); });
        if (res || refused) next();
        else { later(); if (done) done(sent); }
      });
    }
    next();
  }

  function later() {
    if (retry || !outbox().length) return;
    retry = env.setTimeout(function () { retry = null; flush(); }, 30000);
  }

  function show(requestId, fields, ringLines) {
    var msg = { REQ_ID: requestId, CARD: fields };
    if (ringLines && ringLines.length) msg.RINGS = ringLines.join('\n');
    env.send(msg);
  }

  var HEAD = { reminder: 'Reminder set', task: 'Task added', note: 'Noted', idea: 'Idea saved' };

  function where(c) {
    if (c.kind === 'note') return 'Inbox and Notes';
    if (c.list) return c.list.charAt(0).toUpperCase() + c.list.slice(1) + ' list';
    if (!c.when) return 'Inbox';
    var d = dayWords(c.when.day, env.now());
    return d === 'Today' || d === 'Tomorrow' ? d + '\'s list' : 'On your calendar';
  }

  // Saves what read() found. The card goes up at once and is settled when the bridge answers.
  function save(c, requestId, onNote) {
    var now = env.now();
    var id = env.id();
    var item = { title: c.title, kind: c.kind === 'reminder' ? 'task' : c.kind };
    if (c.when) {
      item.date = isoDay(c.when.day);
      if (c.when.time) item.time = pad(c.when.time.h) + ':' + pad(c.when.time.m);
    }
    if (c.list) item.list = c.list;
    var body = { id: id, text: c.text, pieces: [item] };
    if (c.kind === 'note') body.note = c.title;
    hold(body);
    var lines = [];
    var when = whenWords(c.when, now, env.clock);
    // Anything with a time buzzes; a reminder for just a day buzzes that morning.
    if (c.when && c.when.at && !c.when.past && (c.when.time || c.kind === 'reminder')) {
      var r = addRing('w-' + id + '-00', c.title, c.when.at);
      lines.push(ringLine('+', r));
      if (!c.when.time) when += ', buzz ' + env.clock(c.when.at);
    } else if (c.when && c.when.past) {
      when += ' (gone by)';
    }
    requests[requestId] = { id: id };
    var place = where(c);
    show(requestId, card(2, c.kind, HEAD[c.kind], c.title, when, place), lines);
    if (c.kind === 'note' && onNote) onNote(c.title);
    post(body, function (res, refused) {
      if (requests[requestId] && requests[requestId].undone) {
        if (res) unsave(id); // it landed after it was taken back
        return;
      }
      if (res) {
        var got = (res.items || [])[0];
        // A list said that doesn't exist: it's in the inbox instead.
        if (c.list && got && !(got.lists || []).length) place = 'Inbox (no ' + c.list + ' list)';
        show(requestId, card(1, c.kind, HEAD[c.kind], c.title, when, place));
      } else if (refused) {
        show(requestId, card(0, c.kind, 'Not saved', c.title, when, refused));
      } else {
        show(requestId, card(3, c.kind, 'Kept on your phone', c.title, when, 'Sends when online'));
        later();
      }
    });
  }

  // Several things in one breath: the model on the Air splits them. progress(text) while it does.
  function saveSeveral(c, requestId, progress) {
    var id = env.id();
    var body = { id: id, text: c.text, smart: true, said: isoDay(env.now()) + ' ' + pad(env.now().getHours()) + ':' + pad(env.now().getMinutes()) };
    hold(body);
    requests[requestId] = { id: id };
    progress('Sorting that out...');
    post(body, function (res, refused) {
      if (!res) {
        show(requestId, card(refused ? 0 : 3, 'task', refused ? 'Not saved' : 'Kept on your phone', c.text, '', refused || 'Sends when online'));
        if (!refused) later();
        return;
      }
      env.wait(id, null, function (run) {
        var items = run && run.capture && run.capture.items;
        if (!items || !items.length) {
          show(requestId, card(0, 'task', 'Not sure it saved', c.text, '', 'Check your inbox'));
          return;
        }
        var now = env.now(), lines = [];
        var titles = items.map(function (it) {
          var w = itemWhen(it, now);
          if (w && w.at) lines.push(ringLine('+', addRing(it.id, it.title, w.at)));
          return '- ' + it.title + (w ? ' (' + whenWords(w, now, env.clock) + ')' : '');
        });
        show(requestId, card(1, items.length > 1 ? 'several' : 'reminder', items.length > 1 ? items.length + ' things saved' : 'Saved',
          titles.join(' \x01').replace(/^- (?!.*\x01)/, ''), '', lines.length ? lines.length + ' will buzz' : 'Inbox'), lines);
      });
    });
  }

  // Undo on the card. done(ok).
  function undo(requestId, done) {
    var r = requests[requestId];
    if (!r) { done(false); return; }
    r.undone = true;
    var prefix = 'w-' + r.id + '-';
    var gone = dropRings(function (x) { return x.id.indexOf(prefix) === 0; });
    if (gone.length) env.send({ RINGS: gone.map(function (x) { return ringLine('-', x); }).join('\n') });
    release(r.id);
    unsave(r.id, done);
  }

  // Tells the bridge to forget a capture. Kept until it has heard: one that seemed not to arrive may
  // have, and one still on its way may land after this.
  function unsave(id, done) {
    env.save(UNDOS, env.load(UNDOS, []).filter(function (x) { return x !== id; }).concat([id]).slice(-40));
    env.request('POST', '/undo', { id: id }, function (status, res) {
      if (status >= 200 && status < 500 && status !== 401) env.save(UNDOS, env.load(UNDOS, []).filter(function (x) { return x !== id; }));
      if (done) done(status !== 200 || !res || !!res.ok || !!going[id]);
    }, 9000);
  }

  // Puts the watch's buzzing right after the list changed somewhere else: ids no longer open stop,
  // items with a new time move.
  function settle(items, gone) {
    var now = env.now(), lines = [];
    dropRings(function (x) { return (gone || []).indexOf(x.id) >= 0; }).forEach(function (x) { lines.push(ringLine('-', x)); });
    (items || []).forEach(function (it) {
      var old = rings().filter(function (x) { return x.id === it.id; })[0];
      var w = itemWhen(it, now);
      var at = w && w.at ? Math.round(w.at.getTime() / 1000) : 0;
      if (old && old.when === at) return;
      if (old) {
        dropRings(function (x) { return x.id === it.id; });
        lines.push(ringLine('-', old));
      }
      if (at) lines.push(ringLine('+', addRing(it.id, it.title, w.at)));
    });
    if (lines.length) env.send({ RINGS: lines.join('\n') });
  }

  // On opening: were any of the reminders waiting on the watch finished or moved on the Mac?
  function sync() {
    var nowS = env.now().getTime() / 1000;
    var pending = outbox().map(function (e) { return 'w-' + e.body.id + '-'; });
    var ids = rings().filter(function (r) {
      return r.when > nowS && !pending.some(function (p) { return r.id.indexOf(p) === 0; });
    }).map(function (r) { return r.id; }).slice(-40);
    if (!ids.length) return;
    env.request('GET', '/state?ids=' + encodeURIComponent(ids.join(',')), null, function (status, res) {
      if (status === 200 && res && res.ok) settle(res.items, res.gone);
    }, 9000);
  }

  // The list item behind a reminder that just rang, by its words.
  function ringId(label, when) {
    var all = rings(), byLabel = null;
    for (var i = all.length - 1; i >= 0; i--) {
      // With every long-label slot taken the watch keeps only the start of the words.
      if (all[i].when === when && label && all[i].label.indexOf(label) === 0) return all[i].id;
      if (all[i].label !== label) continue;
      byLabel = byLabel || all[i].id;
    }
    return byLabel;
  }

  return { save: save, saveSeveral: saveSeveral, undo: undo, flush: flush, settle: settle, sync: sync, ringId: ringId,
    waiting: function () { return outbox().length; } };
}

module.exports = { read: read, create: create, card: card, cut: cut, plain: plain, dayWords: dayWords, whenWords: whenWords, itemWhen: itemWhen };
