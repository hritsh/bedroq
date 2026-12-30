// Phone side. Takes the watch's transcript, sets timers, alarms and reminders on the
// watch when that's what was asked, and sends everything else to the agent plugin
// chosen in settings through the Pebble app's plugin API (send_to_agent).

var brand = require('./brand');
var intent = require('./intent');
var pins = require('./pins');
var actions = require('./actions');
var weather = require('./weather');
var phone = require('./phone');
var music = require('./music');
var apps = require('./apps');
var messages = require('./messages');
var prefs = require('./prefs');
var indexkit = require('./indexkit');
var destinations = require('./destinations');
var quietMod = require('./quiet');
var transcripts = require('./transcripts');
var sources = require('./sources');
var coin = require('./coin');
var worldtime = require('./worldtime');
var rambleMod = require('./ramble');
var hermes = require('./hermes'); // Bedroq: Hermes replies and the offline queue
var captureMod = require('./capture'); // Bedroq: notes, reminders and tasks, into the list on the Mac
var tasksMod = require('./tasks');     // Bedroq: looking at that list and ticking it off

var AGENT_ACTION = 'send_to_agent';
// "Isn't available" comes back before the plugin takes the message, so trying again can't
// send it twice. Two more tries, after 3 and then 10 seconds, ride out a plugin that's waking up.
var AGENT_RETRY = { tries: 2, delaysMs: [3000, 10000] };
// Store plugins from github.com/coredevices/pebble-apps, in the order we prefer them.
var KNOWN_AGENTS = [
  { uuid: brand.uuid, name: 'Hermes' }, // Bedroq's bundled plugin, first
  { uuid: '0d33014e-5d56-42ea-9665-3ebf182b4cfb', name: 'Claude' },
  { uuid: 'b8346592-cd59-4b83-9185-87d94e0734b0', name: 'Muse' },
  { uuid: '80ee6780-856f-411f-954b-4553ba7f2af8', name: 'Grok Bot' },
  { uuid: '3f97d5c5-bc28-48ba-b4af-e7ad7f6000f0', name: 'ChatGPT' }
];
var STORE = { agent: 'agent', confirm: 'confirm', quickTalk: 'quickTalk', pins: 'pins', prompts: 'prompts', weather: 'weather',
  features: 'features', aliases: 'aliases', messenger: 'messenger', checkMessages: 'checkMessages',
  vibeAlarm: 'vibeAlarm', vibeTimer: 'vibeTimer', clockOn: 'clockOn',
  notePlugin: 'notePlugin', reminderPlugin: 'reminderPlugin', listPlugin: 'listPlugin', knownContacts: 'knownContacts',
  chatNames: 'chatNames', quietListen: 'quietListen',
  bgColor: 'bgColor', clockColor: 'clockColor', autoSend: 'autoSend', reasoning: 'reasoning' };
// What the app does itself. Turn one off in settings and those words go to the agent instead.
var FEATURES = ['weather', 'battery', 'findPhone', 'music', 'apps', 'messages', 'notes', 'reminders', 'lists'];
// Ringing patterns, same numbers as ring.c: 0 strong, 1 gentle, 2 a few nudges, 3 silent.
var VIBES = [0, 1, 2, 3];
// How long the check screens wait before sending by themselves, in seconds; 0 is never.
var AUTO_SEND = [0, 5, 10, 15, 30, 60];
var AUTO_SEND_DEFAULT = 15;
// The Up button's example prompts. Editable in settings; the watch has the same defaults.
var DEFAULT_PROMPTS = [
  "What's the current weather?",
  'Set a 5 minute tea timer.',
  'Find my phone.',
  "What's my phone's battery?",
  'Set an alarm for 7am tomorrow.',
  "What's on my calendar today?",
  'Will I need an umbrella tomorrow?',
  'Any important emails?',
  'What timers do I have?',
  'Skip this song.'
];
var PROMPTS_MAX = 10;
var PROMPT_MAX_LEN = 60;
var CLOCK = { timer: 1, alarm: 2, cancel_timer: 3, cancel_alarm: 4, list: 5, reminder: 6, cancel_reminder: 7 };
var LIST_WHICH = { timer: 1, alarm: 2, reminder: 3 };  // which list the watch opens; 0 is the menu
// The reminder setting's value for the app's own reminders, which ring on the watch.
var ON_WATCH = 'watch';
var WATCH_REMINDER_LEN = 63;

// ------------------------------------------------------------------ settings

function load(key, fallback) {
  try {
    var value = localStorage.getItem(key);
    return value === null || value === undefined ? fallback : JSON.parse(value);
  } catch (e) {
    return fallback;
  }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
}

function log(msg) {
  console.log('[' + brand.id + '] ' + msg);
}

// Quiet Time while listening (quiet.js).
var quiet = quietMod.create({
  read: function (request, done, ms) { sources.read(request, done, ms); },
  invoke: function (args) {
    if (typeof Pebble === 'undefined' || !Pebble.invokeAction) return Promise.reject(new Error('no plugin API'));
    return Pebble.invokeAction(args);
  },
  load: function (key) { return load(key, null); },
  save: save,
  setTimeout: function (fn, ms) { return setTimeout(fn, ms); },
  clearTimeout: function (t) { clearTimeout(t); },
  log: log
});

// Installed plugins that can take a message, best known first, then any others.
function listAgents() {
  var found = [];
  try {
    (Pebble.enumeratePlugins ? Pebble.enumeratePlugins() : []).forEach(function (plugin) {
      var actions = plugin.actions || [];
      for (var i = 0; i < actions.length; i++) {
        if (actions[i].name === AGENT_ACTION) {
          found.push({ uuid: plugin.uuid, name: hermes.isSelf(plugin) ? 'Hermes' : (plugin.name || 'Agent') });
          return;
        }
      }
    });
  } catch (e) {
    log('enumeratePlugins failed: ' + e);
  }
  function rank(agent) {
    for (var i = 0; i < KNOWN_AGENTS.length; i++) {
      if (KNOWN_AGENTS[i].uuid === agent.uuid) return i;
    }
    return KNOWN_AGENTS.length;
  }
  found.sort(function (a, b) { return rank(a) - rank(b); });
  return found;
}

function features() {
  var saved = load(STORE.features, {}) || {};
  var out = {};
  FEATURES.forEach(function (name) { out[name] = saved[name] !== false; });
  return out;
}

function enabled(name) {
  return features()[name] !== false;
}

function aliasText() {
  return String(load(STORE.aliases, '') || '');
}

function knownContacts() {
  var list = load(STORE.knownContacts, []);
  return Array.isArray(list) ? list : [];
}

// Aliases from settings, everyone this app has texted before, and the messaging plugin's
// recent chats when it shares them.
function messageNames(messenger) {
  var known = knownContacts();
  if (messenger && messenger.chatsSource) known = known.concat(chatNames(messenger));
  return messages.withKnown(messages.parseAliases(aliasText()).aliases, known);
}

function vibe(key) {
  var v = load(key, 0) | 0;
  return VIBES.indexOf(v) >= 0 ? v : 0;
}

function selectedAgent(agents) {
  var chosen = load(STORE.agent, null);
  for (var i = 0; i < agents.length; i++) {
    if (agents[i].uuid === chosen) return agents[i];
  }
  return agents[0] || null;
}

// ------------------------------------------------------------------ "is it set up?"

// Each agent plugin serves agent/configured: true once its sign-in is done.
var configured = {};
var subscriptions = {};

function watchConfigured(agents) {
  if (!Pebble.subscribeToSource) return;
  agents.forEach(function (agent) {
    if (subscriptions[agent.uuid]) return;
    try {
      subscriptions[agent.uuid] = Pebble.subscribeToSource({
        category: 'agent',
        item: 'configured',
        plugin: agent.uuid,
        properties: ['configured'],
        onData: function (envelope) {
          var instance = (envelope.instances || [])[0];
          var prop = instance && instance.properties && instance.properties.configured;
          configured[agent.uuid] = {
            ready: !!(prop && prop.boolean && prop.boolean.value),
            hint: (prop && prop.shortText && prop.shortText.text) || ''
          };
          pushToConfigPage();
        },
        onError: function (err) {
          configured[agent.uuid] = { ready: false, hint: err && err.code === 'AUTH_REQUIRED' ? 'Sign in in its settings' : '' };
          pushToConfigPage();
        }
      });
    } catch (e) {
      log('subscribe ' + agent.name + ' failed: ' + e);
    }
  });
}

// ------------------------------------------------------------------ watch messages

var queue = [];
var sending = false;

// The transcript log (transcripts.js), shown on the settings page.
var transcriptLog = transcripts.create({ load: load, save: save, now: function () { return Date.now(); } });

// Whether the phone says it's online: true, false, or null when it doesn't say.
function online() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') return navigator.onLine;
  } catch (e) { /* not available */ }
  return null;
}

function networkWords() {
  var on = online();
  return on === true ? 'phone online' : on === false ? 'phone offline' : 'network unknown';
}

function send(message) {
  var step = transcripts.describe(message);
  if (step) transcriptLog.note(message.REQ_ID, step.text, step.outcome);
  queue.push(message);
  pump();
}

function pump() {
  if (sending || !queue.length) return;
  sending = true;
  var message = queue[0];
  var attempts = 0;
  function attempt() {
    Pebble.sendAppMessage(message, function () {
      queue.shift();
      sending = false;
      pump();
    }, function (e) {
      if (++attempts < 6) {
        setTimeout(attempt, 600);
        return;
      }
      log('sendAppMessage failed: ' + JSON.stringify(e));
      queue.shift();
      sending = false;
      pump();
    });
  }
  attempt();
}

// Lines from the settings page: trimmed, no blanks, at most 10 of 60 characters.
function cleanPrompts(list) {
  if (!Array.isArray(list)) return DEFAULT_PROMPTS.slice();
  var clean = [];
  list.forEach(function (line) {
    var text = String(line || '').replace(/[\r\n\t]+/g, ' ').trim();
    if (!text || clean.length >= PROMPTS_MAX) return;
    clean.push(text.length > PROMPT_MAX_LEN ? text.slice(0, PROMPT_MAX_LEN).trim() : text);
  });
  return clean.length ? clean : DEFAULT_PROMPTS.slice();
}

function prompts() {
  return cleanPrompts(load(STORE.prompts, DEFAULT_PROMPTS));
}

// A colour from settings: a GColor8 argb byte with full alpha (192 to 255), or 0 for the
// app's own.
function cleanColor(value) {
  var n = Number(value);
  return n >= 192 && n <= 255 && Math.floor(n) === n ? n : 0;
}

function colorWatch() {
  try {
    var info = Pebble.getActiveWatchInfo && Pebble.getActiveWatchInfo();
    if (info && /^(aplite|diorite|flint)$/.test(info.platform)) return false;
  } catch (e) { /* unknown watch */ }
  return true;
}

function autoSend() {
  var seconds = load(STORE.autoSend, AUTO_SEND_DEFAULT);
  return AUTO_SEND.indexOf(seconds) >= 0 ? seconds : AUTO_SEND_DEFAULT;
}

function reasoningLevel() {
  var v = load(STORE.reasoning, 1) | 0;
  return (v >= 0 && v <= 3) ? v : 1;
}

function pushSettings() {
  var agent = selectedAgent(listAgents());
  send({
    AGENT_NAME: agent ? agent.name : 'no agent yet',
    CONFIRM: load(STORE.confirm, false) ? 1 : 0,
    REASONING: reasoningLevel(),
    QUICK_TALK: load(STORE.quickTalk, true) ? 1 : 0,
    QUIET_LISTEN: load(STORE.quietListen, false) ? 1 : 0,
    AUTO_SEND: autoSend(),
    VIBE_ALARM: vibe(STORE.vibeAlarm),
    VIBE_TIMER: vibe(STORE.vibeTimer),
    BG_COLOR: cleanColor(load(STORE.bgColor, 0)),
    CLOCK_COLOR: cleanColor(load(STORE.clockColor, 0)),
    PROMPTS: prompts().join('\n')
  });
}

function result(requestId, ok, text, detail) {
  send({ REQ_ID: requestId, RESULT_OK: ok, RESULT_TEXT: clip(text, 60), RESULT_DETAIL: clip(detail || '', 150) });
}

// An answer to read: the watch opens the reply screen with the headline over the body.
function reply(requestId, headline, body) {
  send({ REQ_ID: requestId, RESULT_OK: 1, RESULT_TEXT: clip(headline, 60), RESULT_DETAIL: '', REPLY: clip(body || ' ', 500) });
}

var lastFollowUp = -1;

// Bedroq chat screen. kind 1: open it with question and answer; 2: a follow-up's answer.
function chat(requestId, kind, ok, question, body) {
  var msg = { REQ_ID: requestId, CHAT: kind, RESULT_OK: ok, RESULT_TEXT: 'Hermes', REPLY: clip(body || ' ', 1000) };
  if (kind === 1) msg.RESULT_DETAIL = clip(question, 200);
  send(msg);
}

function clip(text, max) {
  text = String(text || '');
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// ------------------------------------------------------------------ the work

// Bedroq: the list on the Mac, over the bridge. Off in a build without one (and in tests that
// don't fake a connection), where notes and reminders go through plugins as in Bucky.
var env = {
  send: function (message) { send(message); },
  request: hermes.request,
  wait: hermes.wait,
  id: hermes.newId,
  load: load,
  save: save,
  log: log,
  now: function () { return new Date(); },
  clock: function (date) { return prefs.time(date); },
  setTimeout: function (fn, ms) { return setTimeout(fn, ms); },
  changed: function (items, gone) { capture.settle(items, gone); }
};
var capture = captureMod.create(env);
var tasks = tasksMod.create(env);

function listOn() {
  return hermes.bridgeEnabled() && typeof XMLHttpRequest !== 'undefined';
}

// Another app picked for notes or reminders in settings still gets them.
function pickedElsewhere(kind) {
  var saved = load(kind === 'note' ? STORE.notePlugin : kind === 'reminder' ? STORE.reminderPlugin : STORE.listPlugin, '');
  return !!saved && saved !== ON_WATCH && saved !== brand.uuid;
}

// Something to save or a question about the list. True when it's dealt with here.
function listAsk(text, requestId, agents) {
  if (!listOn()) return false;
  var c = captureMod.read(text, new Date());
  if (c) {
    if (c.ask) { sendToAgent(hermesAgent(agents), text, requestId); return true; }
    var kind = c.kind === 'note' ? 'note' : c.kind === 'reminder' ? 'reminder' : 'list';
    if (!enabled(kind + 's') || pickedElsewhere(kind)) return false;
    if (c.empty) {
      result(requestId, 0, c.kind === 'reminder' ? 'Remind you of what?' : 'What should it say?', 'Say it all in one go, like "remind me to call mum tomorrow at 5".');
      return true;
    }
    if (c.smart) capture.saveSeveral(c, requestId, function (words) { result(requestId, 2, words, ''); });
    else capture.save(c, requestId, function (note) { send({ NOTE_SAVED: captureMod.cut(note, 155) }); });
    return true;
  }
  var t = tasksMod.ask(text, new Date());
  if (!t) return false;
  if (t.op === 'list') {
    result(requestId, 2, 'Getting your list...', '');
    tasks.list(t.view, requestId);
  } else {
    result(requestId, 2, t.op === 'done' ? 'Ticking it off...' : 'Moving it...', '');
    tasks.speak(t, requestId, function () { sendToAgent(selectedAgent(agents), text, requestId); });
  }
  return true;
}

function hermesAgent(agents) {
  for (var i = 0; i < agents.length; i++) if (hermes.isSelf(agents[i])) return agents[i];
  return selectedAgent(agents);
}

function handleTranscript(text, requestId) {
  log('heard: ' + text);
  transcriptLog.heard(requestId, text);
  prefs.refresh();
  var agents = listAgents();
  if (listAsk(text, requestId, agents)) return;
  if (coin.ask(text)) {
    var side = coin.flip();
    send({ REQ_ID: requestId, RESULT_OK: 1, RESULT_TEXT: side, RESULT_DETAIL: 'Flipped a coin.', COIN: side === 'Tails' ? 2 : 1 });
    return;
  }
  var addressed = intent.pickAgent(text, agents);
  if (addressed) {
    sendToAgent(addressed.agent, addressed.message, requestId);
    return;
  }
  var wtAsk = worldtime.ask(text);
  if (wtAsk) {
    var wt = worldtime.compute(wtAsk, new Date(), prefs.get().clock === '24h');
    send({ REQ_ID: requestId, RESULT_OK: 1, RESULT_TEXT: wt.targetCity, RESULT_DETAIL: wt.targetTime + ' (' + wt.diffLabel + ')', WORLD_TIME: worldtime.pack(wt) });
    return;
  }
  var pluginAction = actions.match(text, enabled);
  if (pluginAction) {
    runAction(pluginAction, requestId);
    return;
  }
  var weatherAsk = enabled('weather') ? weather.ask(text, new Date()) : null;
  if (weatherAsk) {
    answerWeather(weatherAsk, requestId, text, agents);
    return;
  }
  var phoneAsk = enabled('battery') ? phone.ask(text) : null;
  if (phoneAsk) {
    answerPhone(phoneAsk, requestId);
    return;
  }
  var musicAsk = enabled('music') ? music.ask(text) : null;
  if (musicAsk) {
    answerMusic(requestId);
    return;
  }
  if (indexAsk(text, requestId)) return;
  var messenger = enabled('messages') ? selectedMessenger() : null;
  var messageAsk = messenger ? messages.ask(text, messageNames(messenger)) : null;
  if (messageAsk) {
    prepareMessage(messenger, messageAsk, requestId);
    return;
  }
  var appAsk = enabled('apps') ? apps.ask(text) : null;
  if (appAsk) {
    launchApp(appAsk, requestId, function () { handleRest(text, requestId, agents); });
    return;
  }
  handleRest(text, requestId, agents);
}

// Notes, reminders and list items, through the note and reminder plugins chosen in settings.
function noteDest() {
  return destinations.choose(destinations.notePlugins(Pebble.enumeratePlugins ? safePlugins() : []), load(STORE.notePlugin, ''));
}

// Reminders ring on the watch unless a reminder plugin is picked in settings.
function reminderDest() {
  var saved = load(STORE.reminderPlugin, '');
  if (!saved || saved === ON_WATCH) return null;
  var found = destinations.reminderPlugins(Pebble.enumeratePlugins ? safePlugins() : []);
  for (var i = 0; i < found.length; i++) if (found[i].uuid === saved) return found[i];
  return null;
}

// Lists live in a plugin: the one picked for lists, or else the reminder plugin, or else the first.
function listDest() {
  var found = destinations.reminderPlugins(Pebble.enumeratePlugins ? safePlugins() : []);
  var saved = load(STORE.listPlugin, '') || load(STORE.reminderPlugin, '');
  return destinations.choose(found, saved);
}

// A reminder that rings on the watch, with a pin on the timeline.
function watchReminder(r, requestId) {
  var now = new Date();
  var at = r.when ? destinations.due(r.when, now) : null;
  if (!at) {
    result(requestId, 0, 'When is that?', (r.when ? 'I couldn\'t tell when "' + r.when + '" is. ' : '') + 'Try "tomorrow at 9" or "in 2 hours".');
    return;
  }
  send({ REQ_ID: requestId, CLOCK_KIND: CLOCK.reminder, CLOCK_TIME: Math.round(at.getTime() / 1000), CLOCK_LABEL: clip(r.message, WATCH_REMINDER_LEN) });
}

function indexAsk(text, requestId) {
  var nd = enabled('notes') ? noteDest() : null;
  var n = nd ? indexkit.note(text) : null;
  if (n) {
    runAction({ name: nd.name, plugin: nd.uuid, action: 'create_note', args: destinations.noteArgs(nd, n.text),
      working: 'Saving to ' + nd.name + '...', done: 'Note saved to ' + nd.name, detail: '"' + clip(n.text, 120) + '"',
      note: n.text }, requestId);
    return true;
  }
  var r = enabled('reminders') ? indexkit.reminder(text) : null;
  if (r) {
    var rd = reminderDest();
    if (!rd) {
      watchReminder(r, requestId);
      return true;
    }
    var built = destinations.reminderArgs(rd, r, new Date());
    if (built.error) {
      result(requestId, 0, 'When is that?', built.error + ' Try "tomorrow at 9" or "in 2 hours".');
      return true;
    }
    var when = built.at ? prefs.time(built.at) + (built.at.toDateString() === new Date().toDateString() ? '' : ', ' + built.at.toDateString().slice(0, 10)) : r.when;
    // Bedroq: a reminder with a time also rings on the watch (and shows in its Reminders list);
    // the app picked in settings keeps a copy. Bedroq's own plugin then skips Hermes's ping.
    var ringsOnWatch = !!(r.when && destinations.due(r.when, new Date()));
    if (ringsOnWatch && hermes.isSelf(rd)) built.args.rings_on_watch = true;
    runAction({ name: rd.name, plugin: rd.uuid, action: 'create_reminder', args: built.args,
      working: 'Setting the reminder...', done: 'Reminder set in ' + rd.name,
      detail: '"' + clip(r.message, 100) + '"' + (when ? ', ' + when : ''),
      alsoWatch: ringsOnWatch ? r : null }, requestId);
    return true;
  }
  var ld = enabled('lists') ? listDest() : null;
  var li = ld ? indexkit.listItem(text) : null;
  if (!li) return false;
  if (ld.lists) {
    runAction({ name: ld.name, plugin: ld.uuid, action: 'create_list_item', args: li.args,
      working: 'Adding it...', done: 'Added to ' + li.list, detail: '"' + clip(li.item, 120) + '"' }, requestId);
    return true;
  }
  // Store plugins keep lists as their reminders/list source; the item goes in as a reminder there.
  result(requestId, 2, 'Adding it...', '');
  destinations.findList(ld, li.list, function (instanceId, listName) {
    var args = { title: li.item };
    if (instanceId) args.instanceId = instanceId;
    runAction({ name: ld.name, plugin: ld.uuid, action: 'create_reminder', args: args, working: 'Adding it...',
      done: instanceId ? 'Added to ' + listName : 'Added to ' + ld.name,
      detail: '"' + clip(li.item, 100) + '"' + (instanceId ? '' : ' (no list called ' + li.list + ', so it\'s in your default list)') }, requestId);
  });
  return true;
}

// "Set a timer for 4:05 to take the kids home" can't be a timer. The same words with an alarm
// or a reminder instead, each checked, for the watch's "Did you mean..." screen.
function didYouMean(text, now) {
  var alarm = String(text || '').trim()
    .replace(/\b(?:a\s+|the\s+|my\s+)?timer\b/i, 'an alarm')
    .replace(/^(?:(?:ok|okay|hey|please)[,\s]+)*(?:start|begin|make|create|put on|put|add)\b/i, 'Set');
  if (!/\ban alarm\b/.test(alarm)) return null;
  var a = intent.parse(alarm, now);
  if (a.kind !== 'alarm') return null;
  var at = new Date(a.time * 1000);
  var shown = prefs.time(at) + (at.toDateString() === now.toDateString() ? '' : ' ' + at.toDateString().slice(0, 3));
  var out = { alarm: alarm, alarmShown: 'Alarm ' + shown, reminder: '', reminderShown: '', label: a.label ? '"' + a.label + '"' : '' };
  var reminderWords = alarm.replace(/\ban alarm\b/, 'a reminder');
  var r = enabled('reminders') ? indexkit.reminder(reminderWords) : null;
  if (r && r.when && destinations.due(r.when, now)) {
    out.reminder = reminderWords;
    out.reminderShown = 'Reminder ' + shown;
  }
  return out;
}

// Alarms and timers ring on the phone instead when settings say so and Timers & Alarms (Index) is there.
function clockOnPhone(action) {
  if (load(STORE.clockOn, 'watch') !== 'phone') return false;
  return !!indexkit.find(Pebble.enumeratePlugins ? safePlugins() : [], indexkit.CLOCK, action);
}

// Timers and alarms on the watch (or the phone), or else the agent.
function handleRest(text, requestId, agents) {
  var parsed = intent.parse(text, new Date());
  switch (parsed.kind) {
    case 'timer':
      if (clockOnPhone('set_timer')) {
        var length = indexkit.duration(parsed.seconds);
        runAction({ name: 'Timers & Alarms', plugin: indexkit.CLOCK, action: 'set_timer', args: indexkit.timerArgs(parsed.seconds),
          working: 'Setting a timer on your phone...', done: 'Timer set on your phone',
          detail: (parsed.label ? parsed.label + ', ' : '') + length }, requestId);
        return;
      }
      send({ REQ_ID: requestId, CLOCK_KIND: CLOCK.timer, CLOCK_TIME: parsed.seconds, CLOCK_LABEL: parsed.label || '' });
      return;
    case 'alarm':
      var phoneAlarm = clockOnPhone('set_alarm') ? indexkit.alarmArgs(parsed.time, parsed.label, new Date()) : null;
      if (phoneAlarm) {
        runAction({ name: 'Timers & Alarms', plugin: indexkit.CLOCK, action: 'set_alarm', args: phoneAlarm,
          working: 'Setting an alarm on your phone...', done: 'Alarm set on your phone',
          detail: (parsed.label ? parsed.label + ', ' : '') + prefs.time(new Date(parsed.time * 1000)) }, requestId);
        return;
      }
      // Phone alarms only take a time of day, so anything more than a day out stays on the watch.
      send({ REQ_ID: requestId, CLOCK_KIND: CLOCK.alarm, CLOCK_TIME: parsed.time, CLOCK_LABEL: parsed.label || '' });
      return;
    case 'cancel_reminder':
      // Only the watch's own reminders; a reminder plugin's are the agent's to handle.
      if (!enabled('reminders') || reminderDest()) break;
      send({ REQ_ID: requestId, CLOCK_KIND: CLOCK.cancel_reminder, CLOCK_TIME: 0, CLOCK_LABEL: parsed.label || '' });
      return;
    case 'cancel_timer':
    case 'cancel_alarm':
      send({ REQ_ID: requestId, CLOCK_KIND: CLOCK[parsed.kind], CLOCK_TIME: 0, CLOCK_LABEL: parsed.label || '' });
      return;
    case 'list':
      if (parsed.which === 'reminder' && (!enabled('reminders') || reminderDest())) break;
      send({ REQ_ID: requestId, CLOCK_KIND: CLOCK.list, CLOCK_TIME: LIST_WHICH[parsed.which] || 0, CLOCK_LABEL: '' });
      return;
    case 'unclear':
      result(requestId, 0, parsed.reason, '"' + text + '"');
      return;
    case 'didyoumean':
      var choices = didYouMean(text, new Date());
      if (!choices) {
        result(requestId, 0, 'How long should the timer be?', '"' + text + '"');
        return;
      }
      send({ REQ_ID: requestId, RESULT_OK: 4, RESULT_TEXT: 'Did you mean...', RESULT_DETAIL: clip(choices.label, 150),
        REPLY: [choices.alarm, choices.reminder, choices.alarmShown, choices.reminderShown].join('\n') });
      return;
  }
  sendToAgent(selectedAgent(agents), text, requestId);
}

function sendToAgent(agent, message, requestId) {
  if (!Pebble.invokeAction) {
    result(requestId, 0, 'Pebble app too old', 'Update the Pebble app to use agent plugins.');
    return;
  }
  if (!agent) {
    result(requestId, 0, 'No agent plugin found', 'In the Pebble app, turn on Settings > Plugins and add Claude, Muse, Grok Bot or ChatGPT.');
    return;
  }
  if (hermes.isSelf(agent) && hermes.bridgeEnabled()) {
    var quoted = '"' + message + '"';
    result(requestId, 2, 'Hermes is thinking...', quoted);
    hermes.askDirect(message, null,
      function (ok, body, run) {
        chat(requestId, 1, ok, message, body);
        fromRun(run);
      },
      function (step) { result(requestId, 2, step || 'Hermes is thinking...', quoted); },
      function () { attemptAgent(agent, message, requestId, 0); },
      log);
    return;
  }
  result(requestId, 2, 'Sending to ' + agent.name + '...', '"' + message + '"');
  attemptAgent(agent, message, requestId, 0);
}

// What Hermes added, moved or finished on the list while answering: the watch buzzes to match.
function fromRun(run) {
  if (!run || !run.items) return;
  capture.settle(run.items, run.gone);
  if (run.items.length || (run.gone && run.gone.length)) tasks.warm();
}

function attemptAgent(agent, message, requestId, retries) {
  var finished = false;
  var started = Date.now();
  function noteTry(res) {
    var what = res && res.ok ? 'ok' : (res && res.code) || 'no answer';
    var why = res && !res.ok && res.message ? ' (' + res.message + ')' : '';
    transcriptLog.note(requestId, agent.name + ' try ' + (retries + 1) + ': ' + what + why + ', ' +
      ((Date.now() - started) / 1000).toFixed(1) + 's, ' + networkWords());
  }
  Pebble.invokeAction({ plugin: agent.uuid, action: AGENT_ACTION, args: { message: message } })
    .then(function (res) {
      finished = true;
      noteTry(res);
      if (res && res.ok) {
        var quoted = '"' + message + '"';
        var sent = hermes.isSelf(agent) && res.text ? res.text : 'Sent to ' + agent.name;
        // Our own plugin: keep the watch waiting (status 2) until Hermes answers in Discord.
        var waiting = hermes.isSelf(agent) && hermes.awaitReply(res, message,
          function (headline, body) { chat(requestId, 1, 1, message, body); }, log,
          function (step) { result(requestId, 2, step || 'Hermes is thinking...', quoted); },
          function () { result(requestId, 1, sent, 'No answer yet. It will be in Discord #watch.'); });
        result(requestId, waiting ? 2 : 1, waiting ? 'Hermes is thinking...' : sent, quoted);
      } else if (res && res.code === 'PLUGIN_UNAVAILABLE' && retries < AGENT_RETRY.tries) {
        result(requestId, 2, 'Retrying ' + agent.name + ' (' + (retries + 1) + ' of ' + AGENT_RETRY.tries + ')...', res.message || '');
        var delays = AGENT_RETRY.delaysMs || [];
        var wait = delays[Math.min(retries, delays.length - 1)] || 0;
        setTimeout(function () { attemptAgent(agent, message, requestId, retries + 1); }, wait);
      } else {
        var why = explain(agent, res || {});
        result(requestId, 0, why[0], why[1]);
      }
    }, function (err) {
      if (finished) return;
      finished = true;
      noteTry({ ok: false, code: 'ERROR', message: String((err && err.message) || err || '') });
      result(requestId, 0, agent.name + ' failed', String((err && err.message) || err || ''));
    });
}

// Another plugin's action, like Find My Phone's ring. Same receipts as an agent message.
function runAction(entry, requestId) {
  if (!Pebble.invokeAction) {
    result(requestId, 0, 'Pebble app too old', 'Update the Pebble app to use plugins.');
    return;
  }
  result(requestId, 2, entry.working, '');
  Pebble.invokeAction({ plugin: entry.plugin, action: entry.action, args: entry.args || {} })
    .then(function (res) {
      if (!(res && res.ok)) {
        transcriptLog.note(requestId, entry.name + ': ' + ((res && res.code) || 'no answer') +
          (res && res.message ? ' (' + res.message + ')' : '') + ', ' + networkWords());
      }
      if (res && res.ok) {
        // Bedroq: a timed reminder also goes on the watch; its "Reminder set" is the answer.
        if (entry.alsoWatch) watchReminder(entry.alsoWatch, requestId);
        else result(requestId, 1, res.text && hermes.isSelf({ uuid: entry.plugin }) ? res.text : entry.done, entry.detail || '');
        // Bedroq: keep the note on the watch too (its Notes list).
        if (entry.note) send({ NOTE_SAVED: clip(entry.note, 159) });
      } else if (entry.alsoWatch) {
        // The app didn't take it, but it still rings on the watch.
        watchReminder(entry.alsoWatch, requestId);
      } else {
        var why = explain({ name: entry.name }, res || {});
        result(requestId, 0, why[0], why[1]);
      }
    }, function (err) {
      if (entry.alsoWatch) watchReminder(entry.alsoWatch, requestId);
      else result(requestId, 0, entry.name + ' failed', String((err && err.message) || err || ''));
    });
}

// ------------------------------------------------------------------ messages

// Installed messaging plugins, best first.
function messengers() {
  return messages.providers(Pebble.enumeratePlugins ? safePlugins() : []);
}

function selectedMessenger() {
  return messages.choose(messengers(), load(STORE.messenger, ''));
}

// Recent chat names from a plugin that shares them (a messaging "chats" source, like
// Google Messages), so "tell Alex ..." and multi-word names work. Kept for 10 minutes.
var NAMES_FRESH_MS = 10 * 60 * 1000;
function chatNames(messenger) {
  var saved = load(STORE.chatNames, null);
  return saved && saved.uuid === messenger.uuid && Array.isArray(saved.names) ? saved.names : [];
}

function refreshChatNames(force) {
  var messenger = selectedMessenger();
  if (!messenger || !messenger.chatsSource) return;
  var saved = load(STORE.chatNames, null);
  if (!force && saved && saved.uuid === messenger.uuid && Date.now() - (saved.at || 0) < NAMES_FRESH_MS) return;
  sources.read({ plugin: messenger.uuid, category: 'messaging', item: 'chats', all: true }, function (err, list) {
    if (err || !Array.isArray(list)) return;
    save(STORE.chatNames, { uuid: messenger.uuid, at: Date.now(), names: messages.chatNames(list) });
  }, 15000);
}

// Messages waiting for Select on the watch, by request id.
var pendingMessages = {};
var PENDING_MS = 5 * 60 * 1000;

function prepareMessage(provider, ask, requestId) {
  var to = ask.recipient;
  if (!ask.body) {
    result(requestId, 0, 'What should it say?', 'Say the name and the message together, like "text ' + to + ' I\'m on my way".');
    return;
  }
  if (!Pebble.invokeAction) {
    result(requestId, 0, 'Pebble app too old', 'Update the Pebble app to send messages.');
    return;
  }
  if (!load(STORE.checkMessages, true)) {
    sendMessage(provider, ask, requestId);
    return;
  }
  Object.keys(pendingMessages).forEach(function (id) {
    if (Date.now() - pendingMessages[id].at > PENDING_MS) delete pendingMessages[id];
  });
  pendingMessages[requestId] = { provider: provider, ask: ask, at: Date.now() };
  // The watch shows the words with "Select sends"; nothing goes out until then.
  send({ REQ_ID: requestId, RESULT_OK: 3, RESULT_TEXT: clip('Send to ' + to + '?', 60), RESULT_DETAIL: '', REPLY: clip(ask.body, 500) });
}

function confirmMessage(requestId) {
  var pending = pendingMessages[requestId];
  delete pendingMessages[requestId];
  if (!pending || Date.now() - pending.at > PENDING_MS) {
    result(requestId, 0, 'Not sent', 'That message waited too long. Say it again.');
    return;
  }
  sendMessage(pending.provider, pending.ask, requestId);
}

function sendMessage(provider, ask, requestId) {
  result(requestId, 2, 'Sending to ' + ask.recipient + '...', '"' + clip(ask.body, 120) + '"');
  var operation = brand.id + '-' + Date.now().toString(36) + '-' + requestId;
  Pebble.invokeAction({ plugin: provider.uuid, action: provider.action || 'send_message', args: messages.args(provider, ask.recipient, ask.body, operation) })
    .then(function (res) {
      if (res && res.ok) {
        save(STORE.knownContacts, messages.remember(knownContacts(), [ask.recipient, messages.sentName(res.text)]));
        refreshChatNames(false);
        result(requestId, 1, clip(res.text || 'Sent to ' + ask.recipient, 60), '"' + clip(ask.body, 120) + '"');
        return;
      }
      res = res || {};
      var why = (provider.uuid === messages.BEEPER_INDEX && messages.explainIndex(res)) || messages.explainKnown(res.message) ||
        (res.code === 'CHAT_SEND_FAILED' || res.code === 'UNKNOWN' ? messages.explainFailure(res.message)
          : explain({ name: provider.name }, res));
      if (res.code === 'TIMEOUT') why = ['Not sure it sent', 'Check the chat before sending again.'];
      result(requestId, 0, why[0], why[1]);
    }, function (err) {
      result(requestId, 0, 'Not sure it sent', 'Check the chat before sending again. ' + String((err && err.message) || err || ''));
    });
}

// ------------------------------------------------------------------ apps

var APPS_ERRORS = {
  PERMISSION_DENIED: ['Pebble app blocked it', 'Allow ' + brand.name + ' to see and open your watch apps in the Pebble app.'],
  UNSUPPORTED: ['Pebble app too old', 'Update the Pebble app to open apps by voice.']
};

// Opens the app if there's one by that name; otherwise "launch" says so and other verbs go on.
function launchApp(ask, requestId, otherwise) {
  if (ask.strict) result(requestId, 2, 'Looking for ' + ask.name + '...', '');
  apps.list(function (err, list) {
    var app = err ? null : apps.pick(list, ask.name);
    if (!app) {
      if (!ask.strict) return otherwise();
      var why = err ? (APPS_ERRORS[err.code] || ['Couldn\'t read your apps', err.message || 'Try again in a minute.'])
        : ['No app called ' + ask.name, 'Check the name in your watch\'s app list.'];
      result(requestId, 0, clip(why[0], 60), why[1]);
      return;
    }
    runAction({ name: 'Watch', plugin: apps.WATCH_STATE, action: 'launch_app', args: { uuid: app.uuid },
      working: 'Opening ' + app.name + '...', done: 'Opening ' + app.name }, requestId);
  });
}

// ------------------------------------------------------------------ music

var MUSIC_ERRORS = {
  NO_DATA: ['Nothing playing', 'Start something on your phone first.'],
  PERMISSION_DENIED: ['Pebble app blocked music', 'Allow ' + brand.name + ' to see what\'s playing in the Pebble app.'],
  UNSUPPORTED: ['Pebble app too old', 'Update the Pebble app to read the music.']
};

function answerMusic(requestId) {
  result(requestId, 2, 'Checking the music...', '');
  music.read(function (err, instance) {
    var answer = err ? null : music.describe(instance);
    if (!answer) {
      var why = MUSIC_ERRORS[(err && err.code) || 'NO_DATA'] || ['No music info', 'The Pebble app had nothing. Try again in a minute.'];
      result(requestId, 0, why[0], why[1]);
      return;
    }
    reply(requestId, answer.headline, answer.body);
  });
}

// Weather from the provider picked in the Pebble app, or the one picked in this app's settings.
var WEATHER_ERRORS = {
  PLUGIN_UNAVAILABLE: ['No weather provider', 'Pick one in the Pebble app under Settings, Weather.'],
  PERMISSION_DENIED: ['Pebble app blocked weather', 'Allow ' + brand.name + ' to use your location in the Pebble app.'],
  NO_LOCATION: ['No weather location', 'Add one in the Pebble app under Settings, Weather.'],
  TIMEOUT: ['No weather yet', 'The weather provider did not answer. Try again in a minute.'],
  UNSUPPORTED: ['Pebble app too old', 'Update the Pebble app to get weather.']
};

function answerWeather(question, requestId, rawText, agents) {
  result(requestId, 2, 'Checking the weather...', '');
  weather.read(load(STORE.weather, '') || null, function (err, location) {
    var answer = err ? null : weather.describe(location, question, new Date());
    if (answer && answer.fallback && rawText) {
      // Provider lacks this metric (e.g. AQI): let the agent answer instead of failing.
      sendToAgent(selectedAgent(agents || listAgents()), rawText, requestId);
      return;
    }
    if (!answer) {
      var why = WEATHER_ERRORS[(err && err.code) || 'TIMEOUT'] || ['No weather', (err && err.message) || 'The weather provider had no forecast.'];
      if (!err) why = ['No weather yet', 'The weather provider has nothing yet. Try again in a minute.'];
      result(requestId, 0, why[0], why[1]);
      return;
    }
    reply(requestId, answer.headline, answer.body);
  });
}

// The phone's battery, from the Pebble app's built-in Phone plugin.
var PHONE_ERRORS = {
  PLUGIN_UNAVAILABLE: ['Phone plugin is off', 'Turn on the Phone plugin in the Pebble app under Settings, Plugins.'],
  UNSUPPORTED: ['Pebble app too old', 'Update the Pebble app to read the phone battery.']
};

function answerPhone(question, requestId) {
  result(requestId, 2, 'Checking your phone...', '');
  phone.read(function (err, instance) {
    var answer = err ? null : phone.describe(instance);
    if (!answer) {
      var why = PHONE_ERRORS[err && err.code] || ['No battery reading', 'The Pebble app had no battery level. Try again in a minute.'];
      result(requestId, 0, why[0], why[1]);
      return;
    }
    reply(requestId, answer.headline, answer.body);
  });
}

// Turns a plugin error into a headline and a next step. Only "isn't available" is retried
// (in attemptAgent): a timeout may still have delivered, and the agent plugins ask callers
// not to resend blindly.
function explain(agent, res) {
  var name = agent.name;
  switch (res.code) {
    case 'AUTH_REQUIRED':
      return ['Sign in to ' + name, 'Open the ' + name + ' plugin settings in the Pebble app.'];
    case 'PLUGIN_UNAVAILABLE':
      return [name + ' isn\'t available', res.message || 'Check the plugin is installed and plugins are on in the Pebble app.'];
    case 'PERMISSION_DENIED':
      return ['Pebble app blocked ' + name, res.message || 'Allow ' + brand.name + ' to use it in the Pebble app.'];
    case 'TIMEOUT':
      return [name + ' didn\'t confirm', 'It may still have arrived. Check the chat before sending again.'];
    case 'RATE_LIMITED':
      return [name + ' is busy', 'Try again in a minute.'];
    case 'INVALID_ARGS':
    case 'INVALID_REQUEST':
      return [name + ' refused it', res.message || ''];
    default:
      return [name + ' failed', res.message || res.code || ''];
  }
}

// A change from the settings page, or a backup being restored: each field is checked here.
function applySettings(message) {
  if (message.agent !== undefined) save(STORE.agent, typeof message.agent === 'string' ? message.agent.slice(0, 64) : '');
  if (message.confirm !== undefined) save(STORE.confirm, !!message.confirm);
  if (message.quickTalk !== undefined) save(STORE.quickTalk, !!message.quickTalk);
  if (message.quietListen !== undefined) save(STORE.quietListen, !!message.quietListen);
  if (message.prompts !== undefined) save(STORE.prompts, cleanPrompts(message.prompts));
  if (message.weather !== undefined) save(STORE.weather, String(message.weather || ''));
  if (message.features && typeof message.features === 'object') {
    var next = features();
    FEATURES.forEach(function (name) { if (message.features[name] !== undefined) next[name] = !!message.features[name]; });
    save(STORE.features, next);
  }
  if (message.forgetContacts) save(STORE.knownContacts, []);
  if (message.aliases !== undefined) save(STORE.aliases, messages.parseAliases(String(message.aliases || '').slice(0, 4000)).lines.join('\n'));
  if (message.messenger !== undefined) {
    save(STORE.messenger, String(message.messenger || ''));
    refreshChatNames(false);
  }
  if (message.checkMessages !== undefined) save(STORE.checkMessages, !!message.checkMessages);
  if (message.vibeAlarm !== undefined) save(STORE.vibeAlarm, VIBES.indexOf(message.vibeAlarm | 0) >= 0 ? message.vibeAlarm | 0 : 0);
  if (message.notePlugin !== undefined) save(STORE.notePlugin, String(message.notePlugin || ''));
  if (message.reminderPlugin !== undefined) save(STORE.reminderPlugin, String(message.reminderPlugin || ''));
  if (message.listPlugin !== undefined) save(STORE.listPlugin, String(message.listPlugin || ''));
  if (message.clockOn !== undefined) save(STORE.clockOn, message.clockOn === 'phone' ? 'phone' : 'watch');
  if (message.bgColor !== undefined) save(STORE.bgColor, cleanColor(message.bgColor));
  if (message.clockColor !== undefined) save(STORE.clockColor, cleanColor(message.clockColor));
  if (message.autoSend !== undefined) save(STORE.autoSend, AUTO_SEND.indexOf(message.autoSend | 0) >= 0 ? message.autoSend | 0 : AUTO_SEND_DEFAULT);
  if (message.reasoning !== undefined) {
    var r = message.reasoning | 0;
    if (r >= 0 && r <= 3) {
      save(STORE.reasoning, r);
      hermes.setReasoning(r, log);
    }
  }
  if (message.vibeTimer !== undefined) save(STORE.vibeTimer, VIBES.indexOf(message.vibeTimer | 0) >= 0 ? message.vibeTimer | 0 : 0);
  if (message.knownContacts !== undefined && Array.isArray(message.knownContacts)) {
    save(STORE.knownContacts, messages.remember([], message.knownContacts.slice(0, 50).reverse()));
  }
}

// Every setting, for the settings page's backup. The transcript log and the timeline pins stay out.
var BACKUP_FIELDS = ['agent', 'confirm', 'quickTalk', 'quietListen', 'prompts', 'weather', 'features', 'aliases',
  'knownContacts', 'messenger', 'checkMessages', 'vibeAlarm', 'vibeTimer', 'clockOn', 'notePlugin', 'reminderPlugin',
  'listPlugin', 'bgColor', 'clockColor', 'autoSend'];

function settingsBackup() {
  var settings = {};
  BACKUP_FIELDS.forEach(function (name) {
    var value = load(STORE[name], undefined);
    if (value !== undefined && value !== null) settings[name] = value;
  });
  if (settings.prompts === undefined) settings.prompts = prompts();
  return { app: brand.name, kind: 'settings', saved: new Date().toISOString(), settings: settings };
}

// Restores a backup's settings (text from the page). Returns { count } or { error }.
function restoreSettings(text) {
  var backup;
  try { backup = typeof text === 'string' ? JSON.parse(text) : text; } catch (err) { return { error: 'That isn\'t a settings backup (it isn\'t JSON).' }; }
  if (!backup || typeof backup !== 'object' || backup.kind !== 'settings' || !backup.settings || typeof backup.settings !== 'object') {
    return { error: 'That isn\'t a settings backup.' };
  }
  var change = {};
  var count = 0;
  BACKUP_FIELDS.forEach(function (name) {
    if (backup.settings[name] === undefined) return;
    change[name] = backup.settings[name];
    count++;
  });
  if (!count) return { error: 'That backup has no settings in it.' };
  // The page sends prompts as lines; a backup holds them as a list.
  if (change.prompts !== undefined && !Array.isArray(change.prompts)) change.prompts = String(change.prompts).split('\n');
  applySettings(change);
  return { count: count };
}

// ------------------------------------------------------------------ settings page

function pageState() {
  var agents = listAgents();
  var chosen = selectedAgent(agents);
  return {
    brand: brand.name,
    agents: agents.map(function (agent) {
      var status = configured[agent.uuid];
      return { uuid: agent.uuid, name: agent.name, ready: status ? status.ready : null, hint: status ? status.hint : '' };
    }),
    agent: chosen ? chosen.uuid : null,
    confirm: !!load(STORE.confirm, false),
    reasoning: reasoningLevel(),
    quickTalk: !!load(STORE.quickTalk, true),
    quietListen: !!load(STORE.quietListen, false),
    autoSend: autoSend(),
    quietAvailable: !!(Pebble.invokeAction && Pebble.subscribeToSource),
    prompts: prompts(),
    defaultPrompts: DEFAULT_PROMPTS,
    weatherProviders: weather.providers(Pebble.enumeratePlugins ? safePlugins() : []),
    weather: load(STORE.weather, ''),
    features: features(),
    aliases: messages.parseAliases(aliasText()).lines.join('\n'),
    knownContacts: knownContacts(),
    messengers: messengers().map(function (m) { return { uuid: m.uuid, name: m.name }; }),
    messenger: (selectedMessenger() || {}).uuid || '',
    checkMessages: !!load(STORE.checkMessages, true),
    vibeAlarm: vibe(STORE.vibeAlarm),
    vibeTimer: vibe(STORE.vibeTimer),
    bgColor: cleanColor(load(STORE.bgColor, 0)),
    clockColor: cleanColor(load(STORE.clockColor, 0)),
    defaultColors: brand.colors || { bg: 192, clock: 255 },
    colorWatch: colorWatch(),
    clockOn: load(STORE.clockOn, 'watch') === 'phone' ? 'phone' : 'watch',
    index: { clock: !!indexkit.find(Pebble.enumeratePlugins ? safePlugins() : [], indexkit.CLOCK, 'set_timer') },
    notePlugins: destinations.notePlugins(Pebble.enumeratePlugins ? safePlugins() : []).map(function (d) { return { uuid: d.uuid, name: d.name }; }),
    notePlugin: (noteDest() || {}).uuid || '',
    reminderPlugins: [{ uuid: ON_WATCH, name: 'On the watch' }].concat(destinations.reminderPlugins(Pebble.enumeratePlugins ? safePlugins() : []).map(function (d) { return { uuid: d.uuid, name: d.name }; })),
    reminderPlugin: (reminderDest() || {}).uuid || ON_WATCH,
    listPlugins: destinations.reminderPlugins(Pebble.enumeratePlugins ? safePlugins() : []).map(function (d) { return { uuid: d.uuid, name: d.name }; }),
    listPlugin: (listDest() || {}).uuid || '',
    pluginsSupported: !!(Pebble.enumeratePlugins && Pebble.invokeAction)
  };
}

function safePlugins() {
  try { return Pebble.enumeratePlugins() || []; } catch (e) { return []; }
}

function pushToConfigPage() {
  if (!Pebble.sendConfigMessage) return;
  try {
    var state = pageState();
    state.type = 'state';
    Pebble.sendConfigMessage(state);
  } catch (e) { /* no page open */ }
}

Pebble.addEventListener('configmessage', function (e) {
  var message = e.data || {};
  if (message.type === 'state') {
    watchConfigured(listAgents());
    e.respond(pageState());
    return;
  }
  if (message.type === 'log') {
    e.respond({ entries: transcriptLog.entries() });
    return;
  }
  if (message.type === 'clearLog') {
    transcriptLog.clear();
    e.respond({ entries: [] });
    return;
  }
  if (message.type === 'set') {
    applySettings(message);
    pushSettings();
    e.respond(pageState());
    return;
  }
  if (message.type === 'exportLog') {
    var list = transcriptLog.entries();
    e.respond({ count: list.length, csv: transcripts.toCsv(list), json: transcripts.toJson(list) });
    return;
  }
  if (message.type === 'backup') {
    e.respond({ backup: JSON.stringify(settingsBackup(), null, 2) });
    return;
  }
  if (message.type === 'restore') {
    var restored = restoreSettings(message.backup);
    if (restored.error) {
      e.respond({ error: restored.error });
      return;
    }
    pushSettings();
    var page = pageState();
    page.restored = restored.count;
    e.respond(page);
    return;
  }
  e.respond({ error: 'unknown request' });
});

// ------------------------------------------------------------------ lifecycle

// ------------------------------------------------------------------ timeline

// The watch sends its whole timer, alarm and reminder list after every change.
function syncPins(text) {
  if (typeof Pebble.insertTimelinePin !== 'function') {
    log('this Pebble app has no local timeline; no pins');
    return;
  }
  var next = pins.plan(text, load(STORE.pins, []));
  next.remove.forEach(function (id) {
    try { Pebble.deleteTimelinePin(id); } catch (e) { log('delete pin ' + id + ': ' + e); }
  });
  next.pins.forEach(function (pin) {
    try { Pebble.insertTimelinePin(pin); } catch (e) { log('insert pin ' + pin.id + ': ' + e); }
  });
  save(STORE.pins, next.ids);
  log('pins: ' + next.pins.length + ' up, ' + next.remove.length + ' down');
}

// Done on a ringing reminder: "seconds<tab>words". Kept until the list has it.
var DONE_KEY = 'bedroq.ringDone';
function ringDone(text) {
  var p = text.split('\t');
  var id = capture.ringId(p[1] || '', +p[0]);
  if (!id) return;
  var waiting = load(DONE_KEY, []);
  if (waiting.indexOf(id) < 0) waiting.push(id);
  save(DONE_KEY, waiting.slice(-20));
  sendRingDone();
}

function sendRingDone() {
  load(DONE_KEY, []).forEach(function (id) {
    tasks.change({ id: id, op: 'done' }, function (status) {
      if (!status || status === 401) return; // no connection: next time
      save(DONE_KEY, load(DONE_KEY, []).filter(function (x) { return x !== id; }));
      tasks.warm();
    });
  });
}

// Ramble long-form voice notes (ramble.js): streams raw PCM to watch.hritish.com/ramble.
var ramble = rambleMod.create({
  log: log,
  onNoteSaved: function (text) { send({ NOTE_SAVED: clip(text, 159) }); },
  sendResult: function (reqId, ok, headline, body) {
    send({ RAMBLE: 2, REQ_ID: reqId, RESULT_OK: ok, RESULT_TEXT: clip(headline, 46), REPLY: clip(body, 880) });
  }
});

Pebble.addEventListener('audiostreamstart', function (e) { ramble.onStart(e); });
Pebble.addEventListener('audiostream', function (e) { ramble.onData(e); });
Pebble.addEventListener('audiostreamstop', function () { ramble.onStop(); });

Pebble.addEventListener('ready', function () {
  var agents = listAgents();
  log('ready; agents: ' + agents.map(function (a) { return a.name; }).join(', '));
  watchConfigured(agents);
  prefs.refresh(true);
  // Anything left switched from a listen that never got its "done" (the app was closed mid-way).
  quiet.stop();
  pushSettings();
  refreshChatNames(false);
  hermes.flushQueue(log);
  if (listOn()) {
    sendRingDone();
    capture.flush(function () { tasks.warm(); });
    capture.sync();
  }
});

Pebble.addEventListener('appmessage', function (e) {
  var payload = e.payload || {};
  if (payload.READY !== undefined) {
    pushSettings();
    return;
  }
  if (payload.LISTEN !== undefined) {
    if ((payload.LISTEN | 0) && load(STORE.quietListen, false)) {
      quiet.start(function () { send({ LISTEN_READY: 1 }); });
    } else if (payload.LISTEN | 0) {
      send({ LISTEN_READY: 1 });
    } else {
      quiet.stop();
    }
    // A transcript can carry the end of listening with it.
    if (payload.TRANSCRIPT === undefined) return;
  }
  if (payload.TASKS !== undefined) {
    if (listOn()) tasks.list(String(payload.TASKS), 0);
    else send({ TASKS: '!Tasks need the bridge. Rebuild Bedroq with it.' });
    return;
  }
  if (payload.TASK_DO !== undefined) {
    tasks.act(String(payload.TASK_DO));
    return;
  }
  if (payload.UNDO !== undefined) {
    var undoId = payload.UNDO | 0;
    capture.undo(undoId, function (ok) {
      send({ REQ_ID: undoId, CARD: captureMod.card(ok ? 1 : 0, 'undone', ok ? 'Taken back' : 'Couldn\'t undo', '', '', ok ? 'Not on your list any more' : 'It\'s still on your list') });
      tasks.warm();
    });
    return;
  }
  if (payload.RING_DONE !== undefined) {
    ringDone(String(payload.RING_DONE));
    return;
  }
  if (payload.PINS !== undefined) {
    syncPins(String(payload.PINS));
  }
  if (payload.THREADS !== undefined) {
    hermes.listThreads(function (text) { send({ THREADS: text || '' }); });
    return;
  }
  if (payload.LIMITS !== undefined) {
    hermes.fetchLimits((payload.LIMITS | 0) === 2, function (text) { send({ LIMITS: text || '' }); });
    return;
  }
  if (payload.OPEN_THREAD !== undefined) {
    var openId = payload.REQ_ID | 0;
    hermes.openThread(payload.OPEN_THREAD | 0, function (ok, text) {
      if (ok) send({ REQ_ID: openId, CHAT: 3, REPLY: text });
      else chat(openId, 2, 0, '', text);
    });
    return;
  }
  if (payload.FOLLOWUP !== undefined) {
    var followId = payload.REQ_ID | 0;
    if (followId === lastFollowUp) return; // a repeat of one already sent
    lastFollowUp = followId;
    log('follow-up: ' + payload.FOLLOWUP);
    hermes.followUp(String(payload.FOLLOWUP),
      function (ok, text, run) { chat(followId, 2, ok, '', text); fromRun(run); },
      log,
      function (step) { send({ REQ_ID: followId, CHAT: 4, RESULT_TEXT: clip(step, 60) }); });
    return;
  }
  if (payload.CONFIRM !== undefined) {
    save(STORE.confirm, !!(payload.CONFIRM | 0));
    pushToConfigPage();
    return;
  }
  if (payload.REASONING !== undefined) {
    var rl = payload.REASONING | 0;
    if (rl >= 0 && rl <= 3) {
      save(STORE.reasoning, rl);
      hermes.setReasoning(rl, log);
      pushToConfigPage();
    }
    return;
  }
  if (payload.CONFIRM_SEND !== undefined) {
    confirmMessage(payload.CONFIRM_SEND | 0);
    return;
  }
  if (payload.RAMBLE !== undefined) {
    ramble.handleAction(payload.RAMBLE | 0, payload.REQ_ID | 0);
    return;
  }
  if (payload.TRANSCRIPT !== undefined) {
    handleTranscript(String(payload.TRANSCRIPT), payload.REQ_ID | 0);
  }
});

module.exports = { handleTranscript: handleTranscript, listAgents: listAgents, explain: explain, syncPins: syncPins, cleanPrompts: cleanPrompts, DEFAULT_PROMPTS: DEFAULT_PROMPTS, runAction: runAction, confirmMessage: confirmMessage, AGENT_RETRY: AGENT_RETRY, cleanColor: cleanColor, settingsBackup: settingsBackup, restoreSettings: restoreSettings };
