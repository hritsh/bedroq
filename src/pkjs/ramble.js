// Bedroq: Ramble long-form voice capture.
// Buffers raw 16 kHz 16-bit mono PCM chunks streamed from the watch via SDK 4.44's
// mic_stream_to_phone_start() (audiostreamstart / audiostream / audiostreamstop),
// wraps them in a WAV container, and POSTs base64 JSON to watch.hritish.com/ramble
// where the Air transcribes via Parakeet 0.6B and saves to Obsidian Inbox.

var secrets = {};
try { secrets = require('./secrets'); } catch (e) {}

var MAX_PCM_BYTES = 12 * 1024 * 1024; // ~6.25 min of 16 kHz 16-bit mono PCM
var MIN_PCM_BYTES = 3200;             // 0.1s minimum
var STOP_GRACE_MS = 1500;
var UPLOAD_TIMEOUT_MS = 90000;

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toUint8(data) {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

function buildWav(chunks, totalBytes, sampleRate) {
  var sr = sampleRate || 16000;
  var out = new Uint8Array(44 + totalBytes);
  var dv = new DataView(out.buffer);
  // "RIFF"
  out[0] = 82; out[1] = 73; out[2] = 70; out[3] = 70;
  dv.setUint32(4, 36 + totalBytes, true);
  // "WAVEfmt "
  out[8] = 87; out[9] = 65; out[10] = 86; out[11] = 69;
  out[12] = 102; out[13] = 109; out[14] = 116; out[15] = 32;
  dv.setUint32(16, 16, true);       // PCM fmt chunk size
  dv.setUint16(20, 1, true);        // PCM format = 1
  dv.setUint16(22, 1, true);        // mono
  dv.setUint32(24, sr, true);       // sample rate
  dv.setUint32(28, sr * 2, true);   // byte rate (16-bit mono)
  dv.setUint16(32, 2, true);        // block align
  dv.setUint16(34, 16, true);       // bits per sample
  // "data"
  out[36] = 100; out[37] = 97; out[38] = 116; out[39] = 97;
  dv.setUint32(40, totalBytes, true);
  var off = 44;
  for (var i = 0; i < chunks.length; i++) {
    out.set(chunks[i], off);
    off += chunks[i].byteLength;
  }
  return out;
}

function encodeBase64(bytes) {
  var len = bytes.length;
  var parts = [];
  var chunk = '';
  for (var i = 0; i < len; i += 3) {
    var a = bytes[i];
    var b = i + 1 < len ? bytes[i + 1] : 0;
    var c = i + 2 < len ? bytes[i + 2] : 0;
    var n = (a << 16) | (b << 8) | c;
    chunk += B64[(n >> 18) & 63] +
      B64[(n >> 12) & 63] +
      (i + 1 < len ? B64[(n >> 6) & 63] : '=') +
      (i + 2 < len ? B64[n & 63] : '=');
    if (chunk.length >= 16384) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (chunk) parts.push(chunk);
  return parts.join('');
}

function asciiWatchText(text) {
  return String(text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function create(opts) {
  var log = (opts && opts.log) || function () {};
  var sendResult = (opts && opts.sendResult) || function () {};
  var onNoteSaved = (opts && opts.onNoteSaved) || function () {};
  var getBridge = (opts && opts.getBridge) || function () {
    return { url: secrets.bridgeUrl || '', token: secrets.bridgeToken || '' };
  };
  var makeXhr = (opts && opts.makeXhr) || function () { return new XMLHttpRequest(); };

  var chunks = [];
  var totalBytes = 0;
  var sampleRate = 16000;
  var active = false;
  var pendingSave = null; // { reqId, timer }

  function clearBuffer() {
    chunks = [];
    totalBytes = 0;
  }

  function clearPending() {
    if (pendingSave && pendingSave.timer) clearTimeout(pendingSave.timer);
    pendingSave = null;
  }

  function onStart(e) {
    clearPending();
    clearBuffer();
    sampleRate = (e && e.sampleRate) ? (e.sampleRate | 0) : 16000;
    active = true;
    log('ramble stream started (' + sampleRate + ' Hz)');
  }

  function onData(e) {
    if (!active) return;
    var u8 = toUint8(e && e.data);
    if (!u8 || !u8.byteLength) return;
    if (totalBytes + u8.byteLength > MAX_PCM_BYTES) return;
    // Copy so Pebble runtime can reuse the underlying ArrayBuffer safely.
    var copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    chunks.push(copy);
    totalBytes += copy.byteLength;
  }

  function flushUpload(reqId) {
    clearPending();
    var captured = chunks;
    var bytes = totalBytes;
    var sr = sampleRate;
    clearBuffer();

    if (bytes < MIN_PCM_BYTES) {
      sendResult(reqId, 0, 'Nothing recorded', 'No audio arrived from the watch. Check WatchMicrophone permission.');
      return;
    }
    var bridge = getBridge();
    if (!bridge || !bridge.url || !bridge.token) {
      sendResult(reqId, 0, 'Bridge not set', 'Rebuild Bedroq with watch.hritish.com bridge secrets.');
      return;
    }

    var secs = (bytes / (sr * 2)).toFixed(1);
    log('ramble uploading ' + secs + 's (' + bytes + ' bytes PCM) to ' + bridge.url + '/ramble');
    var wav = buildWav(captured, bytes, sr);
    var payload = JSON.stringify({ audio_b64: encodeBase64(wav) });

    var xhr = makeXhr();
    xhr.open('POST', bridge.url + '/ramble');
    xhr.setRequestHeader('Authorization', 'Bearer ' + bridge.token);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.onload = function () {
      var parsed = null;
      try { parsed = JSON.parse(xhr.responseText); } catch (err) {}
      if (xhr.status === 200 && parsed && parsed.ok) {
        var clean = asciiWatchText(parsed.text || '');
        log('ramble saved: ' + (parsed.file || 'note'));
        if (clean) onNoteSaved(clean);
        sendResult(reqId, 1, 'Saved to Obsidian', clean || 'Saved.');
        return;
      }
      var errMsg = (parsed && parsed.error) || ('HTTP ' + xhr.status);
      log('ramble failed: ' + errMsg);
      sendResult(reqId, 0, 'Ramble failed', asciiWatchText(errMsg));
    };
    xhr.onerror = function () {
      log('ramble network error');
      sendResult(reqId, 0, 'Air unreachable', 'Couldn\'t reach watch.hritish.com. Check phone internet.');
    };
    xhr.ontimeout = function () {
      log('ramble upload timeout');
      sendResult(reqId, 0, 'Timed out', 'Air took too long to transcribe. Check Obsidian.');
    };
    xhr.send(payload);
  }

  function onStop() {
    active = false;
    log('ramble stream stopped (' + totalBytes + ' bytes)');
    if (pendingSave) {
      var reqId = pendingSave.reqId;
      flushUpload(reqId);
    }
  }

  function handleAction(action, reqId) {
    if ((action | 0) === 0) {
      clearPending();
      clearBuffer();
      log('ramble cancelled');
      return;
    }
    if ((action | 0) === 1) {
      if (!active) {
        flushUpload(reqId);
      } else {
        clearPending();
        pendingSave = {
          reqId: reqId,
          timer: setTimeout(function () {
            if (pendingSave) flushUpload(pendingSave.reqId);
          }, STOP_GRACE_MS)
        };
      }
    }
  }

  return {
    onStart: onStart,
    onData: onData,
    onStop: onStop,
    handleAction: handleAction,
    _state: function () { return { active: active, totalBytes: totalBytes, chunks: chunks.length }; }
  };
}

module.exports = {
  create: create,
  buildWav: buildWav,
  encodeBase64: encodeBase64,
  asciiWatchText: asciiWatchText
};
