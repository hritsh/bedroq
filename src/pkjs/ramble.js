// Bedroq: Ramble & Voice Notes long-form audio capture.
// Buffers raw 16 kHz 16-bit mono PCM chunks streamed from the watch via SDK 4.44's
// mic_stream_to_phone_start() (audiostreamstart / audiostream / audiostreamstop):
//   - action 1 (Ramble): wraps as lossless 16 kHz PCM WAV and POSTs to watch.hritish.com/ramble (Parakeet -> Obsidian).
//   - action 2 (Voice note): wraps as lossless 16 kHz PCM WAV and POSTs to
//     watch.hritish.com/voice-note (Air normalizes linearly + lossless FLAC -> Discord #voice-notes).

var secrets = {};
try { secrets = require('./secrets'); } catch (e) {}

var MAX_PCM_BYTES = 12 * 1024 * 1024; // ~6.25 min of 16 kHz 16-bit mono PCM
var MIN_PCM_BYTES = 3200;             // 0.1s minimum
var STOP_GRACE_MS = 1500;
var UPLOAD_TIMEOUT_MS = 90000;

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

var IMA_INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
var IMA_STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
  50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
  253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
  3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767
];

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

// Standard Microsoft IMA-ADPCM WAV (format tag 0x0011, 4-bit mono, 256-byte blocks = 505 samples).
// Cuts 16-bit PCM upload size by ~4x (~8 KB/s vs 32 KB/s) with clean wideband voice quality.
function buildImaAdpcmWav(chunks, totalBytes, sampleRate) {
  var sr = sampleRate || 16000;
  var pcm = new Uint8Array(totalBytes);
  var pOff = 0;
  for (var c = 0; c < chunks.length; c++) {
    pcm.set(chunks[c], pOff);
    pOff += chunks[c].byteLength;
  }
  var totalSamples = totalBytes >> 1;
  var blockAlign = 256;
  var samplesPerBlock = (blockAlign - 4) * 2 + 1; // 505
  var numBlocks = Math.max(1, Math.ceil(totalSamples / samplesPerBlock));
  var dataBytes = numBlocks * blockAlign;
  var out = new Uint8Array(60 + dataBytes);
  var dv = new DataView(out.buffer);
  var pcmDv = new DataView(pcm.buffer);

  // "RIFF" + size + "WAVE"
  out[0] = 82; out[1] = 73; out[2] = 70; out[3] = 70;
  dv.setUint32(4, 52 + dataBytes, true);
  out[8] = 87; out[9] = 65; out[10] = 86; out[11] = 69;
  // "fmt " (20 bytes payload: IMA-ADPCM)
  out[12] = 102; out[13] = 109; out[14] = 116; out[15] = 32;
  dv.setUint32(16, 20, true);
  dv.setUint16(20, 0x0011, true);   // WAVE_FORMAT_IMA_ADPCM
  dv.setUint16(22, 1, true);        // mono
  dv.setUint32(24, sr, true);       // sample rate
  dv.setUint32(28, Math.floor(sr * blockAlign / samplesPerBlock), true); // avg bytes/sec
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 4, true);        // bits per sample
  dv.setUint16(36, 2, true);        // cbSize
  dv.setUint16(38, samplesPerBlock, true);
  // "fact" chunk
  out[40] = 102; out[41] = 97; out[42] = 99; out[43] = 116;
  dv.setUint32(44, 4, true);
  dv.setUint32(48, totalSamples, true);
  // "data" chunk
  out[52] = 100; out[53] = 97; out[54] = 116; out[55] = 97;
  dv.setUint32(56, dataBytes, true);

  var stepIndex = 0;
  var sIdx = 0;
  var outOff = 60;

  for (var b = 0; b < numBlocks; b++) {
    var predictor = sIdx < totalSamples ? pcmDv.getInt16(sIdx * 2, true) : 0;
    sIdx++;
    dv.setInt16(outOff, predictor, true);
    out[outOff + 2] = stepIndex;
    out[outOff + 3] = 0;
    outOff += 4;

    for (var i = 0; i < 252; i++) {
      var low = 0;
      var high = 0;
      for (var half = 0; half < 2; half++) {
        var sample = sIdx < totalSamples ? pcmDv.getInt16(sIdx * 2, true) : 0;
        sIdx++;
        var step = IMA_STEP_TABLE[stepIndex];
        var diff = sample - predictor;
        var code = 0;
        if (diff < 0) {
          code = 8;
          diff = -diff;
        }
        var vpdiff = step >> 3;
        if (diff >= step) { code |= 4; diff -= step; vpdiff += step; }
        step >>= 1;
        if (diff >= step) { code |= 2; diff -= step; vpdiff += step; }
        step >>= 1;
        if (diff >= step) { code |= 1; vpdiff += step; }
        if (code & 8) predictor -= vpdiff;
        else predictor += vpdiff;
        if (predictor > 32767) predictor = 32767;
        else if (predictor < -32768) predictor = -32768;
        stepIndex += IMA_INDEX_TABLE[code];
        if (stepIndex < 0) stepIndex = 0;
        else if (stepIndex > 88) stepIndex = 88;
        if (half === 0) low = code;
        else high = code;
      }
      out[outOff++] = (low & 0x0f) | ((high & 0x0f) << 4);
    }
  }
  return out;
}

function formatDuration(secs) {
  var s = Math.max(0, Math.round(secs || 0));
  var m = Math.floor(s / 60);
  var r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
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

  function flushUpload(reqId, mode) {
    clearPending();
    var isVoice = mode === 'voice';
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

    var secsNum = bytes / (sr * 2);
    var secs = secsNum.toFixed(1);
    var endpoint = isVoice ? '/voice-note' : '/ramble';
    var wav = buildWav(captured, bytes, sr);
    log((isVoice ? 'voice-note' : 'ramble') + ' uploading ' + secs + 's (' + wav.length + ' bytes PCM) to ' +
      bridge.url + endpoint);
    var payload = JSON.stringify(isVoice
      ? { audio_b64: encodeBase64(wav), duration: Math.round(secsNum * 10) / 10 }
      : { audio_b64: encodeBase64(wav) });

    var xhr = makeXhr();
    xhr.open('POST', bridge.url + endpoint);
    xhr.setRequestHeader('Authorization', 'Bearer ' + bridge.token);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.onload = function () {
      var parsed = null;
      try { parsed = JSON.parse(xhr.responseText); } catch (err) {}
      if (xhr.status === 200 && parsed && parsed.ok) {
        if (isVoice) {
          var kb = parsed.bytes ? Math.max(1, Math.round(parsed.bytes / 1024)) : 0;
          var extMatch = String(parsed.file || '').match(/(\.[a-z0-9]+)$/i);
          var ext = extMatch ? extMatch[1] : '.flac';
          var info = formatDuration(secsNum) + (kb ? ' (' + kb + ' KB ' + ext + ')' : '') + '\nSent to #voice-notes.';
          log('voice-note sent: ' + (parsed.file || ('audio' + ext)) + ' (' + (parsed.bytes || 0) + ' B)');
          sendResult(reqId, 1, 'Voice note sent', info);
          return;
        }
        var clean = asciiWatchText(parsed.text || '');
        log('ramble saved: ' + (parsed.file || 'note'));
        if (clean) onNoteSaved(clean);
        sendResult(reqId, 1, 'Saved to Obsidian', clean || 'Saved.');
        return;
      }
      var errMsg = (parsed && parsed.error) || ('HTTP ' + xhr.status);
      log((isVoice ? 'voice-note' : 'ramble') + ' failed: ' + errMsg);
      sendResult(reqId, 0, isVoice ? 'Voice note failed' : 'Ramble failed', asciiWatchText(errMsg));
    };
    xhr.onerror = function () {
      log((isVoice ? 'voice-note' : 'ramble') + ' network error');
      sendResult(reqId, 0, 'Air unreachable', 'Couldn\'t reach watch.hritish.com. Check phone internet.');
    };
    xhr.ontimeout = function () {
      log((isVoice ? 'voice-note' : 'ramble') + ' upload timeout');
      sendResult(reqId, 0, 'Timed out', isVoice
        ? 'Air took too long to upload. Check #voice-notes.'
        : 'Air took too long to transcribe. Check Obsidian.');
    };
    xhr.send(payload);
  }

  function onStop() {
    active = false;
    log('ramble stream stopped (' + totalBytes + ' bytes)');
    if (pendingSave) {
      var reqId = pendingSave.reqId;
      var mode = pendingSave.mode;
      flushUpload(reqId, mode);
    }
  }

  function handleAction(action, reqId) {
    var act = action | 0;
    if (act === 0) {
      clearPending();
      clearBuffer();
      log('ramble cancelled');
      return;
    }
    if (act === 1 || act === 2) {
      var mode = act === 2 ? 'voice' : 'ramble';
      if (!active) {
        flushUpload(reqId, mode);
      } else {
        clearPending();
        pendingSave = {
          reqId: reqId,
          mode: mode,
          timer: setTimeout(function () {
            if (pendingSave) flushUpload(pendingSave.reqId, pendingSave.mode);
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
  buildImaAdpcmWav: buildImaAdpcmWav,
  encodeBase64: encodeBase64,
  asciiWatchText: asciiWatchText
};
