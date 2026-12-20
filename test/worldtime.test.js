const test = require('node:test');
const assert = require('node:assert');
const worldtime = require('../src/pkjs/worldtime');

test('recognizes natural world-time phrasings for cities, countries, and zones', () => {
  assert.deepEqual(worldtime.ask('what time is it in Chicago'), { place: 'chicago', city: 'Chicago', tz: 'America/Chicago' });
  assert.deepEqual(worldtime.ask("What's the time in New York right now?"), { place: 'new york', city: 'New York', tz: 'America/New_York' });
  assert.deepEqual(worldtime.ask('time in Milan'), { place: 'milan', city: 'Milan', tz: 'Europe/Rome' });
  assert.deepEqual(worldtime.ask('Milan time'), { place: 'milan', city: 'Milan', tz: 'Europe/Rome' });
  assert.deepEqual(worldtime.ask("what's Chicago time right now"), { place: 'chicago', city: 'Chicago', tz: 'America/Chicago' });
  assert.deepEqual(worldtime.ask('time Tokyo'), { place: 'tokyo', city: 'Tokyo', tz: 'Asia/Tokyo' });
  assert.equal(worldtime.ask('tea time'), null);
  assert.equal(worldtime.ask('quiet time'), null);
  assert.deepEqual(worldtime.ask('What time is it in Germany?'), { place: 'germany', city: 'Germany', tz: 'Europe/Berlin' });
  assert.deepEqual(worldtime.ask('current time in Munich please'), { place: 'munich', city: 'Munich', tz: 'Europe/Berlin' });
  assert.deepEqual(worldtime.ask('how late is it in Tokyo?'), { place: 'tokyo', city: 'Tokyo', tz: 'Asia/Tokyo' });
  assert.deepEqual(worldtime.ask('time difference to San Francisco'), { place: 'san francisco', city: 'San Francisco', tz: 'America/Los_Angeles' });
  assert.deepEqual(worldtime.ask('what time is it in Mumbai'), { place: 'mumbai', city: 'Mumbai', tz: 'Asia/Kolkata' });
});

test('returns null for unknown places or unrelated questions so Hermes handles them', () => {
  assert.equal(worldtime.ask('what time is it in Timbuktu'), null);
  assert.equal(worldtime.ask('what is the weather in Chicago'), null);
  assert.equal(worldtime.ask('set a timer for 5 minutes'), null);
});

test('computes GMT offsets, day boundaries, half-hour offsets, and packs cleanly', () => {
  // Sunday 2026-12-20 07:26 UTC -> Dubai 11:26 AM (GMT+4), Chicago 1:26 AM (GMT-6, -10h)
  const now = new Date('2026-12-20T07:26:00Z');
  const chicago = worldtime.compute(worldtime.ask('time in Chicago'), now, false, 'Asia/Dubai');
  assert.equal(chicago.targetCity, 'Chicago');
  assert.equal(chicago.targetTime, '1:26 AM');
  assert.equal(chicago.targetGmt, 'GMT-6');
  assert.equal(chicago.localCity, 'Dubai');
  assert.equal(chicago.localTime, '11:26 AM');
  assert.equal(chicago.localGmt, 'GMT+4');
  assert.equal(chicago.diffLabel, '-10h');
  assert.equal(chicago.targetDay, 'Sun');

  // Crossing midnight backward: 2026-12-20 01:00 UTC -> Dubai 5:00 AM Sun, Chicago 7:00 PM Sat (-1d)
  const early = new Date('2026-12-20T01:00:00Z');
  const prevDay = worldtime.compute(worldtime.ask('time in Chicago'), early, false, 'Asia/Dubai');
  assert.equal(prevDay.targetTime, '7:00 PM');
  assert.equal(prevDay.targetDay, 'Sat -1d');

  // Half-hour offset: Mumbai (GMT+5:30) vs Dubai (GMT+4) -> +1h 30m
  const mumbai = worldtime.compute(worldtime.ask('time in Mumbai'), now, true, 'Asia/Dubai');
  assert.equal(mumbai.targetTime, '12:56');
  assert.equal(mumbai.targetGmt, 'GMT+5:30');
  assert.equal(mumbai.diffLabel, '+1h 30m');

  // Same timezone: Dubai vs Dubai -> Same time
  const dubai = worldtime.compute(worldtime.ask('time in Dubai'), now, false, 'Asia/Dubai');
  assert.equal(dubai.diffLabel, 'Same time');

  // Pack format has 11 tab-separated fields
  assert.equal(worldtime.pack(chicago).split('\t').length, 11);
});
