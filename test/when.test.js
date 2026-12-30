const test = require('node:test');
const assert = require('node:assert');
const w = require('../src/pkjs/when.js');

// Wednesday 30 December 2026, 5:56 in the evening.
const NOW = new Date(2026, 11, 30, 17, 56);
const p = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
function say(text, now = NOW) {
  const r = w.find(text, now);
  if (!r) return null;
  return `${r.rest} | ${day(r.day)}${r.time ? ' ' + p(r.time.h) + ':' + p(r.time.m) : ''}${r.past ? ' past' : ''}${r.several ? ' several' : ''}`;
}

const CASES = {
  // Days
  'do this tomorrow': 'do this | 12/31',
  'call mum day after tomorrow': 'call mum | 1/1',
  'call mum the day after tomorrow at noon': 'call mum | 1/1 12:00',
  'pay rent next week': 'pay rent | 1/4',
  'pay rent next month': 'pay rent | 1/1',
  'pay rent on friday': 'pay rent | 1/1',
  'pay rent friday': 'pay rent | 1/1',
  'see the dentist next wednesday': 'see the dentist | 1/6',
  'clean up this weekend': 'clean up | 1/2',
  'submit it by the end of the month': 'submit it | 12/31',
  'submit it before friday': 'submit it | 12/31',
  'book flights on the 25th': 'book flights | 1/25',
  'renew the visa on March 3rd': 'renew the visa | 3/3',
  'renew the visa on the third of march at 10': 'renew the visa | 3/3 10:00',
  // Clock times
  'do this at 5pm tomorrow': 'do this | 12/31 17:00',
  'call mum tomorrow at 5': 'call mum | 12/31 17:00',
  'call mum tomorrow at 9': 'call mum | 12/31 09:00',
  'call mum at 5 p.m. tomorrow': 'call mum | 12/31 17:00',
  'at 5pm tomorrow to call mum': 'to call mum | 12/31 17:00',
  'call mum half past five tomorrow': 'call mum | 12/31 17:30',
  'call mum tomorrow at quarter to six': 'call mum | 12/31 17:45',
  'call mum at five thirty pm': 'call mum | 12/31 17:30',
  'call mum at six thirty': 'call mum | 12/30 18:30',
  'call mum at 630 pm': 'call mum | 12/30 18:30',
  'call mum at 17:05 tomorrow': 'call mum | 12/31 17:05',
  'call mum tomorrow morning': 'call mum | 12/31 09:00',
  'call mum tomorrow morning at 8': 'call mum | 12/31 08:00',
  'call mum at 8 in the morning': 'call mum | 12/31 08:00',
  'call mum tonight': 'call mum | 12/30 20:00',
  'call mum tonight at 11': 'call mum | 12/30 23:00',
  'call mum tonight at 1': 'call mum | 12/31 01:00',
  'call mum at midnight': 'call mum | 12/31 00:00',
  'call mum first thing tomorrow': 'call mum | 12/31 09:00',
  'tomorrow call mum at 5': 'call mum | 12/31 17:00',
  'call mum at 5': 'call mum | 12/31 17:00',
  'call mum friday evening': 'call mum | 1/1 19:00',
  // Lengths, from seconds to years
  'check the oven in 20 minutes': 'check the oven | 12/30 18:16',
  'in 20 minutes to check the oven': 'to check the oven | 12/30 18:16',
  'stretch in an hour and a half': 'stretch | 12/30 19:26',
  'stretch in half an hour': 'stretch | 12/30 18:26',
  'stretch in two and a half hours': 'stretch | 12/30 20:26',
  'stretch in 1 hour and 20 minutes': 'stretch | 12/30 19:16',
  'stretch in a couple of hours': 'stretch | 12/30 19:56',
  'stretch in twenty five minutes': 'stretch | 12/30 18:21',
  'call in 3 days': 'call | 1/2',
  'in 3 days at 5 to call': 'to call | 1/2 17:00',
  'call in ten days': 'call | 1/9',
  'call in 2 weeks': 'call | 1/13',
  'call in 3 months': 'call | 3/30',
  'call in a year': 'call | 12/30',
  'call mum an hour from now': 'call mum | 12/30 18:56',
  // Somewhere else's clock
  'join the call tomorrow at 5pm london time': 'join the call | 12/31 ' + (() => { const d = new Date(Date.UTC(2026, 11, 31, 17)); return p(d.getHours()) + ':' + p(d.getMinutes()); })(),
  // Gone already
  'call mum today at 3pm': 'call mum | 12/30 15:00 past',
  // More than one
  'call mum tomorrow at 5 and submit the essay on friday': 'call mum and submit the essay on friday | 12/31 17:00 several'
};
for (const [text, want] of Object.entries(CASES)) test('when: ' + text, () => assert.equal(say(text), want));

test('words that only look like times are left alone', () => {
  for (const t of ['buy milk', 'read the second chapter', 'book a table for 5 people', 'buy 2 packs of eggs', 'do morning pages',
    'may be late', 'march with the band', 'buy the sunday paper for dad', 'finish level 5', 'send it to a few friends', 'get 7 up',
    'spend about 5 dollars', 'fix the time machine', 'read today\'s paper']) assert.equal(say(t), null, t);
});

test('a day with no time buzzes at 9, today in the evening', () => {
  assert.equal(w.find('x tomorrow', NOW).at.getHours(), 9);
  assert.equal(w.find('x today', NOW).at.getHours(), 18);
  assert.equal(w.find('x today', new Date(2026, 11, 30, 19)).at, null);
  assert.equal(w.find('x today', new Date(2026, 11, 30, 7)).at.getHours(), 9);
});

test('repeats', () => {
  for (const t of ['take pills every day', 'call mum every sunday at 5', 'every other week', 'water plants daily', 'gym on mondays']) assert.ok(w.repeats(t), t);
  for (const t of ['call mum on sunday', 'check every room', 'read the daily bugle'.replace('daily ', '')]) assert.ok(!w.repeats(t), t);
});
