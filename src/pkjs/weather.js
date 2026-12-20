// Weather asks, answered from the weather source the Pebble app provides.
//
// The Pebble app lets you pick a weather provider (Settings → Weather): its built-in one, MET
// Norway, or any plugin that serves `weather/location`. Subscribing with no plugin gets that
// choice; this app's settings can name one instead. The pure parts (ask, describe) run under node.

var brand = require('./brand');

var sources = require('./sources');
var prefs = require('./prefs');

var DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
var SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

var BASE_PROPERTIES = ['name', 'temperature', 'feels_like', 'high', 'low', 'condition', 'condition_code',
  'precipitation', 'daily_high', 'daily_low', 'daily_condition', 'daily_condition_code',
  'daily_precipitation', 'wind_speed', 'sunrise', 'sunset', 'daily_sunrise', 'daily_sunset'];

var PROPERTIES = BASE_PROPERTIES.concat([
  'hourly_temperature', 'hourly_condition', 'hourly_condition_code', 'hourly_precipitation',
  'uv_index', 'humidity', 'aqi', 'air_quality', 'air_quality_index'
]);

function normalize(text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[,!?.]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Asks that start like an errand or a message are for the agent, even if they mention rain.
var NOT_A_QUESTION = /^(?:add|remind|note|send|text|email|message|tell|ask|set|put|write|create|schedule|cancel|delete|call)\b/;
var QUESTION = new RegExp('^(?:(?:ok|okay|hey|' + brand.wake + '|so|and)\\s+)*(?:what|whats|how|hows|will|would|is|isnt|does|do|should|shall|am|any|gonna|need|do i need|tell me|give me|check)\\b');
var ALWAYS = /\b(?:weather|forecast|aqi|air quality|uv index)\b/;
var TOPIC = /\b(?:umbrella|rain|raining|rainy|snow|snowing|snowy|jacket|coat|sweater|temperature|temp|hot|cold|warm|chilly|freezing|sunny|cloudy|degrees|humid|humidity|uv|pollution)\b/;
var ITS = new RegExp('^(?:(?:ok|okay|hey|' + brand.wake + ')\\s+)*(?:is it|it is|its|will it)\\b');

// Parse a specific time ("at 6pm", "at 8 30 tonight", "at 14:00", "in 3 hours") relative to now + day.
function parseTargetTime(t, day, now) {
  var rel = /\bin (a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) hours?\b/.exec(t);
  if (rel) {
    var hrs = NUM_WORDS[rel[1]] || parseInt(rel[1], 10);
    if (hrs > 0 && hrs <= 48) {
      return Math.round((now.getTime() + hrs * 3600000) / 1000);
    }
  }
  var m = /\b(?:at|around|by|for) (\d{1,2})(?::|\s+)(\d{2})\s*(am|pm|a m|p m)?\b/.exec(t) ||
          /\b(?:at|around|by|for) (\d{1,2})\s*(am|pm|a m|p m)\b/.exec(t) ||
          /\b(?:at|around|by) (\d{1,2})\b(?:\s+(?:oclock|tonight|this evening|this afternoon|this morning|tomorrow|today))?/.exec(t);
  if (!m) return null;
  var h = parseInt(m[1], 10);
  var mi = m[3] !== undefined ? parseInt(m[2], 10) : 0;
  var mer = m[3] !== undefined ? m[3] : (m[2] && /^[ap]/i.test(m[2]) ? m[2] : '');
  if (h > 23 || mi > 59) return null;
  if (mer) {
    var pm = /^p/i.test(mer);
    if (h === 12) h = pm ? 12 : 0;
    else if (pm && h < 12) h += 12;
  } else if (h >= 1 && h <= 12) {
    if (/\b(?:tonight|evening|afternoon)\b/.test(t) && h < 12) h += 12;
    else if (/\bmorning\b/.test(t) && h === 12) h = 0;
    else if (day === 'now' || day === 0) {
      if (h < 12 && (h < now.getHours() || (h === now.getHours() && mi <= now.getMinutes()))) h += 12;
    } else if (h <= 6) {
      h += 12;
    }
  }
  var dOff = typeof day === 'number' ? day : 0;
  var target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dOff, h, mi, 0);
  if (dOff === 0 && target.getTime() < now.getTime() - 1800000) {
    target = new Date(target.getTime() + 86400000);
  }
  return Math.round(target.getTime() / 1000);
}

// Returns null, or { day: 'now' | 0..6 days ahead | 'week', topic: 'rain'|'snow'|'sunrise'|'sunset'|'aqi'|'uv'|'humidity'|'', [at: unixSec] }.
function ask(text, now) {
  var t = normalize(text);
  if (!t || NOT_A_QUESTION.test(t)) return null;
  var sun = /\bsun\s?rise\b|\bsun (?:come|comes|coming) up\b|\bsun up\b/.test(t) ? 'sunrise'
    : /\bsun\s?set\b|\bsun (?:go|goes|going) down\b|\bsundown\b/.test(t) ? 'sunset' : '';
  var special = /\b(?:aqi|air quality|pollution)\b/.test(t) ? 'aqi'
    : /\b(?:uv index|uv)\b/.test(t) ? 'uv'
    : /\b(?:humid|humidity)\b/.test(t) ? 'humidity' : '';
  var weathery = sun || special || ALWAYS.test(t) || (TOPIC.test(t) && (QUESTION.test(t) || ITS.test(t)));
  if (!weathery) return null;
  var topic = sun || special || (/\b(?:umbrella|rain|raining|rainy|wet)\b/.test(t) ? 'rain'
    : /\b(?:snow|snowing|snowy)\b/.test(t) ? 'snow' : '');
  var day = 'now';
  var weekday = -1;
  for (var i = 0; i < 7; i++) {
    if (new RegExp('\\b' + DAYS[i] + '\\b').test(t)) weekday = i;
  }
  if (/\b(?:this|the|next) week\b|\bweek ahead\b|\bweekly\b|\b(?:5|five|7|seven|10|ten) day\b/.test(t)) day = 'week';
  else if (/\b(?:this|the) weekend\b|\bweekend\b/.test(t)) day = ((6 - now.getDay()) + 7) % 7;
  else if (/\btomorrow\b/.test(t)) day = 1;
  else if (/\bday after tomorrow\b/.test(t)) day = 2;
  else if (weekday >= 0) day = (weekday - now.getDay() + 7) % 7 + (/\bnext\b/.test(t) && weekday === now.getDay() ? 7 : 0);
  else if (/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/.test(t)) day = 0;
  if (/\bday after tomorrow\b/.test(t)) day = 2;

  var at = (!sun && !special && day !== 'week') ? parseTargetTime(t, day, now) : null;
  if (day === 'now' && topic && !special) day = 0;  // "will it rain?" is about the rest of today
  var out = { day: day, topic: topic };
  if (at !== null) {
    var targetDay = new Date(at * 1000);
    var todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var targetMid = new Date(targetDay.getFullYear(), targetDay.getMonth(), targetDay.getDate()).getTime();
    out.day = Math.max(0, Math.round((targetMid - todayMid) / 86400000));
    out.at = at;
  }
  return out;
}

function text(property, shape) {
  var payload = property && property[shape || 'shortText'];
  return payload && payload.text ? String(payload.text) : '';
}

function number(property) {
  var payload = property && property.numericValue;
  return payload && typeof payload.value === 'number' ? payload.value : null;
}

// The value of a daily series for the day `daysAhead` from now (local midnight to midnight).
function dayValue(property, shape, daysAhead, now) {
  var series = property && property.series;
  if (!series || series.start === undefined || !series.stepSec) return null;
  var values = series[shape] && series[shape].values;
  if (!values) return null;
  var day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, 12, 0, 0);
  var index = Math.floor((day.getTime() / 1000 - series.start) / series.stepSec);
  if (index < 0 || index >= values.length) return null;
  var value = values[index];
  return value === null || value === undefined ? null : value;
}

// Nearest slot in an hourly series for a unix timestamp `atSec`.
function hourIndex(property, atSec) {
  var series = property && property.series;
  if (!series || series.start === undefined || !series.stepSec) return -1;
  return Math.round((atSec - series.start) / series.stepSec);
}

function seriesAt(property, shape, index) {
  var series = property && property.series;
  if (!series || index < 0) return null;
  var values = series[shape] && series[shape].values;
  if (!values || index >= values.length) return null;
  var value = values[index];
  return value === null || value === undefined ? null : value;
}

// "72°F" -> "72°": the unit is the user's own, so it only adds width on the watch.
function deg(t) {
  return String(t || '').replace(/°\s*[FC]$/i, '°');
}

function sentence(t) {
  t = String(t || '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function dayWord(daysAhead, now) {
  if (daysAhead === 0) return 'Today';
  if (daysAhead === 1) return 'Tomorrow';
  return DAY_NAMES[new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead).getDay()];
}

function chanceLine(chance) {
  return chance === null ? '' : Math.round(chance) + '% chance of rain.';
}

function aqiLabel(n) {
  if (n <= 50) return 'Good';
  if (n <= 100) return 'Moderate';
  if (n <= 150) return 'Sensitive';
  if (n <= 200) return 'Unhealthy';
  if (n <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

function uvLabel(n) {
  if (n <= 2) return 'Low';
  if (n <= 5) return 'Moderate';
  if (n <= 7) return 'High';
  if (n <= 10) return 'Very high';
  return 'Extreme';
}

function shortHour(tsSec) {
  var d = new Date(tsSec * 1000);
  if (prefs.get().clock === '24h') return ('0' + d.getHours()).slice(-2) + ':00';
  var h = d.getHours();
  return ((h % 12) || 12) + (h < 12 ? 'am' : 'pm');
}

// Yes / maybe / no for rain or snow, from the chance and the condition.
function verdict(topic, chance, code) {
  code = String(code || '');
  if (topic === 'snow') {
    if (/snow/.test(code)) return 'Yes, snow is likely';
    if (chance !== null && chance >= 40) return 'Some chance, but not snow';
    return 'No snow expected';
  }
  if (chance !== null) {
    if (chance >= 50) return 'Yes, bring an umbrella';
    if (chance >= 25) return 'Maybe, ' + Math.round(chance) + '% chance';
    return 'Probably not';
  }
  if (/rain/.test(code)) return 'Yes, bring an umbrella';
  return 'Probably not';
}

// Turns one location's properties into { headline, body } (or { fallback: true } if the
// provider lacks the requested specialized field like AQI so the agent can answer instead).
function describe(location, question, now) {
  var p = (location && location.properties) || {};
  var place = text(p.name);
  var where = place ? 'In ' + place + '.' : '';
  var lines = [];
  var headline;

  if (question.topic === 'aqi') {
    var aqiProp = p.aqi || p.air_quality || p.air_quality_index;
    var aqiNum = number(aqiProp);
    var aqiTxt = text(aqiProp);
    if (aqiNum === null && !aqiTxt) return { fallback: true };
    var rating = aqiNum !== null ? aqiLabel(aqiNum) : '';
    headline = aqiNum !== null ? ('AQI ' + Math.round(aqiNum) + ', ' + rating) : ('AQI: ' + aqiTxt);
    lines.push(aqiTxt && aqiNum !== null && aqiTxt !== String(Math.round(aqiNum)) ? aqiTxt + '.' : 'Air quality is ' + (rating || aqiTxt).toLowerCase() + '.');
    if (where) lines.push(where);
    return { headline: headline, body: lines.join(' ') };
  }

  if (question.topic === 'uv') {
    var uvNum = number(p.uv_index);
    var uvTxt = text(p.uv_index);
    if (uvNum === null && !uvTxt) return { fallback: true };
    var uRating = uvNum !== null ? uvLabel(uvNum) : '';
    headline = uvNum !== null ? ('UV ' + Math.round(uvNum) + ', ' + uRating) : ('UV: ' + uvTxt);
    lines.push('UV index is ' + (uvNum !== null ? Math.round(uvNum) + ' (' + uRating + ')' : uvTxt) + '.');
    if (where) lines.push(where);
    return { headline: headline, body: lines.join(' ') };
  }

  if (question.topic === 'humidity') {
    var humNum = number(p.humidity);
    var humTxt = text(p.humidity);
    if (humNum === null && !humTxt) return { fallback: true };
    var hDisp = humTxt || (Math.round(humNum) + '%');
    headline = 'Humidity ' + hDisp;
    var curT = text(p.temperature) || prefs.temperature(number(p.temperature));
    var curC = text(p.condition);
    if (curT || curC) lines.push([deg(curT), curC].filter(Boolean).join(', ') + '.');
    if (where) lines.push(where);
    return { headline: headline, body: lines.join(' ') };
  }

  if (question.topic === 'sunrise' || question.topic === 'sunset') {
    var day0 = question.day === 'now' || question.day === 'week' ? 0 : question.day;
    var at = dayValue(p['daily_' + question.topic], 'timestamp', day0, now);
    if (at === null && day0 === 0) at = p[question.topic] && p[question.topic].timestamp ? p[question.topic].timestamp.value : null;
    var word = question.topic === 'sunrise' ? 'Sunrise' : 'Sunset';
    if (typeof at !== 'number') return { headline: 'No ' + word.toLowerCase() + ' time', body: 'Your weather provider doesn\'t give one for that day.' };
    headline = word + ' ' + prefs.time(new Date(at * 1000));
    lines.push(dayWord(day0, now) + (place ? ' in ' + place : '') + '.');
    return { headline: headline, body: lines.join(' ') };
  }

  // Specific hour forecast ("what's the temp gonna be at 6pm?", "will it rain at 7pm?")
  if (typeof question.at === 'number') {
    var idx = hourIndex(p.hourly_temperature, question.at);
    if (idx < 0) idx = hourIndex(p.hourly_condition, question.at);
    var hTemp = seriesAt(p.hourly_temperature, 'shortText', idx);
    if (!hTemp) {
      var hNum = seriesAt(p.hourly_temperature, 'numericValue', idx);
      if (typeof hNum === 'number') hTemp = prefs.temperature(hNum);
    }
    var hCond = seriesAt(p.hourly_condition, 'shortText', idx);
    var hCode = seriesAt(p.hourly_condition_code, 'longText', idx);
    var hChance = seriesAt(p.hourly_precipitation, 'numericValue', idx);
    if (hTemp || hCond) {
      var atLabel = prefs.time(new Date(question.at * 1000));
      var prefix = question.day > 0 ? dayWord(question.day, now) + ' ' + atLabel : atLabel;
      if (question.topic === 'rain' || question.topic === 'snow') {
        headline = verdict(question.topic, hChance, hCode);
        lines.push(prefix + ': ' + [deg(hTemp), hCond].filter(Boolean).join(', ') + '.');
      } else {
        headline = prefix + ': ' + [deg(hTemp), hCond].filter(Boolean).join(', ');
        // Show surrounding 3-hour trend when available
        var trend = [];
        var series = p.hourly_temperature && p.hourly_temperature.series;
        if (series && series.stepSec) {
          for (var off = -1; off <= 1; off++) {
            var tv = seriesAt(p.hourly_temperature, 'shortText', idx + off);
            if (!tv) {
              var tn = seriesAt(p.hourly_temperature, 'numericValue', idx + off);
              if (typeof tn === 'number') tv = prefs.temperature(tn);
            }
            if (tv) trend.push(shortHour(series.start + (idx + off) * series.stepSec) + ' ' + deg(tv));
          }
        }
        if (trend.length > 1) lines.push(trend.join(' · ') + '.');
      }
      if (chanceLine(hChance)) lines.push(chanceLine(hChance));
      if (where) lines.push(where);
      return { headline: headline, body: lines.join(' ') };
    }
    // Fall through to daily forecast if hourly doesn't cover that far out
  }

  if (question.day === 'week') {
    for (var d = 0; d < 7; d++) {
      var hi = dayValue(p.daily_high, 'shortText', d, now);
      var lo = dayValue(p.daily_low, 'shortText', d, now);
      if (hi === null && lo === null) continue;
      var cond = dayValue(p.daily_condition, 'shortText', d, now);
      var rain = dayValue(p.daily_precipitation, 'numericValue', d, now);
      var day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d).getDay();
      lines.push(SHORT_DAYS[day] + ' ' + deg(hi || '-') + '/' + deg(lo || '-') +
        (cond ? ' ' + cond : '') + (rain !== null && rain >= 20 ? ' ' + Math.round(rain) + '%' : ''));
    }
    if (!lines.length) return null;
    return { headline: place ? 'Week in ' + place : 'The week ahead', body: lines.join('\n') };
  }

  if (question.day === 'now') {
    var temp = text(p.temperature) || prefs.temperature(number(p.temperature));
    var condition = text(p.condition);
    if (!temp && !condition) return null;
    headline = [deg(temp), condition].filter(Boolean).join(', ');
    var feels = text(p.feels_like);
    if (feels && feels !== temp) lines.push('Feels like ' + deg(feels) + '.');
    var high = text(p.high) || dayValue(p.daily_high, 'shortText', 0, now);
    var low = text(p.low) || dayValue(p.daily_low, 'shortText', 0, now);
    if (high || low) lines.push([high ? 'High ' + deg(high) : '', low ? 'low ' + deg(low) : ''].filter(Boolean).join(', ') + '.');
    var nowChance = number(p.precipitation);
    if (nowChance === null) nowChance = dayValue(p.daily_precipitation, 'numericValue', 0, now);
    if (chanceLine(nowChance)) lines.push(chanceLine(nowChance));
    var wind = text(p.wind_speed);
    if (wind && !/^0\b/.test(wind)) lines.push('Wind ' + wind + '.');
    if (where) lines.push(where);
    return { headline: sentence(headline), body: lines.join(' ') };
  }

  var dayHigh = dayValue(p.daily_high, 'shortText', question.day, now);
  var dayLow = dayValue(p.daily_low, 'shortText', question.day, now);
  var dayCond = dayValue(p.daily_condition, 'shortText', question.day, now);
  var dayCode = dayValue(p.daily_condition_code, 'longText', question.day, now);
  var chance = dayValue(p.daily_precipitation, 'numericValue', question.day, now);
  if (question.day === 0) {
    dayHigh = dayHigh || text(p.high);
    dayLow = dayLow || text(p.low);
    dayCond = dayCond || text(p.condition);
    dayCode = dayCode || text(p.condition_code, 'longText');
    if (chance === null) chance = number(p.precipitation);
  }
  if (dayHigh === null && dayLow === null && !dayCond) {
    return { headline: 'No forecast that far', body: 'Your weather provider only goes a few days ahead.' };
  }
  var when = dayWord(question.day, now);
  var summary = [dayCond ? sentence(dayCond) : '', dayHigh ? 'high ' + deg(dayHigh) : '', dayLow ? 'low ' + deg(dayLow) : '']
    .filter(Boolean).join(', ');
  if (question.topic) {
    headline = verdict(question.topic, chance, dayCode);
    lines.push(when + ': ' + summary + '.');
  } else {
    headline = when + ': ' + [deg(dayHigh), dayCond].filter(Boolean).join(', ');
    lines.push(sentence(summary) + '.');
  }
  if (chanceLine(chance)) lines.push(chanceLine(chance));
  if (where) lines.push(where);
  return { headline: headline, body: lines.join(' ') };
}

// Plugins installed that serve weather, for the settings page.
function providers(plugins) {
  return (plugins || []).filter(function (plugin) {
    return (plugin.sources || []).some(function (source) {
      return source.category === 'weather' && (source.items || []).indexOf('location') >= 0;
    });
  }).map(function (plugin) { return { uuid: plugin.uuid, name: plugin.name || 'Weather' }; });
}

// One reading of the weather source. Calls done(err, location).
// Retries with BASE_PROPERTIES if a strict provider rejects optional hourly/AQI properties.
function read(pluginUuid, done) {
  sources.read({ category: 'weather', item: 'location', properties: PROPERTIES, plugin: pluginUuid }, function (err, location) {
    if (err && (err.code === 'INVALID_ARGS' || err.code === 'INVALID_REQUEST')) {
      sources.read({ category: 'weather', item: 'location', properties: BASE_PROPERTIES, plugin: pluginUuid }, function (err2, loc2) {
        if (err2 && err2.code === 'NO_DATA') err2 = { code: 'NO_LOCATION' };
        done(err2, loc2);
      });
      return;
    }
    if (err && err.code === 'NO_DATA') err = { code: 'NO_LOCATION' };
    done(err, location);
  });
}

module.exports = { ask: ask, describe: describe, providers: providers, read: read, PROPERTIES: PROPERTIES };
