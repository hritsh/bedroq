var test = require('node:test');
var assert = require('node:assert/strict');
var rambleMod = require('../src/pkjs/ramble');

test('buildWav writes valid 16kHz 16-bit mono RIFF header and PCM payload', function () {
  var c1 = new Uint8Array([1, 2, 3, 4]);
  var c2 = new Uint8Array([5, 6]);
  var wav = rambleMod.buildWav([c1, c2], 6, 16000);
  assert.equal(wav.length, 50);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(String.fromCharCode(wav[36], wav[37], wav[38], wav[39]), 'data');
  var dv = new DataView(wav.buffer);
  assert.equal(dv.getUint32(4, true), 42);
  assert.equal(dv.getUint32(24, true), 16000);
  assert.equal(dv.getUint16(34, true), 16);
  assert.equal(dv.getUint32(40, true), 6);
  assert.deepEqual(Array.from(wav.slice(44)), [1, 2, 3, 4, 5, 6]);
});

test('encodeBase64 matches Node Buffer base64 for arbitrary byte lengths', function () {
  [0, 1, 2, 3, 44, 1000].forEach(function (n) {
    var arr = new Uint8Array(n);
    for (var i = 0; i < n; i++) arr[i] = (i * 73 + 19) & 255;
    assert.equal(rambleMod.encodeBase64(arr), Buffer.from(arr).toString('base64'));
  });
});

test('ramble buffers stream chunks, uploads on save, and calls onNoteSaved + sendResult', function () {
  var saved = [];
  var results = [];
  var posted = null;

  var r = rambleMod.create({
    getBridge: function () { return { url: 'https://watch.hritish.com', token: 'tok123' }; },
    onNoteSaved: function (t) { saved.push(t); },
    sendResult: function (id, ok, h, b) { results.push({ id: id, ok: ok, h: h, b: b }); },
    makeXhr: function () {
      var headers = {};
      var xhr = {
        status: 200,
        responseText: JSON.stringify({ ok: true, file: 'My long idea.md', text: 'My long idea — with smart quotes “yes”.' }),
        open: function (m, u) { posted = { method: m, url: u, headers: headers }; },
        setRequestHeader: function (k, v) { headers[k] = v; },
        send: function (body) {
          posted.body = JSON.parse(body);
          xhr.onload();
        }
      };
      return xhr;
    }
  });

  r.onStart({ sampleRate: 16000, format: 'pcm16le' });
  r.onData({ data: new Int16Array(2000).buffer }); // 4000 bytes
  r.onStop();
  r.handleAction(1, 42);

  assert.equal(posted.method, 'POST');
  assert.equal(posted.url, 'https://watch.hritish.com/ramble');
  assert.equal(posted.headers.Authorization, 'Bearer tok123');
  var decoded = Buffer.from(posted.body.audio_b64, 'base64');
  assert.equal(decoded.length, 4044);
  assert.equal(decoded.slice(0, 4).toString('ascii'), 'RIFF');
  assert.deepEqual(saved, ['My long idea - with smart quotes "yes".']);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 42);
  assert.equal(results[0].ok, 1);
  assert.equal(results[0].h, 'Saved to Obsidian');
});

test('ramble cancel discards buffered audio without uploading', function () {
  var uploaded = false;
  var r = rambleMod.create({
    getBridge: function () { return { url: 'https://watch.hritish.com', token: 'tok' }; },
    makeXhr: function () { uploaded = true; return { open: function () {}, setRequestHeader: function () {}, send: function () {} }; }
  });
  r.onStart({ sampleRate: 16000 });
  r.onData({ data: new Int16Array(2000).buffer });
  r.handleAction(0, 0);
  r.onStop();
  assert.equal(uploaded, false);
  assert.equal(r._state().totalBytes, 0);
});

test('buildImaAdpcmWav compresses 16-bit PCM ~4x with valid 0x0011 header and fact chunk', function () {
  var samples = new Int16Array(16000); // 1 second = 32000 PCM bytes
  for (var i = 0; i < samples.length; i++) {
    samples[i] = Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / 16000));
  }
  var u8 = new Uint8Array(samples.buffer);
  var adpcm = rambleMod.buildImaAdpcmWav([u8.subarray(0, 12345), u8.subarray(12345)], u8.byteLength, 16000);
  var dv = new DataView(adpcm.buffer);

  assert.equal(String.fromCharCode(adpcm[0], adpcm[1], adpcm[2], adpcm[3]), 'RIFF');
  assert.equal(String.fromCharCode(adpcm[8], adpcm[9], adpcm[10], adpcm[11]), 'WAVE');
  assert.equal(dv.getUint16(20, true), 0x0011); // IMA-ADPCM
  assert.equal(dv.getUint16(22, true), 1);      // mono
  assert.equal(dv.getUint32(24, true), 16000);  // sample rate
  assert.equal(dv.getUint16(32, true), 256);    // block align
  assert.equal(dv.getUint16(34, true), 4);      // 4-bit
  assert.equal(dv.getUint16(38, true), 505);    // samples per block
  assert.equal(String.fromCharCode(adpcm[40], adpcm[41], adpcm[42], adpcm[43]), 'fact');
  assert.equal(dv.getUint32(48, true), 16000);  // total samples
  assert.equal(String.fromCharCode(adpcm[52], adpcm[53], adpcm[54], adpcm[55]), 'data');
  // 16000 / 505 = 32 blocks * 256 = 8192 data bytes -> 8252 total vs 32044 PCM WAV (~3.9x smaller)
  assert.equal(adpcm.length, 60 + 32 * 256);
  assert.ok(adpcm.length < u8.byteLength / 3.5);
});

test('voice-note action (2) uploads lossless PCM WAV to /voice-note without saving a text note', function () {
  var saved = [];
  var results = [];
  var posted = null;

  var r = rambleMod.create({
    getBridge: function () { return { url: 'https://watch.hritish.com', token: 'tok123' }; },
    onNoteSaved: function (t) { saved.push(t); },
    sendResult: function (id, ok, h, b) { results.push({ id: id, ok: ok, h: h, b: b }); },
    makeXhr: function () {
      var headers = {};
      var xhr = {
        status: 200,
        responseText: JSON.stringify({ ok: true, file: 'voice-note-2026-12-24-151500.flac', bytes: 15200 }),
        open: function (m, u) { posted = { method: m, url: u, headers: headers }; },
        setRequestHeader: function (k, v) { headers[k] = v; },
        send: function (body) {
          posted.body = JSON.parse(body);
          xhr.onload();
        }
      };
      return xhr;
    }
  });

  r.onStart({ sampleRate: 16000, format: 'pcm16le' });
  r.onData({ data: new Int16Array(16000).buffer }); // 1.0s = 32000 bytes PCM
  r.onStop();
  r.handleAction(2, 77);

  assert.equal(posted.method, 'POST');
  assert.equal(posted.url, 'https://watch.hritish.com/voice-note');
  var decoded = Buffer.from(posted.body.audio_b64, 'base64');
  assert.equal(decoded.readUInt16LE(20), 1); // Lossless 16-bit PCM WAV
  assert.equal(decoded.length, 32044);
  assert.deepEqual(saved, []);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 77);
  assert.equal(results[0].ok, 1);
  assert.equal(results[0].h, 'Voice note sent');
  assert.match(results[0].b, /0:01 \(15 KB \.flac\)/);
  assert.match(results[0].b, /#voice-notes/);
});
