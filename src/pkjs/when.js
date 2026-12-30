// Finds when something is, anywhere in what was said, and takes those words out of it.
// Runs on the phone with no network and no model.
//
//   find('call mum tomorrow at 5pm', now) ->
//     { rest: 'call mum', day: Date (midnight), time: { h: 17, m: 0 } or null, at: Date,
//       past: false, several: false, phrase: 'tomorrow at 5pm' }
//   find('buy milk', now) -> null
//
// `at` is the moment to buzz. A day with no time buzzes at 9 in the morning, but `time` stays
// null so the list shows it as "some time that day". `several` means more than one time was said
// ("call mum at 5 and book the dentist on Friday"): that's one for the model.

var worldtime = require('./worldtime');

var ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
var TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
var DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
var ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh',
  'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
var DAY_START = 9; // when a day with no time buzzes
var PARTS = { morning: 9, afternoon: 15, evening: 19, night: 20, lunchtime: 12.5 };
var ZONES = { est: 'eastern', edt: 'eastern', cst: 'central', cdt: 'central', pst: 'pacific', pdt: 'pacific', mst: 'mountain',
  gmt: 'gmt', utc: 'utc', bst: 'london', ist: 'india', gst: 'dubai', cet: 'paris', cest: 'paris', jst: 'tokyo' };

var SMALL = '(?:' + ONES.slice(1).join('|') + ')';
var WORDNUM = '(?:(?:' + Object.keys(TENS).join('|') + ')(?:[ -](?:' + ONES.slice(1, 10).join('|') + '))?|' + ONES.slice(1).reverse().join('|') + ')';
var N = '(?:\\d+(?:\\.\\d+)?|(?:a )?couple(?: of)?|(?:a )?few|half an?|an?|' + WORDNUM + ')';
var UNIT = '(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|nights?|weeks?|fortnights?|months?|years?)';
var PIECE = N + '(?: and a (?:half|quarter))? ?' + UNIT + '(?: and a (?:half|quarter))?';
var LENGTH = PIECE + '(?:,? (?:and )?' + PIECE + ')*';
var HOUR = '(?:2[0-3]|1\\d|0?\\d|' + ONES.slice(1, 13).reverse().join('|') + ')';
var MINUTE = '(?:[0-5]\\d|(?:oh|o) (?:five|\\d)|(?:twenty|thirty|forty|fifty)(?:[ -]five)?|fifteen|ten)';
var AMPM = '(?: ?(am|pm)\\b)';
var PREP = '(?:(?:at|by|around|about|before|until|till|from|@) ?(?:around |about |like )?)';
var DPREP = '(?:(by|before|on|until|till|from|starting|due|for) )?';
var DAYNUM = '(?:(\\d{1,2})(?:st|nd|rd|th)?|(?:(twenty|thirty)[ -])?(' + ORDINALS.join('|') + '|thirtieth))';
var MONTH = '(' + MONTHS.join('|') + '|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';

function re(source) { return new RegExp('^' + source, 'i'); }

function number(word) {
  word = String(word || '').toLowerCase().trim();
  if (/^\d/.test(word)) return parseFloat(word);
  if (/^half/.test(word)) return 0.5;
  if (/couple/.test(word)) return 2;
  if (/few/.test(word)) return 3;
  if (word === 'a' || word === 'an') return 1;
  var parts = word.split(/[ -]/), total = 0;
  for (var i = 0; i < parts.length; i++) {
    if (TENS[parts[i]]) total += TENS[parts[i]];
    else if (ONES.indexOf(parts[i]) >= 0) total += ONES.indexOf(parts[i]);
  }
  return total;
}

function minutes(word) {
  if (!word) return 0;
  word = word.toLowerCase().replace(/^(?:oh|o) /, '');
  return number(word);
}

function monthOf(name) {
  name = name.toLowerCase().slice(0, 3);
  for (var i = 0; i < 12; i++) if (MONTHS[i].slice(0, 3) === name) return i;
  return -1;
}

function dayNumber(digits, tens, ordinal) {
  if (digits) return +digits;
  if (/^thirtieth$/i.test(ordinal)) return 30;
  return (tens ? TENS[tens.toLowerCase()] : 0) + ORDINALS.indexOf(ordinal.toLowerCase()) + 1;
}

// "an hour and a half", "2 days", "one hour 20 minutes" -> { seconds, days, months, hours: said in hours or less }
function lengthOf(text) {
  var out = { seconds: 0, days: 0, months: 0, exact: false };
  var one = new RegExp('(' + N + ')( and a (?:half|quarter))? ?(' + UNIT + ')( and a (?:half|quarter))?', 'gi');
  var m;
  while ((m = one.exec(text))) {
    var extra = (m[2] || m[4] || '').toLowerCase();
    var n = number(m[1]) + (/half/.test(extra) ? 0.5 : /quarter/.test(extra) ? 0.25 : 0);
    var unit = m[3].toLowerCase();
    if (/^s/.test(unit)) { out.seconds += n; out.exact = true; }
    else if (/^mi/.test(unit)) { out.seconds += n * 60; out.exact = true; }
    else if (/^h/.test(unit)) { out.seconds += n * 3600; out.exact = true; }
    else if (/^[dn]/.test(unit)) out.days += n;
    else if (/^w/.test(unit)) out.days += n * 7;
    else if (/^f/.test(unit)) out.days += n * 14;
    else if (/^mo/.test(unit)) out.months += n;
    else out.months += n * 12;
  }
  return out;
}

// Each piece of a time, tried in order wherever a word starts. `read` returns the fields it sets, or
// null to pass. `weak` pieces only count beside another one.
var PIECES = [
  { re: re('(?:in|after|within)(?: about| like| around)? (' + LENGTH + ')(?:\'s? time)?\\b'), read: function (m) { return { rel: lengthOf(m[1]) }; } },
  { re: re('(' + LENGTH + ') from now\\b'), read: function (m) { return { rel: lengthOf(m[1]) }; } },
  // Days.
  { re: re(DPREP + '(?:the )?day after tomorrow\\b'), read: function () { return { day: { add: 2 } }; } },
  { re: re(DPREP + '(?:tomorrow|tmrw|tommorow|tommorrow)\\b(?!\'s)'), read: function (m) { return { day: { add: 1, before: before(m[1]) } }; } },
  { re: re('(?:later )?today\\b(?!\'s)'), read: function (m) { return /^later/i.test(m[0]) ? { day: { add: 0 }, part: 'later' } : { day: { add: 0 } }; } },
  { re: re('tonight\\b(?!\'s)'), read: function () { return { day: { add: 0 }, part: 'night' }; } },
  { re: re('(?:by |at |before |towards )?(?:the )?end of (?:the |this |(next ))?(day|week|month|year)\\b'),
    read: function (m) { return { day: { end: m[2].toLowerCase(), next: !!m[1] }, part: m[2].toLowerCase() === 'day' ? 'endofday' : undefined }; } },
  { re: re('(?:by |on |over |during |for )?(?:(?:early |late |later |sometime )?(this|next|the) )(weekend|week|month|year)\\b'),
    read: function (m) {
      var which = m[1].toLowerCase(), unit = m[2].toLowerCase();
      if (which === 'the' && (unit !== 'weekend' || !/^(?:on|over|during|by|for) /i.test(m[0]))) return null;
      return { day: { span: unit, next: which === 'next' } };
    } },
  { re: re(DPREP + '(?:the )?' + DAYNUM + '(?: of)? ' + MONTH + '\\b(?:,? (\\d{4})\\b)?'),
    read: function (m) { return { day: { date: dayNumber(m[2], m[3], m[4]), month: monthOf(m[5]), year: m[6] ? +m[6] : null, before: before(m[1]) } }; } },
  { re: re(DPREP + MONTH + ' (?:the )?' + DAYNUM + '\\b(?!:|\\s*(?:am|pm)\\b)(?:,? (\\d{4})\\b)?'),
    read: function (m) { return { day: { date: dayNumber(m[3], m[4], m[5]), month: monthOf(m[2]), year: m[6] ? +m[6] : null, before: before(m[1]) } }; } },
  { re: re(DPREP + '(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{4}|\\d{2}))?\\b'),
    read: function (m) { return { day: { date: +m[3], month: m[2] - 1, year: m[4] ? (+m[4] < 100 ? 2000 + +m[4] : +m[4]) : null, before: before(m[1]) } }; } },
  { re: re('(by|before|on|until|till|due) the ' + DAYNUM + '\\b'),
    read: function (m) { return { day: { date: dayNumber(m[2], m[3], m[4]), before: before(m[1]) } }; } },
  { re: re(DPREP + '(?:the )?((?:(?:this|next|coming|following) )*)(' + DAYS.join('|') + ')\\b(?!\'?s\\b)'),
    read: function (m) {
      return { day: { weekday: DAYS.indexOf(m[3].toLowerCase()), next: /next|following/i.test(m[2]), before: before(m[1]) }, edge: !m[1] && !m[2] };
    } },
  // Clock times.
  { re: re(PREP + '?(?:12 )?(noon|midday|midnight)\\b'), read: function (m) { return { time: /mid?night/i.test(m[1]) ? { h: 0, m: 0, set: true, midnight: true } : { h: 12, m: 0, set: true } }; } },
  { re: re(PREP + '?(' + HOUR + ')[:.](\\d{2})' + AMPM + '?(?!\\d)'), read: function (m) { return clock(m[1], m[2], m[3]); } },
  { re: re(PREP + '?(\\d{1,2})([0-5]\\d)' + AMPM), read: function (m) { return clock(m[1], m[2], m[3]); } },
  { re: re('(?:' + PREP + ')?(half|quarter) (past|after|to|till) (' + HOUR + ')(?: o\'?clock)?' + AMPM + '?\\b'),
    read: function (m) { return offClock(/half/i.test(m[1]) ? 30 : 15, m[2], m[3], m[4]); } },
  { re: re(PREP + '(' + WORDNUM + '|\\d{1,2})(?: minutes?)? (past|to|till) (' + HOUR + ')\\b' + AMPM + '?'),
    read: function (m) { return offClock(number(m[1]), m[2], m[3], m[4]); } },
  { re: re(PREP + '?(' + HOUR + ') (' + MINUTE + ')' + AMPM), read: function (m) { return clock(m[1], m[2], m[3]); } },
  { re: re(PREP + '?(' + HOUR + ')' + AMPM), read: function (m) { return clock(m[1], null, m[2]); } },
  { re: re(PREP + '?(' + HOUR + ') ?o\'?clock\\b' + AMPM + '?'), read: function (m) { return clock(m[1], null, m[2]); } },
  { re: re('(at|by|around|about|before|until|till|@) ?(?:around |about |like )?(' + HOUR + ')(?: (' + MINUTE + '))?(?![\\d.:%\\/-])\\b(?= *$|[,;.!?]| (?:to|that|about|on|in|and|or|then|sharp|tomorrow|today|tonight|this|next|for|with|' +
      DAYS.join('|') + '|' + MONTHS.join('|') + '|[a-z ]{2,18} time)\\b)'),
    read: function (m) { return clock(m[2], m[3], null); } },
  // Parts of a day.
  { re: re('(?:by |at |before )?first thing(?: in the morning)?\\b'), read: function () { return { part: 'morning' }; } },
  { re: re('(?:(?:in|by|during) the|this)(?: early| late)? (morning|afternoon|evening)\\b'), read: function (m) {
    return { part: m[1].toLowerCase(), day: /^this/i.test(m[0]) ? { add: 0 } : undefined };
  } },
  { re: re('at (night|lunchtime|lunch time)\\b'), read: function (m) { return { part: m[1].toLowerCase().replace(' ', '') }; } },
  { re: re('(?:early |late )?(morning|afternoon|evening|night)\\b'), read: function (m) { return { part: m[1].toLowerCase(), weak: true }; } },
  { re: re('(?:in |at )?(?:the )?([a-z][a-z ]{1,17}?) time\\b'), read: function (m) { return zone(m[1]); } },
  { re: re('(' + Object.keys(ZONES).join('|') + ')\\b'), read: function (m) { return zone(ZONES[m[1].toLowerCase()]); } }
];

function before(word) { return /^before$/i.test(word || ''); }

function zone(name) {
  var tz = /^(?:gmt|utc)$/i.test(name) ? 'UTC' : worldtime.zoneOf(name);
  return tz ? { zone: tz, weak: true } : null;
}

function clock(hour, minute, half) {
  var said = /^0\d/.test(hour);
  var h = number(hour), m = minutes(minute);
  if (h > 23 || m > 59) return null;
  if (half) {
    if (h > 12 || h === 0) return null;
    h = (h % 12) + (/p/i.test(half) ? 12 : 0);
    return { time: { h: h, m: m, set: true } };
  }
  return { time: { h: h, m: m, set: said || h > 12 || h === 0 } };
}

function offClock(by, way, hour, half) {
  var got = clock(hour, null, half);
  if (!got || by > 59) return null;
  var t = got.time;
  if (/to|till/i.test(way)) {
    t.h = t.set ? (t.h + 23) % 24 : (t.h + 10) % 12 + 1;
    t.m = 60 - by;
  } else {
    t.m = by;
  }
  return got;
}

function tidy(text) {
  return String(text || '').replace(/[\u2018\u2019]/g, '\'').replace(/\b([ap])\. ?m\b\.?/gi, '$1m').replace(/\s+/g, ' ').trim();
}

// Every run of pieces in the text, each { from, to, rel, day, time, part, zone }.
function runs(text) {
  var found = [], run = null, i = 0;
  function close() {
    // Weak words, or a bare weekday in the middle ("the sunday roast"), don't make a time alone.
    if (run && !run.weak && !(run.edge && run.from > 0 && !/^[\s.!?]*$/.test(text.slice(run.to)))) found.push(run);
    run = null;
  }
  while (i < text.length) {
    if (i && /[a-z0-9']/i.test(text[i - 1])) { i++; continue; }
    var hit = null, set = null;
    var here = text.slice(i);
    for (var k = 0; k < PIECES.length && !hit; k++) {
      var m = PIECES[k].re.exec(here);
      set = m && PIECES[k].read(m);
      if (set) hit = m;
    }
    if (!hit) { i++; continue; }
    var joined = run && /^[\s,]*(?:(?:and|on|at|in|of|the) )*$/i.test(text.slice(run.to, i) + ' ');
    if (run && (!joined || (set.day && run.day && !(set.day.add === 0 && !run.time)) || (set.time && run.time) || (set.rel && run.rel))) close();
    if (set.zone && !(run && run.time)) { i++; continue; }
    if (!run) run = { from: i, weak: true, edge: true };
    if (!set.weak) run.weak = false;
    if (!set.edge) run.edge = false;
    ['rel', 'day', 'time', 'part', 'zone'].forEach(function (key) {
      if (set[key] !== undefined && !(key === 'day' && run.day)) run[key] = set[key];
    });
    run.to = i + hit[0].length;
    i = run.to;
  }
  close();
  return found;
}

function midnight(date, add) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + (add || 0));
}

function lastOfMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }

// The day meant, as midnight, or null for one that can't be.
function resolveDay(d, now) {
  var today = midnight(now), out;
  if (d.add !== undefined) out = midnight(now, d.add);
  else if (d.weekday !== undefined) {
    var ahead = (d.weekday - now.getDay() + 7) % 7;
    if (!ahead && d.next) ahead = 7;
    out = midnight(now, ahead);
    out.sameWeekday = !ahead;
  } else if (d.end) {
    if (d.end === 'day') out = today;
    else if (d.end === 'week') out = midnight(now, (5 - now.getDay() + 7) % 7 + (d.next ? 7 : 0));
    else if (d.end === 'month') out = new Date(now.getFullYear(), now.getMonth() + 1 + (d.next ? 1 : 0), 0);
    else out = new Date(now.getFullYear() + (d.next ? 1 : 0), 11, 31);
  } else if (d.span) {
    if (d.span === 'weekend') out = midnight(now, (6 - now.getDay() + 7) % 7 + (d.next && now.getDay() !== 0 ? 7 : 0));
    else if (d.span === 'week') out = d.next ? midnight(now, (8 - now.getDay()) % 7 || 7) : midnight(now, now.getDay() === 5 ? 0 : (5 - now.getDay() + 7) % 7);
    else if (d.span === 'month') out = d.next ? new Date(now.getFullYear(), now.getMonth() + 1, 1) : new Date(now.getFullYear(), now.getMonth() + 1, 0);
    else out = d.next ? new Date(now.getFullYear() + 1, 0, 1) : new Date(now.getFullYear(), 11, 31);
  } else {
    if (d.date < 1 || d.date > 31 || d.month < 0 || d.month > 11) return null;
    var y = d.year || now.getFullYear(), mo = d.month === undefined ? now.getMonth() : d.month;
    for (var tries = 0; tries < 13; tries++) {
      out = d.date <= lastOfMonth(y, mo) ? new Date(y, mo, d.date) : null;
      if ((out && out >= today) || d.year) break;
      if (d.month === undefined) { mo++; if (mo > 11) { mo = 0; y++; } } else y++;
    }
    if (!out) return null;
  }
  if (d.before && out > today) out = midnight(out, -1);
  return out;
}

function addMonths(date, n) {
  var whole = Math.floor(n), total = date.getMonth() + whole;
  var y = date.getFullYear() + Math.floor(total / 12), m = total % 12;
  var out = new Date(y, m, Math.min(date.getDate(), lastOfMonth(y, m)));
  return midnight(out, Math.round((n - whole) * 30));
}

function resolve(run, now) {
  var day = null, time = run.time || null, part = run.part;
  if (run.rel) {
    var r = run.rel;
    if (r.exact && !r.months && !time) {
      var at = new Date(now.getTime() + Math.round(r.seconds + r.days * 86400) * 1000);
      return { day: midnight(at), time: { h: at.getHours(), m: at.getMinutes() }, at: at, past: false };
    }
    day = midnight(r.months ? addMonths(now, r.months) : now, Math.round(r.days));
  } else if (run.day) {
    day = resolveDay(run.day, now);
    if (!day) return null;
  }
  var said = !!time;
  if (time) {
    time = { h: time.h, m: time.m, set: time.set, midnight: time.midnight };
    if (!time.set) {
      // No am or pm said: the part of day decides, or else what people usually mean.
      if (part && part !== 'later') {
        if (part !== 'morning') time.h = time.h % 12 + (part === 'night' && (time.h < 5 || time.h === 12) ? 0 : 12);
        else time.h = time.h % 12;
      } else if (day && day > midnight(now)) {
        time.h = time.h % 12 + (time.h >= 7 && time.h <= 11 ? 0 : 12);
      } else {
        // The next time the clock shows that, but not in the small hours.
        var early = time.h % 12, nowM = now.getHours() * 60 + now.getMinutes();
        if (early >= 6 && early * 60 + time.m > nowM) time.h = early;
        else if ((early + 12) * 60 + time.m > nowM) time.h = early + 12;
        else time.h = early >= 6 && !day ? early : early + 12;
      }
      // "tonight at 1" is after midnight.
      if (part === 'night' && time.h < 5 && run.day) day = midnight(day, 1);
    } else if (time.midnight && (!day || run.day.add === 0)) {
      day = midnight(now, 1);
    }
  } else if (part) {
    var h = part === 'later' ? Math.max(18, now.getHours() + 2) : part === 'endofday' ? 17 : PARTS[part];
    if (h > 23) h = 23;
    time = { h: Math.floor(h), m: h % 1 ? 30 : 0 };
    said = true;
  }
  var bare = !day;
  if (bare) day = midnight(now);
  var t = time || { h: DAY_START, m: 0 };
  function moment() { return new Date(day.getFullYear(), day.getMonth(), day.getDate(), t.h, t.m); }
  var when = moment();
  if (run.zone && time) {
    // The time was said for somewhere else: "5pm London time".
    var guess = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), t.h, t.m);
    when = new Date(guess - worldtime.offsetOf(run.zone, new Date(guess)));
    if (bare && when <= now) when = new Date(when.getTime() + 86400000);
    return { day: midnight(when), time: { h: when.getHours(), m: when.getMinutes() }, at: when, past: when <= now };
  }
  if (when <= now && (bare || (day.sameWeekday && said))) {
    day = midnight(day, bare ? 1 : 7);
    when = moment();
  }
  if (when <= now && !time) {
    // Today with no time: this evening, while there still is one.
    var later = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18, 0);
    if (midnight(day).getTime() === midnight(now).getTime()) return { day: day, time: null, at: later > now ? later : null, past: false };
  }
  return { day: day, time: said ? { h: t.h, m: t.m } : null, at: when, past: when <= now };
}

function find(input, now) {
  now = now || new Date();
  var text = tidy(input).replace(/^for (?=(?:\d|next|this|tomorrow|today|tonight|noon|midnight|the \d))/i, '');
  var got = runs(text);
  if (!got.length) return null;
  var run = got[0], several = false;
  if (got.length === 2 && !got[0].rel && !got[1].rel && !got[0].time !== !got[1].time && !got[0].day !== !got[1].day) {
    // "tomorrow call mum at 5": the two halves of one time.
    run = { day: got[0].day || got[1].day, time: got[0].time || got[1].time, part: got[0].part || got[1].part, zone: got[0].zone || got[1].zone };
  } else if (got.length > 1) {
    several = true;
  }
  var out = resolve(run, now);
  if (!out) return null;
  var rest = '', at = 0, phrase = [];
  (several ? [got[0]] : got).forEach(function (r) {
    rest += text.slice(at, r.from) + ' ';
    phrase.push(text.slice(r.from, r.to));
    at = r.to;
  });
  rest = (rest + text.slice(at)).replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,.]+|[\s,]+$/g, '');
  out.rest = rest;
  out.phrase = phrase.join(' ');
  out.several = several;
  return out;
}

// "every Monday", "daily": the list has nothing that repeats, so these go to the model.
var REPEATS = new RegExp('\\b(?:every|each) (?:other |single |\\d+ |' + SMALL + ' )?(?:' + UNIT + '|morning|afternoon|evening|weekday|weekend|' + DAYS.join('|') + ')\\b|\\b(?:daily|weekly|monthly|yearly|hourly|on weekdays|on (?:' + DAYS.join('|') + ')s)\\b', 'i');
function repeats(text) { return REPEATS.test(text); }

module.exports = { find: find, repeats: repeats, lengthOf: lengthOf };
