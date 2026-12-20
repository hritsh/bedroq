// Weather asks and how answers read.
const test = require('node:test');
const assert = require('node:assert');
const { ask, describe, providers } = require('../src/pkjs/weather.js');

const WED = new Date(2026, 10, 18, 15, 0, 0); // Wednesday afternoon
const midnight = new Date(2026, 10, 18, 0, 0, 0).getTime() / 1000;

test('weather questions and their days', () => {
  assert.deepEqual(ask("What's the current weather?", WED), { day: 'now', topic: '' });
  assert.deepEqual(ask('Will I need an umbrella tomorrow?', WED), { day: 1, topic: 'rain' });
  assert.deepEqual(ask('will it rain', WED), { day: 0, topic: 'rain' });
  assert.deepEqual(ask('weather on friday', WED), { day: 2, topic: '' });
  assert.deepEqual(ask('forecast for the week', WED), { day: 'week', topic: '' });
  assert.deepEqual(ask('is it going to snow on saturday', WED), { day: 3, topic: 'snow' });
  assert.deepEqual(ask('how cold is it', WED), { day: 'now', topic: '' });
  assert.deepEqual(ask('weather the day after tomorrow', WED), { day: 2, topic: '' });
  assert.deepEqual(ask('whats the weather this weekend', WED), { day: 3, topic: '' });
});

test('not weather', () => {
  for (const t of ['remind me to bring an umbrella', 'add rain jacket to the shopping list',
    'set a timer for 5 minutes', 'tell claude about the rain', 'play rain sounds', 'Find my phone.']) {
    assert.equal(ask(t, WED), null, t);
  }
});

const daily = (vals, shape = 'shortText') => ({ series: { start: midnight, stepSec: 86400, [shape]: { values: vals } } });
const LOCATION = { properties: {
  name: { shortText: { text: 'Browns Mills' } },
  temperature: { shortText: { text: '52°F' } },
  feels_like: { shortText: { text: '48°F' } },
  high: { shortText: { text: '55°F' } },
  low: { shortText: { text: '38°F' } },
  condition: { shortText: { text: 'Partly cloudy' } },
  precipitation: { numericValue: { value: 10 }, shortText: { text: '10%' } },
  daily_high: daily(['55°F', '61°F', '48°F', '50°F']),
  daily_low: daily(['38°F', '45°F', '35°F', '30°F']),
  daily_condition: daily(['Partly cloudy', 'Rain', 'Cloudy', 'Light snow']),
  daily_condition_code: daily(['partly_cloudy', 'light_rain', 'cloudy', 'light_snow'], 'longText'),
  daily_precipitation: daily([10, 80, 20, 40], 'numericValue'),
} };

test('now', () => {
  const a = describe(LOCATION, { day: 'now', topic: '' }, WED);
  assert.equal(a.headline, '52°, Partly cloudy');
  assert.equal(a.body, 'Feels like 48°. High 55°, low 38°. 10% chance of rain. In Browns Mills.');
});

test('umbrella tomorrow', () => {
  const a = describe(LOCATION, { day: 1, topic: 'rain' }, WED);
  assert.equal(a.headline, 'Yes, bring an umbrella');
  assert.equal(a.body, 'Tomorrow: Rain, high 61°, low 45°. 80% chance of rain. In Browns Mills.');
});

test('a weekday and snow', () => {
  assert.equal(describe(LOCATION, { day: 2, topic: '' }, WED).headline, 'Friday: 48°, Cloudy');
  assert.equal(describe(LOCATION, { day: 3, topic: 'snow' }, WED).headline, 'Yes, snow is likely');
});

test('the week, and past the forecast', () => {
  const w = describe(LOCATION, { day: 'week', topic: '' }, WED);
  assert.equal(w.headline, 'Week in Browns Mills');
  assert.equal(w.body.split('\n')[1], 'Thu 61°/45° Rain 80%');
  assert.equal(describe(LOCATION, { day: 6, topic: '' }, WED).headline, 'No forecast that far');
});

test('weather providers from the plugin list', () => {
  const list = providers([
    { uuid: 'a', name: 'Weather', sources: [{ category: 'weather', items: ['location'] }] },
    { uuid: 'b', name: 'Claude', sources: [], actions: [{ name: 'send_to_agent' }] },
    { uuid: 'c', name: 'MET Norway Weather', sources: [{ category: 'weather', items: ['location'] }] },
  ]);
  assert.deepEqual(list.map((p) => p.name), ['Weather', 'MET Norway Weather']);
});

test('hourly forecasts at specific times and relative hours', () => {
  const hourly = (vals, shape = 'shortText') => ({ series: { start: midnight, stepSec: 3600, [shape]: { values: vals } } });
  const temps = Array.from({ length: 48 }, (_, i) => `${60 + (i % 12)}°F`);
  const conds = Array.from({ length: 48 }, (_, i) => (i === 18 ? 'Clear' : 'Partly cloudy'));
  const precip = Array.from({ length: 48 }, (_, i) => (i === 18 ? 10 : 60));
  const loc = {
    properties: {
      ...LOCATION.properties,
      hourly_temperature: hourly(temps),
      hourly_condition: hourly(conds),
      hourly_precipitation: hourly(precip, 'numericValue'),
    },
  };
  const q6 = ask("what's the temp gonna be at 6pm?", WED);
  assert.equal(q6.day, 0);
  assert.equal(typeof q6.at, 'number');
  const r6 = describe(loc, q6, WED);
  assert.equal(r6.headline, '6:00 PM: 66°, Clear');
  assert.match(r6.body, /5pm 65° · 6pm 66° · 7pm 67°/);

  const qRel = ask('weather in 3 hours', WED);
  assert.equal(describe(loc, qRel, WED).headline, '6:00 PM: 66°, Clear');

  const qRain = ask('will it rain at 7pm?', WED);
  assert.equal(describe(loc, qRain, WED).headline, 'Yes, bring an umbrella');
});

test('AQI, UV, and humidity from weather source (with fallback when missing)', () => {
  assert.deepEqual(ask("what's the aqi?", WED), { day: 'now', topic: 'aqi' });
  assert.deepEqual(ask('how is the air quality', WED), { day: 'now', topic: 'aqi' });
  assert.deepEqual(ask('what is the uv index', WED), { day: 'now', topic: 'uv' });
  assert.deepEqual(ask('how humid is it', WED), { day: 'now', topic: 'humidity' });

  const loc = {
    properties: {
      ...LOCATION.properties,
      aqi: { numericValue: { value: 42 } },
      uv_index: { numericValue: { value: 7 } },
      humidity: { numericValue: { value: 58 } },
    },
  };
  assert.equal(describe(loc, ask("what's the aqi?", WED), WED).headline, 'AQI 42, Good');
  assert.equal(describe(loc, ask('what is the uv index', WED), WED).headline, 'UV 7, High');
  assert.equal(describe(loc, ask('how humid is it', WED), WED).headline, 'Humidity 58%');

  // When provider lacks AQI, signal fallback to agent rather than erroring
  assert.deepEqual(describe(LOCATION, ask("what's the aqi?", WED), WED), { fallback: true });
});
