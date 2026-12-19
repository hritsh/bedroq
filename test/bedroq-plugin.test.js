// Bedroq's bundled Hermes plugin: what it posts, and the offline queue.
// Loads the template with a fake webhook, so no private values are needed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(fetchImpl) {
  const store = {};
  const local = {};
  const posts = [];
  const src = fs.readFileSync(path.join(__dirname, '../src/plugin/index.template.js'), 'utf8')
    .replace('__WEBHOOK_URL__', 'https://discord.com/api/webhooks/1/test');
  const sandbox = {
    module: { exports: {} },
    console,
    JSON, Date, String, Math,
    localStorage: { getItem: (k) => (k in local ? local[k] : null), setItem: (k, v) => { local[k] = String(v); } },
    Pebble: {
      registerActionHandler() {},
      secureStorage: {
        getItem: async (k) => (k in store ? store[k] : null),
        setItem: async (k, v) => { store[k] = v; },
      },
    },
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      posts.push(body.content);
      return fetchImpl(body.content);
    },
  };
  vm.runInNewContext(src, sandbox);
  return { plugin: sandbox.module.exports, posts, store, local };
}

const ok = (id) => async () => ({ status: 200, json: async () => ({ id }) });
const offline = async () => { throw new TypeError('Network request failed'); };

test('each action posts the prefix watch-capture expects', async () => {
  const { plugin, posts } = load(ok('42'));
  assert.deepEqual(await plugin.run({ action: 'create_note', args: { text: '  buy  oat milk ' } }), { ok: true, text: 'Saved to inbox', id: '42' });
  await plugin.run({ action: 'send_to_agent', args: { message: 'what is on my calendar' } });
  await plugin.run({ action: 'create_reminder', args: { title: 'call mom' } });
  await plugin.run({ action: 'create_reminder', args: { title: 'stretch', due_iso: '2026-12-18T18:00:00+04:00', timezone: 'Asia/Dubai' } });
  assert.deepEqual(posts, [
    'note buy oat milk',
    'hermes what is on my calendar',
    'remind me to call mom',
    'remind me to stretch at 2026-12-18T18:00:00+04:00 (Asia/Dubai)',
  ]);
});

test('offline posts wait in the queue and go out first, in order, once back online', async () => {
  let online = false;
  const { plugin, posts, local } = load(async (content) => {
    if (!online) throw new TypeError('Network request failed');
    return { status: 200, json: async () => ({ id: 'x' }) };
  });
  const first = await plugin.run({ action: 'create_note', args: { text: 'first' } });
  const second = await plugin.run({ action: 'create_note', args: { text: 'second' } });
  assert.equal(first.text, 'Saved offline (1 waiting)');
  assert.equal(second.text, 'Saved offline (2 waiting)');
  assert.equal(local['bedroq.queued'], '2');
  online = true;
  posts.length = 0;
  await plugin.run({ action: 'create_note', args: { text: 'third' } });
  assert.match(posts[0], /^note first \(said at \d{1,2}:\d\d[ap]m\)$/);
  assert.match(posts[1], /^note second \(said at /);
  assert.equal(posts[2], 'note third');
  assert.equal(local['bedroq.queued'], '0');
});

test('flush_queue reports what went out and what is left', async () => {
  let online = false;
  const { plugin } = load(async () => {
    if (!online) throw new TypeError('offline');
    return { status: 204, json: async () => ({}) };
  });
  await plugin.run({ action: 'create_note', args: { text: 'later' } });
  online = true;
  const res = await plugin.run({ action: 'flush_queue', args: {} });
  assert.deepEqual(JSON.parse(res.text), { sent: 1, waiting: 0 });
});

test('a webhook that is gone is an error, not a queued post', async () => {
  const { plugin, store } = load(async () => ({ status: 404, json: async () => ({}) }));
  const res = await plugin.run({ action: 'create_note', args: { text: 'x' } });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'AUTH_REQUIRED');
  assert.equal(store.queue, undefined);
});

test('empty input is refused', async () => {
  const { plugin } = load(offline);
  assert.equal((await plugin.run({ action: 'create_note', args: { text: '   ' } })).code, 'INVALID_ARGS');
  assert.equal((await plugin.run({ action: 'nope', args: {} })).code, 'PLUGIN_UNAVAILABLE');
});

test('a reminder that rings on the watch is marked so Hermes does not ping too', async () => {
  const { plugin, posts } = load(ok('9'));
  await plugin.run({ action: 'create_reminder', args: { title: 'stretch', due_iso: '2026-12-18T18:00:00+04:00', rings_on_watch: true } });
  assert.equal(posts[0], 'remind me to stretch at 2026-12-18T18:00:00+04:00 (rings on watch)');
});

test('progressStep maps Hermes tool steps to friendly labels and ignores real replies', () => {
  const hermes = require('../src/pkjs/hermes');
  assert.equal(hermes.progressStep('📚 Reading skill use-spark'), 'Checking email...');
  assert.equal(
    hermes.progressStep('📚 Reading skill use-spark\n💻 terminal\n```\nspark emails --page-size 5\n```'),
    'Checking email...'
  );
  assert.equal(
    hermes.progressStep('📚 Reading skill use-spark\n💻 terminal\n```\nspark emails --page-size 5\n```\n```\nspark thread 10739\n```'),
    'Reading email...'
  );
  assert.equal(hermes.progressStep('💻 terminal\n```\nspark calendar today\n```'), 'Checking calendar...');
  assert.equal(hermes.progressStep('🔍 Searching the web for Dubai weather'), 'Searching: Dubai weather');
  assert.equal(hermes.progressStep('💻 terminal\n```\n~/.local/bin/t3watch start bedroq "fix"\n```'), 'Starting T3 thread...');
  assert.equal(hermes.progressStep('💻 terminal\n```\n~/.local/bin/t3watch threads\n```'), 'Checking T3 Code...');
  assert.equal(hermes.progressStep('🌐 Fetching https://example.com/page'), 'Reading webpage...');
  assert.equal(hermes.progressStep('💭 Checking calendar...'), 'Checking calendar...');
  assert.equal(hermes.progressStep('Dubai is mostly sunny and 28°C right now.'), null);
  assert.equal(hermes.progressStep('⏰ Stretch'), null);
  assert.equal(hermes.progressStep('☀️ Sunny and 28°C'), null);
});

test('formatLimits computes remaining pct, even-pace tick, and reset countdowns', () => {
  const hermes = require('../src/pkjs/hermes');
  const now = 1797592800;
  const text = hermes.formatLimits({
    at: now - 120,
    providers: [
      { id: 'claude', name: 'Claude', windows: [{ kind: '5h', left: 51, resetsAt: now + 10800, dur: 18000 }] },
      { id: 'codex', name: 'Codex', windows: [{ kind: '7d', left: 39, resetsAt: now + 382550, dur: 604800 }] },
    ],
  }, now);
  assert.equal(text, [
    'P\to\tClaude',
    'W\to\t5h\t51\t60\t3h 00m',
    'P\tc\tCodex',
    'W\tc\t7d\t39\t63\t4d 10h',
    'A\t2m ago · Select: refresh',
  ].join('\n'));
});

test('isNotice filters Hermes system banners so they never hijack replies', () => {
  const hermes = require('../src/pkjs/hermes');
  assert.equal(hermes.isNotice('✓ Plugins updated automatically: google (4ddf7c2c → 78280025). Turn this off with `hermes plugins auto-update off`.'), true);
  assert.equal(hermes.isNotice('⏳ Still working...'), true);
  assert.equal(hermes.isNotice('Sent Phone Plug on WhatsApp: "iPhone 13 mini ki battery?"'), false);
  assert.equal(
    hermes.cleanReply('Season 3, episode 2: “eps3.2_legacy.so.” ([springfieldspringfield.co.uk](https://example.com/?utm_source=openai))'),
    'Season 3, episode 2: “eps3.2_legacy.so.”'
  );
});
