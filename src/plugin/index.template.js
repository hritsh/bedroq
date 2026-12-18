// Bedroq's bundled plugin: notes, reminders and agent requests go to Hermes through the user's
// private Discord #watch webhook (on the Air, the watch-capture Hermes plugin files notes and
// passes "hermes ..." to the agent). Bedroq lists it as the agent "Hermes" and as a notes and
// reminders destination; other apps can use it too.
//
// When the phone has no connection, posts wait in a queue (Pebble.secureStorage) and go out,
// oldest first, on the next action or when Bedroq opens (flush_queue).
//
// build.sh writes src/plugin/index.js from this file with the webhook URL from
// ~/.config/hermes-watch/webhook. The generated file is gitignored; never commit it.

var WEBHOOK = '__WEBHOOK_URL__';
var MAX = 1900; // Discord caps content at 2000
var QUEUE_KEY = 'queue';
var QUEUE_MAX = 100;
var LAST_KEY = 'bedroq.lastPost';

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function hhmm(d) {
  var h = d.getHours(), m = d.getMinutes();
  return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h >= 12 ? 'pm' : 'am');
}

function friendlyTime(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + hhmm(d);
}

// One POST. { ok, id } on success; { ok: false, retry, code, message } otherwise.
// retry is true only when the post never reached Discord (no connection), so queuing can't double-send.
async function rawPost(content, threadId) {
  var res;
  try {
    res = await fetch(WEBHOOK + '?wait=true' + (threadId ? '&thread_id=' + encodeURIComponent(threadId) : ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, MAX), allowed_mentions: { parse: [] } })
    });
  } catch (e) {
    if (e && e.name === 'NotAllowedError') {
      return { ok: false, retry: false, code: 'PERMISSION_DENIED', message: 'Allow Bedroq to reach discord.com in the Pebble app.' };
    }
    return { ok: false, retry: true, code: 'UNKNOWN', message: 'No connection.' };
  }
  if (res.status >= 200 && res.status < 300) {
    var id = null;
    try { id = (await res.json()).id || null; } catch (e) {}
    return { ok: true, id: id };
  }
  if (res.status === 429 || res.status >= 500) return { ok: false, retry: true, code: 'RATE_LIMITED', message: 'Discord is busy.' };
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { ok: false, retry: false, code: 'AUTH_REQUIRED', message: 'The Discord webhook is gone. Rebuild Bedroq with a new one.' };
  }
  return { ok: false, retry: false, code: 'UNKNOWN', message: 'Discord answered ' + res.status + '.' };
}

async function loadQueue() {
  try { return JSON.parse((await Pebble.secureStorage.getItem(QUEUE_KEY)) || '[]'); } catch (e) { return []; }
}

async function saveQueue(q) {
  q = q.slice(-QUEUE_MAX);
  await Pebble.secureStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  // Only the count, in the localStorage Bedroq's phone side shares, so it flushes only when needed.
  try { localStorage.setItem('bedroq.queued', String(q.length)); } catch (e) {}
}

// Sends what's waiting, oldest first; stops at the first post that still can't go out.
async function flush() {
  var q = await loadQueue();
  if (!q.length) return 0;
  var sent = 0;
  while (q.length) {
    var item = q[0];
    var r = await rawPost(item.content + ' (said at ' + hhmm(new Date(item.at)) + ')');
    if (!r.ok && r.retry) break;
    q.shift(); // sent, or failed for good (dropping beats retrying forever)
    if (r.ok) sent++;
  }
  await saveQueue(q);
  return sent;
}

// Flush first so posts keep their order, then send. Offline: queue it and still answer ok.
async function post(content) {
  await flush();
  var r = await rawPost(content);
  if (r.ok) {
    try { localStorage.setItem(LAST_KEY, JSON.stringify({ id: r.id, at: Date.now() })); } catch (e) {}
    return r;
  }
  if (!r.retry) return r;
  var q = await loadQueue();
  q.push({ content: content, at: Date.now() });
  await saveQueue(q);
  return { ok: true, queued: true, waiting: q.length };
}

function done(r, text) {
  if (!r.ok) return r;
  if (r.queued) return { ok: true, text: 'Saved offline (' + r.waiting + ' waiting)' };
  return { ok: true, text: text, id: r.id };
}

async function run(req) {
  var a = req.args || {};
  if (req.action === 'send_to_agent') {
    var msg = clean(a.message);
    if (!msg) return { ok: false, code: 'INVALID_ARGS', message: 'Nothing to send.' };
    if (a.thread_id) {
      // A follow-up in a conversation: straight into its thread, no queue (it needs an answer now).
      var f = await rawPost(msg, String(a.thread_id));
      return f.ok ? { ok: true, text: 'Sent to Hermes', id: f.id } : f;
    }
    return done(await post('hermes ' + msg), 'Sent to Hermes');
  }
  if (req.action === 'create_note') {
    var text = clean(a.text);
    if (!text) return { ok: false, code: 'INVALID_ARGS', message: 'Empty note.' };
    return done(await post('note ' + text), 'Saved to inbox');
  }
  if (req.action === 'create_reminder') {
    var title = clean(a.title);
    if (!title) return { ok: false, code: 'INVALID_ARGS', message: 'Empty reminder.' };
    if (a.due_iso) {
      var tz = a.timezone ? ' (' + a.timezone + ')' : '';
      // "(rings on watch)": watch-capture only lists it; the watch does the ringing, so no Hermes ping.
      var mark = a.rings_on_watch ? ' (rings on watch)' : '';
      return done(await post('remind me to ' + title + ' at ' + a.due_iso + tz + mark), 'Reminder for ' + friendlyTime(a.due_iso));
    }
    return done(await post('remind me to ' + title), 'Added to reminders');
  }
  if (req.action === 'flush_queue') {
    var n = await flush();
    var left = (await loadQueue()).length;
    return { ok: true, text: JSON.stringify({ sent: n, waiting: left }) };
  }
  return { ok: false, code: 'PLUGIN_UNAVAILABLE', message: 'Unknown action ' + req.action + '.' };
}

Pebble.registerActionHandler(async function (req, respond) {
  var result;
  try {
    result = await run(req);
  } catch (e) {
    console.error('bedroq plugin: ' + e);
    result = { ok: false, code: 'UNKNOWN', message: 'Something went wrong.' };
  }
  if (!result.ok) {
    respond.error(result.code, result.message);
    return;
  }
  var answer = { text: result.text };
  if (result.id) answer.semanticResult = JSON.stringify({ messageId: result.id });
  respond.ok(answer);
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { run: run, flush: flush };
}
