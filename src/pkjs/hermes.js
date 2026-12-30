// Bedroq + Hermes: the bundled plugin (src/plugin) posts to Discord #watch; this module waits for
// Hermes's answer in that post's thread and shows it on the reply screen, and sends any posts
// queued while offline when Bedroq opens.
//
// Replies are read with a separate, read-only Discord bot (View Channel + Read Message History
// on #watch only). Its token comes from secrets.js, which build.sh writes from
// ~/.config/hermes-watch/readbot-token. secrets.js is gitignored; never commit it.

var brand = require('./brand');
var secrets = {};
try { secrets = require('./secrets'); } catch (e) {}

var API = 'https://discord.com/api/v10';
var POLL_MS = 700;
var GIVE_UP_MS = 150000; // Hermes runs that take longer are read in Discord
var SETTLE_MS = 2000; // Only wait if Hermes is splitting a >1500-char essay across messages
var SINGLE_MAX = 1500; // Discord splits at 2000; shorter replies are complete immediately
var NUDGE_MS = 30000; // the watch gives up on a request after 45s of silence; tell it we're still here
var LAST_KEY = 'bedroq.lastPost';
var HISTORY_KEY = 'bedroq.replies';
var HISTORY_MAX = 20;
var CHAT_KEY = 'bedroq.chat'; // the conversation the chat screen shows: { thread, at }

function enabled() {
  return !!(secrets.readToken && secrets.hermesBotId);
}

function bridgeEnabled() {
  return !!(secrets.bridgeUrl && secrets.bridgeToken);
}

// The day here, whatever the Air's own clock is set to.
function bridgeReq(method, path, body, done, timeoutMs) {
  var xhr = new XMLHttpRequest();
  xhr.open(method, secrets.bridgeUrl + path);
  xhr.setRequestHeader('Authorization', 'Bearer ' + secrets.bridgeToken);
  xhr.setRequestHeader('X-Utc-Offset', String(-new Date().getTimezoneOffset()));
  if (body !== null && body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.timeout = timeoutMs || 12000;
  xhr.onload = function () {
    var parsed = null;
    try { parsed = JSON.parse(xhr.responseText); } catch (e) {}
    done(xhr.status, parsed);
  };
  xhr.onerror = xhr.ontimeout = function () { done(0, null); };
  xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
}

function isSelf(agent) {
  return !!agent && agent.uuid === brand.uuid;
}

function get(path, done) {
  var xhr = new XMLHttpRequest();
  xhr.open('GET', API + path);
  xhr.setRequestHeader('Authorization', 'Bot ' + secrets.readToken);
  xhr.timeout = 10000;
  xhr.onload = function () {
    var body = null;
    try { body = JSON.parse(xhr.responseText); } catch (e) {}
    done(xhr.status, body);
  };
  xhr.onerror = xhr.ontimeout = function () { done(0, null); };
  xhr.send();
}

// The Discord message id of the post that just went out: from the plugin's answer, or the
// plugin's note in the shared localStorage.
function postedId(res) {
  try {
    if (res && res.semanticResult) {
      var s = JSON.parse(res.semanticResult);
      if (s && s.messageId) return s.messageId;
    }
  } catch (e) {}
  try {
    var last = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    if (last && last.id && Date.now() - last.at < 20000) return last.id;
  } catch (e) {}
  return null;
}

// Hermes's "needs your OK" prompt is long and its buttons only work in Discord: boil it down.
function approvalNote(text) {
  if (!/needs your OK|Requested command/i.test(text || '')) return null;
  var m = /```[a-z]*\n?([\s\S]*?)```/.exec(text);
  var cmd = m ? m[1].replace(/^execute_code <<'?PY'?\n?|\nPY\s*$/g, '').trim() : '';
  return 'Needs your OK in Discord to run' + (cmd ? ':\n' + cmd.slice(0, 160) : ' a command.');
}

// Hermes occasionally posts system notices (like auto-updated plugins) into the active thread
// before the real turn finishes; ignore them so they never hijack the reply or pollute Chats.
function isNotice(text) {
  var raw = String(text || '').trim();
  if (!raw) return true;
  if (/^✓\s*Plugins updated automatically\b/i.test(raw)) return true;
  if (/^⏳\s*(?:Still )?[Ww]orking\b/.test(raw)) return true;
  return false;
}

// Hermes posts live tool-progress updates into the thread as one message it edits in place
// (e.g. "📚 Reading skill use-spark\n💻 terminal\n```\nspark emails --page-size 5\n```").
// Returns a short, friendly plain-ASCII label for the watch, or null for a normal reply.
var PROGRESS_EMOJI = /^(?:[\u23F3\u2692-\u2699\u26A1\u2702\u270F]|\uD83C[\uDF10\uDF99\uDFA0-\uDFFF]|\uD83D[\uDCA1\uDCAC\uDCAD\uDCBB-\uDDFF\uDE80\uDEE0]|\uD83E[\uDD16\uDDED\uDDE0\uDDE9\uDDEA])\uFE0F?\s+/;
function friendlyStep(clean) {
  if (/^spark\s+thread\b/i.test(clean)) return 'Reading email...';
  if (/^spark\s+cal/i.test(clean)) return 'Checking calendar...';
  if (/^spark\b|use-spark|\bemails?\b|\binbox\b/i.test(clean)) return 'Checking email...';
  var ws = /^(?:Searching the web(?: for)?|web_search)\s*:?\s*(.*)$/i.exec(clean);
  if (ws) return ws[1] ? 'Searching: ' + ws[1] : 'Searching web...';
  if (/^(?:Fetching|Reading)\s+https?:\/\//i.test(clean) || /^web_extract\b/i.test(clean)) return 'Reading webpage...';
  if (/\b(?:vault|obsidian|reminders\.md)\b/i.test(clean)) return 'Checking notes...';
  if (/\bbeeper\b/i.test(clean)) return 'Checking messages...';
  if (/\blights\b|47321/i.test(clean)) return 'Adjusting lights...';
  if (/t3watch\s+limits\b/i.test(clean)) return 'Checking limits...';
  if (/t3watch\s+(?:start|send)\b/i.test(clean)) return 'Starting T3 thread...';
  if (/\bt3watch\b|\bt3-code\b/i.test(clean)) return 'Checking T3 Code...';
  if (/\bcronjob\b|\bschedule\b/i.test(clean)) return 'Setting reminder...';
  var sk = /^Reading skill\s+(.+)$/i.exec(clean);
  if (sk) return 'Loading ' + sk[1] + '...';
  if (/^terminal$|^execute_code\b/i.test(clean)) return 'Running command...';
  return clean;
}
function progressStep(text) {
  var raw = String(text || '').trim();
  if (!raw || !PROGRESS_EMOJI.test(raw)) return null;
  var lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); })
    .filter(function (l) { return l && !/^```/.test(l); });
  for (var i = lines.length - 1; i >= 0; i--) {
    var clean = lines[i]
      .replace(/^[^\x20-\x7E]+\s*/, '')
      .replace(/[`*_]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) continue;
    var label = friendlyStep(clean);
    return label.length > 36 ? label.slice(0, 35) + '...' : label;
  }
  return 'Working...';
}

// Clean markdown citations/formatting for the small watch screen.
function cleanReply(text) {
  return String(text || '')
    .replace(/\s*\(\[[^\]]+\]\(https?:\/\/[^)]+\)\)/g, '')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

function remember(question, answer) {
  var list = [];
  try { list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch (e) {}
  list.unshift({ q: question, a: answer, at: Date.now() });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
}

// Discord threads started from a message share its id. Poll the thread until Hermes has answered
// and gone quiet, then call show(headline, body). Returns false when it can't wait (no reader
// bot, no message id), so the caller shows "Sent" instead. While waiting, stillWaiting(step) is
// called whenever Hermes reports a new tool/thinking step and every NUDGE_MS; gaveUp() if Hermes
// stays silent past GIVE_UP_MS.
// thread: a follow-up's conversation; only Hermes's messages after the follow-up count.
function awaitReply(res, question, show, log, stillWaiting, gaveUp, thread) {
  if (!enabled()) return false;
  var posted = postedId(res);
  if (!posted) return false;
  var id = thread || posted;
  var after = thread ? '&after=' + posted : '';
  if (!thread) setChat(++newest, '', posted);
  var started = Date.now(), nudged = started;
  var parts = {}, lastNew = 0, lastStep = '';
  function tick() {
    get('/channels/' + id + '/messages?limit=20' + after, function (status, list) {
      var latestStep = '';
      if (status === 200 && list && list.length) {
        list.slice().reverse().forEach(function (m) {
          if (!(m.author && m.author.id === secrets.hermesBotId && m.content)) return;
          if (isNotice(m.content)) return;
          var step = progressStep(m.content);
          if (step) {
            latestStep = step;
            return;
          }
          if (!parts[m.id] || parts[m.id].text !== m.content) {
            parts[m.id] = { at: Date.parse(m.timestamp), text: m.content };
            lastNew = Date.now();
          }
        });
      }
      var ids = Object.keys(parts);
      var asking = null;
      ids.forEach(function (k) { asking = asking || approvalNote(parts[k].text); });
      if (asking) {
        // It won't go on until you answer in Discord; say so now rather than wait it out.
        remember(question, asking);
        show('Hermes', asking);
        return;
      }
      var longest = 0;
      ids.forEach(function (k) { if (parts[k].text.length > longest) longest = parts[k].text.length; });
      var settled = longest < SINGLE_MAX || (Date.now() - lastNew >= SETTLE_MS);
      if (ids.length && settled) {
        ids.sort(function (x, y) { return parts[x].at - parts[y].at; });
        var body = cleanReply(ids.map(function (k) { return parts[k].text; }).join('\n\n'));
        remember(question, body);
        show('Hermes', body);
        return;
      }
      if (Date.now() - started > GIVE_UP_MS) {
        if (log) log('Hermes reply: none after ' + Math.round(GIVE_UP_MS / 1000) + 's (status ' + status + ')');
        if (gaveUp) gaveUp();
        return;
      }
      if (latestStep && latestStep !== lastStep) {
        lastStep = latestStep;
        nudged = Date.now();
        if (stillWaiting) stillWaiting(lastStep);
      } else if (stillWaiting && Date.now() - nudged >= NUDGE_MS) {
        nudged = Date.now();
        stillWaiting(lastStep);
      }
      setTimeout(tick, POLL_MS);
    });
  }
  setTimeout(tick, POLL_MS);
  return true;
}

function newId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

// Follows a run on the Air until it ends. The bridge holds each request until something changes, so
// steps and the answer arrive as they happen. onStep(text) as it works; done(run), or done(null)
// when it was lost or took too long.
function wait(runId, onStep, done) {
  var started = Date.now(), nudged = started, rev = 0, misses = 0, lastStep = '';
  function next() {
    bridgeReq('GET', '/run/' + runId + '?rev=' + rev + '&wait=8', null, function (status, run) {
      if (status === 200 && run) {
        misses = 0;
        rev = run.rev || 0;
        if (run.status !== 'running') { done(run); return; }
        if (run.step && run.step !== lastStep) {
          lastStep = run.step;
          nudged = Date.now();
          if (onStep) onStep(lastStep);
        }
      } else if (status === 404 || ++misses > 8) {
        done(null);
        return;
      }
      if (Date.now() - started > GIVE_UP_MS) { done(null); return; }
      if (onStep && Date.now() - nudged >= NUDGE_MS) {
        nudged = Date.now();
        onStep(lastStep);
      }
      setTimeout(next, status === 200 ? 50 : 1000);
    }, 14000);
  }
  next();
}

// The conversation follow-ups go to. Only the newest question may set it: an older answer landing
// late must not take the chat over.
var newest = 0;
function setChat(turn, conv, thread) {
  if (turn !== newest) return;
  localStorage.setItem(CHAT_KEY, JSON.stringify({ conv: conv || '', thread: thread || '', at: Date.now() }));
}

// Straight to the Air through the tunnel. chat is the conversation to follow up ({ conv, thread }), or
// null for a new one. onAnswer(ok, text, run) once, onProgress(step), and onFallback() when the
// question never got there, so Discord can carry it instead.
function askDirect(question, chat, onAnswer, onProgress, onFallback, log) {
  if (!bridgeEnabled()) { if (onFallback) onFallback(); return; }
  var id = newId();
  var turn = ++newest;
  if (!chat) setChat(turn, id, '');
  function follow() {
    wait(id, onProgress, function (run) {
      if (!run) { onAnswer(0, 'No answer yet. It will be in Discord #watch.'); return; }
      setChat(turn, run.conv || (chat && chat.conv) || id, run.thread_id || (chat && chat.thread));
      if (run.status === 'failed') { onAnswer(0, 'Hermes stopped: ' + (run.error || 'something failed')); return; }
      var answer = cleanReply(run.reply || '(no reply)');
      remember(question, answer);
      onAnswer(1, answer, run);
    });
  }
  bridgeReq('POST', '/ask', { id: id, message: question, thread_id: (chat && chat.thread) || '', conv: (chat && chat.conv) || '' }, function (status, res) {
    if (status === 200 && res && res.ok) {
      if (res.done) {
        var direct = cleanReply(res.reply || 'Done.');
        remember(question, direct);
        onAnswer(1, direct);
        return;
      }
      follow();
      return;
    }
    if (status) { // it answered, and said no
      if (log) log('watch-bridge said ' + status + ', using Discord');
      if (onFallback) onFallback();
      return;
    }
    // No answer: it may still have arrived. Look for the run before asking anyone else.
    bridgeReq('GET', '/run/' + id, null, function (st) {
      if (st === 200) { follow(); return; }
      if (log) log('watch-bridge unreachable, using Discord');
      if (onFallback) onFallback();
    }, 6000);
  });
}

// A follow-up said on the chat screen: the tunnel when it's up, else Discord.
// answer(ok, text, run) is called once; onProgress(step) as Hermes runs tools.
function followUp(text, answer, log, onProgress) {
  var chat = null;
  try { chat = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null'); } catch (e) {}
  if (!chat || !(chat.thread || chat.conv)) { answer(0, 'No conversation to follow up. Ask from the home screen.'); return; }
  function step(words) { if (onProgress && words) onProgress(words); }
  function viaDiscord() {
    if (!chat.thread) { answer(0, 'Can\'t reach Hermes right now.'); return; }
    if (!Pebble.invokeAction) { answer(0, 'Couldn\'t reach the Hermes plugin.'); return; }
    Pebble.invokeAction({ plugin: brand.uuid, action: 'send_to_agent', args: { message: text, thread_id: chat.thread } })
      .then(function (res) {
        if (!res || !res.ok) { answer(0, (res && res.message) || 'Couldn\'t send it.'); return; }
        var waiting = awaitReply(res, text, function (h, body) { answer(1, body); }, log, step,
          function () { answer(0, 'No answer yet. It will be in Discord #watch.'); }, chat.thread);
        if (!waiting) answer(0, 'Sent, but can\'t read the answer here.');
      }, function () { answer(0, 'Couldn\'t reach the Hermes plugin.'); });
  }
  askDirect(text, chat, answer, step, viaDiscord, log);
}

// ---------------------------------------------------------------- Chats

var THREADS_SHOWN = 12;
var threadList = []; // what the watch's list shows, in order: { id, title }

var PREFIX = /^\s*(hermes|hermez|ask|assistant)\b[\s,:.!-]*(?:\[w\]\s*)?/i;

function titleOf(text) {
  var t = String(text || '').replace(PREFIX, '').replace(/^\[w\]\s*/i, '').replace(/\s+/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Chat';
}

function whenOf(iso) {
  var d = new Date(iso), now = new Date();
  var h = d.getHours(), m = d.getMinutes();
  var time = (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? 'am' : 'pm');
  if (d.toDateString() === now.toDateString()) return 'Today ' + time;
  var y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return 'Yesterday ' + time;
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + ' ' + time;
}

// The recent posts in #watch that have a thread, newest first. done(text): "title\twhen" lines,
// or "!" and a problem.
function listThreads(done) {
  if (!enabled() || !secrets.watchChannel) { done('!Chats need the reader bot. Rebuild Bedroq.'); return; }
  get('/channels/' + secrets.watchChannel + '/messages?limit=100', function (status, list) {
    if (status !== 200 || !list) { done('!Couldn\'t load chats (Discord ' + status + ').'); return; }
    threadList = [];
    list.forEach(function (m) {
      if (!m.thread || threadList.length >= THREADS_SHOWN) return;
      if (/^\s*(remind me|note|save|jot|todo|task|idea|link|limits-snapshot|sync-limits|set-reasoning)\b/i.test(m.content || '')) return;
      threadList.push({ id: m.thread.id, title: titleOf(m.content), at: m.timestamp });
    });
    done(threadList.map(function (t) {
      return t.title.slice(0, 46).replace(/[\t\n]/g, ' ') + '\t' + whenOf(t.at);
    }).join('\n'));
  });
}

// Opens chat index: it becomes the conversation follow-ups go to. done(ok, history), the history
// as '>' (you) or '<' (Hermes) lines split by \x1f, newest kept when it must be cut.
function openThread(index, done) {
  var t = threadList[index];
  if (!t) { done(0, 'That chat is gone. Back and reopen Chats.'); return; }
  setChat(++newest, '', t.id);
  get('/channels/' + t.id + '/messages?limit=50', function (status, list) {
    if (status !== 200 || !list) { done(0, 'Couldn\'t load it (Discord ' + status + ').'); return; }
    var lines = [];
    list.slice().reverse().forEach(function (m) {
      if (!m.content || (m.type !== 0 && m.type !== 19)) return;
      var mine = !(m.author && m.author.id === secrets.hermesBotId);
      if (!mine && (isNotice(m.content) || progressStep(m.content))) return;
      var shown = mine ? String(m.content).replace(/^\[w\]\s*/i, '') : (approvalNote(m.content) || cleanReply(m.content));
      lines.push((mine ? '>' : '<') + String(shown).replace(/\x1f/g, ' ').slice(0, 400));
    });
    lines.unshift('>' + t.title.slice(0, 400));
    var out = [], used = 0;
    for (var i = lines.length - 1; i >= 0; i--) {
      if (used + lines[i].length + 1 > 950 && out.length) break;
      out.unshift(lines[i]);
      used += lines[i].length + 1;
    }
    done(1, out.join('\x1f'));
  });
}

// ---------------------------------------------------------------- Limits

function spanText(secs) {
  if (!(secs > 0)) return 'now';
  var mins = Math.ceil(secs / 60);
  if (mins >= 1440) return Math.floor(mins / 1440) + 'd ' + Math.floor((mins % 1440) / 60) + 'h';
  if (mins >= 60) {
    var m = mins % 60;
    return Math.floor(mins / 60) + 'h ' + (m < 10 ? '0' : '') + m + 'm';
  }
  return mins + 'm';
}

function providerColor(id) {
  if (id === 'claude') return 'o';
  if (id === 'codex') return 'c';
  if (id === 'openrouter') return 'g';
  return 'w';
}

function formatLimits(data, nowSec) {
  var now = nowSec || Math.floor(Date.now() / 1000);
  var providers = (data && Array.isArray(data.providers)) ? data.providers : [];
  if (!providers.length) return '!No usage limits available.';
  var lines = [];
  providers.forEach(function (pr) {
    var col = providerColor(pr.id);
    lines.push('P\t' + col + '\t' + String(pr.name || pr.id || 'AI').slice(0, 18));
    (pr.windows || []).forEach(function (w) {
      var left = Math.max(0, Math.min(100, Math.round(Number(w.left) || 0)));
      var pace = '-';
      var rst = '';
      if (w.resetsAt > 0) {
        var secs = Math.max(0, w.resetsAt - now);
        rst = spanText(secs);
        if (w.dur > 0) pace = String(Math.max(0, Math.min(100, Math.round((secs / w.dur) * 100))));
      }
      lines.push('W\t' + col + '\t' + String(w.kind || '').slice(0, 14) + '\t' + left + '\t' + pace + '\t' + rst);
    });
  });
  var ageMin = data && data.at ? Math.max(0, Math.floor((now - data.at) / 60)) : 0;
  var age = ageMin < 1 ? 'just now' : (ageMin < 60 ? ageMin + 'm ago' : Math.floor(ageMin / 60) + 'h ago');
  lines.push('A\t' + age + ' · Select: refresh');
  return lines.join('\n');
}

// Pull live limits directly from watch.hritish.com (~270ms, no AI), falling back to Discord snapshot.
function fetchLimits(refresh, done) {
  function viaDiscord() {
    if (!enabled() || !secrets.watchChannel || !secrets.limitsMsgId) {
      done('!Limits need limits-msg-id. Rebuild Bedroq.');
      return;
    }
    function pull() {
      get('/channels/' + secrets.watchChannel + '/messages/' + secrets.limitsMsgId, function (status, msg) {
        if (status !== 200 || !msg || !msg.content) {
          done('!Could not load limits (' + status + ').');
          return;
        }
        try {
          var raw = String(msg.content).replace(/^limits-snapshot\s*/i, '').trim();
          done(formatLimits(JSON.parse(raw)));
        } catch (e) {
          done('!Limits snapshot unreadable.');
        }
      });
    }
    if (refresh && Pebble.invokeAction) {
      Pebble.invokeAction({ plugin: brand.uuid, action: 'send_to_agent', args: { message: 'sync-limits' } })
        .then(function () { setTimeout(pull, 2000); }, function () { pull(); });
    } else {
      pull();
    }
  }
  if (bridgeEnabled()) {
    bridgeReq('GET', '/limits' + (refresh ? '?refresh=1' : ''), null, function (status, data) {
      if (status === 200 && data && Array.isArray(data.providers)) {
        done(formatLimits(data));
      } else {
        viaDiscord();
      }
    });
    return;
  }
  viaDiscord();
}

var REASONING_NAMES = ['none', 'low', 'medium', 'high'];

function setReasoning(level, log) {
  var name = REASONING_NAMES[level] || 'low';
  function viaDiscord() {
    if (!Pebble.invokeAction) return;
    Pebble.invokeAction({ plugin: brand.uuid, action: 'send_to_agent', args: { message: 'set-reasoning ' + name } })
      .then(function () { if (log) log('Hermes reasoning: ' + name); }, function () {});
  }
  if (bridgeEnabled()) {
    bridgeReq('POST', '/reasoning', { level: name }, function (status) {
      if (status === 200) { if (log) log('Hermes reasoning (bridge): ' + name); }
      else viaDiscord();
    });
    return;
  }
  viaDiscord();
}

// Send whatever the plugin queued while the phone was offline.
function flushQueue(log) {
  if (!Pebble.invokeAction) return;
  if (!(parseInt(localStorage.getItem('bedroq.queued') || '0', 10) > 0)) return;
  Pebble.invokeAction({ plugin: brand.uuid, action: 'flush_queue', args: {} }).then(function (res) {
    if (res && res.ok && res.text && log) log('Hermes queue: ' + res.text);
  }, function () {});
}

module.exports = { approvalNote: approvalNote, isNotice: isNotice, cleanReply: cleanReply, progressStep: progressStep, formatLimits: formatLimits, fetchLimits: fetchLimits, setReasoning: setReasoning, bridgeEnabled: bridgeEnabled, askDirect: askDirect, request: bridgeReq, wait: wait, newId: newId, listThreads: listThreads, openThread: openThread, enabled: enabled, isSelf: isSelf, awaitReply: awaitReply, followUp: followUp, flushQueue: flushQueue, HISTORY_KEY: HISTORY_KEY };
