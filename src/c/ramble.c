// Bedroq: Ramble & Voice Notes screen. Streams raw 16 kHz PCM audio from the watch mic directly
// to PebbleKit JS via SDK 4.44's mic_stream_to_phone_start() with no short dictation cutoff:
//   - Ramble mode: uploads to watch.hritish.com/ramble (Parakeet 0.6B on the Air -> Obsidian Inbox).
//   - Voice note mode: compresses to IMA-ADPCM and uploads to watch.hritish.com/voice-note
//     (Air transcodes to 24 kbps Ogg Opus -> Discord #voice-notes).
#include "app.h"

#define RAMBLE_MAX_SECS 300
#define RAMBLE_SAVE_TIMEOUT_MS 95000
#define RAMBLE_RETRY_MS 450
#define RAMBLE_MAX_RETRIES 10
#define RAMBLE_TICK_MS 500
#define RAMBLE_HEAD_LEN 48
#define RAMBLE_BODY_LEN 140

typedef enum {
  RambleConnecting = 0,
  RambleRecording,
  RambleInterrupted,
  RambleSaving,
  RambleError,
} RambleState;

static Window *s_window;
static Layer *s_canvas;
static RambleState s_state;
static bool s_voice_mode;  // false = Ramble (Obsidian), true = Voice note (Discord #voice-notes)
static int32_t s_req_id;
static int s_ticks;       // 500ms ticks while recording
static int s_elapsed;     // whole seconds recorded
static int s_save_step;
static int s_send_tries;
static bool s_pending_save;
static bool s_quieted;
static AppTimer *s_tick_timer;
static AppTimer *s_retry_timer;
static AppTimer *s_timeout_timer;
static char s_err_head[RAMBLE_HEAD_LEN];
static char s_err_body[RAMBLE_BODY_LEN];

static void prv_cancel_timer(AppTimer **t) {
  if (*t) {
    app_timer_cancel(*t);
    *t = NULL;
  }
}

static void prv_unquiet(void) {
  if (!s_quieted) return;
  s_quieted = false;
  comm_listen(false);
}

static void prv_mark_dirty(void) {
  if (s_canvas) layer_mark_dirty(s_canvas);
}

static void prv_set_error(const char *head, const char *body) {
  prv_cancel_timer(&s_tick_timer);
  prv_cancel_timer(&s_retry_timer);
  prv_cancel_timer(&s_timeout_timer);
  s_pending_save = false;
  prv_unquiet();
  s_state = RambleError;
  snprintf(s_err_head, sizeof(s_err_head), "%s", head ? head : (s_voice_mode ? "Voice note failed" : "Ramble failed"));
  snprintf(s_err_body, sizeof(s_err_body), "%s", body ? body : "");
  prv_mark_dirty();
}

static void prv_save_timeout(void *ctx) {
  s_timeout_timer = NULL;
  if (s_state != RambleSaving) return;
  vibes_short_pulse();
  prv_set_error("Timed out", s_voice_mode
    ? "Air took too long to upload. Check #voice-notes or try again."
    : "Air took too long to transcribe. Check Obsidian or try again.");
}

static void prv_try_send_save(void *ctx) {
  s_retry_timer = NULL;
  if (!s_pending_save || s_state != RambleSaving) return;
  if (comm_ramble_action(s_voice_mode ? 2 : 1, s_req_id)) {
    s_pending_save = false;
    return;
  }
  if (++s_send_tries < RAMBLE_MAX_RETRIES) {
    s_retry_timer = app_timer_register(RAMBLE_RETRY_MS, prv_try_send_save, NULL);
  } else {
    s_pending_save = false;
    vibes_short_pulse();
    prv_set_error("Phone busy", "Couldn't reach the phone to save the recording.");
  }
}

static void prv_tick(void *ctx);

static void prv_begin_save(void) {
#ifdef _PBL_API_EXISTS_mic_stream_to_phone_start
  if (mic_stream_to_phone_is_active()) mic_stream_to_phone_stop();
#endif
  prv_cancel_timer(&s_tick_timer);
  prv_unquiet();
  s_state = RambleSaving;
  s_save_step = 0;
  s_req_id = (int32_t)(time(NULL) & 0x7fffffff);
  if (s_req_id <= 0) s_req_id = 1;
  s_pending_save = true;
  s_send_tries = 0;
  vibes_short_pulse();
  prv_mark_dirty();

  prv_cancel_timer(&s_timeout_timer);
  s_timeout_timer = app_timer_register(RAMBLE_SAVE_TIMEOUT_MS, prv_save_timeout, NULL);
  s_tick_timer = app_timer_register(RAMBLE_TICK_MS, prv_tick, NULL);
  prv_try_send_save(NULL);
}

static void prv_tick(void *ctx) {
  s_tick_timer = NULL;
  if (!s_window) return;
  if (s_state == RambleRecording) {
    s_ticks++;
    s_elapsed = s_ticks / 2;
    if (s_elapsed >= RAMBLE_MAX_SECS) {
      prv_begin_save();
      return;
    }
    prv_mark_dirty();
    s_tick_timer = app_timer_register(RAMBLE_TICK_MS, prv_tick, NULL);
  } else if (s_state == RambleSaving || s_state == RambleConnecting) {
    s_save_step++;
    prv_mark_dirty();
    s_tick_timer = app_timer_register(RAMBLE_TICK_MS, prv_tick, NULL);
  }
}

#ifdef _PBL_API_EXISTS_mic_stream_to_phone_start
static void prv_mic_started(void *ctx) {
  if (!s_window) return;
  s_state = RambleRecording;
  s_ticks = 0;
  s_elapsed = 0;
  vibes_short_pulse();
  prv_cancel_timer(&s_tick_timer);
  s_tick_timer = app_timer_register(RAMBLE_TICK_MS, prv_tick, NULL);
  prv_mark_dirty();
}

static void prv_mic_stopped(MicStreamStopReason reason, void *ctx) {
  if (!s_window || s_state == RambleSaving) return;
  prv_cancel_timer(&s_tick_timer);
  prv_unquiet();
  if (s_elapsed >= 2 && (reason == MicStreamStopReasonFocusLost || reason == MicStreamStopReasonInterrupted)) {
    s_state = RambleInterrupted;
    vibes_short_pulse();
    prv_mark_dirty();
    return;
  }
  switch (reason) {
    case MicStreamStopReasonPhone:
      prv_set_error("Mic refused", "Approve WatchMicrophone for Bedroq in the Pebble app.");
      break;
    case MicStreamStopReasonFocusLost:
      prv_set_error("Interrupted", "A notification took focus. Press Select to try again.");
      break;
    case MicStreamStopReasonInterrupted:
      prv_set_error("Mic interrupted", "System took the mic. Press Select to try again.");
      break;
    default:
      prv_set_error("Mic stopped", "Connection dropped. Press Select to try again.");
      break;
  }
}

static void prv_start_stream(void) {
  prv_cancel_timer(&s_tick_timer);
  prv_cancel_timer(&s_retry_timer);
  prv_cancel_timer(&s_timeout_timer);
  s_pending_save = false;
  s_ticks = 0;
  s_elapsed = 0;
  s_save_step = 0;
  s_state = RambleConnecting;

  if (settings_quiet_listen()) {
    s_quieted = true;
    comm_listen(true);
  }

  MicStreamHandlers h = {
    .started = prv_mic_started,
    .stopped = prv_mic_stopped,
  };
  MicStreamStartResult r = mic_stream_to_phone_start(h, NULL);
  if (r != MicStreamStartOk) {
    if (r == MicStreamStartErrBusy) {
      prv_set_error("Mic busy", "Another app or dictation is using the microphone.");
    } else if (r == MicStreamStartErrUnavailable) {
      prv_set_error("No watch mic", "This watch doesn't support raw mic streaming.");
    } else {
      prv_set_error("Can't start mic", "Check phone connection and WatchMicrophone permission.");
    }
    return;
  }
  s_tick_timer = app_timer_register(RAMBLE_TICK_MS, prv_tick, NULL);
  prv_mark_dirty();
}
#else
static void prv_start_stream(void) {
  prv_set_error("Not supported", "Ramble mic streaming needs PebbleOS 4.44+ (Time 2 / 2 Duo).");
}
#endif

// ------------------------------------------------------------ drawing

static void prv_format_timer(int secs, char *buf, size_t len) {
  if (secs < 0) secs = 0;
  if (secs > 3599) secs = 3599;
  snprintf(buf, len, "%d:%02d", secs / 60, secs % 60);
}

static void prv_canvas_update(Layer *layer, GContext *ctx) {
  GRect full = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, full, 0, GCornerNone);

  // Stay inside the unobstructed area so the system Listening banner never overlaps our UI.
  GRect b = layer_get_unobstructed_bounds(layer);
  bool wide = b.size.w >= 200;
  int pad = PBL_IF_ROUND_ELSE(20, wide ? 12 : 8);
  int w = b.size.w - 2 * pad;
  int cy = b.origin.y + b.size.h / 2;

  GFont title_font = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont sub_font = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  GFont hint_font = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GFont num_font = fonts_get_system_font(wide ? FONT_KEY_LECO_38_BOLD_NUMBERS : FONT_KEY_LECO_32_BOLD_NUMBERS);

  if (s_state == RambleError) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorSunsetOrange, GColorWhite));
    graphics_draw_text(ctx, s_err_head, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
                       GRect(pad, b.origin.y + 18, w, 30),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, s_err_body, sub_font,
                       GRect(pad, b.origin.y + 54, w, b.size.h - 84),
                       GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    graphics_draw_text(ctx, "Select retries  |  Back exits", hint_font,
                       GRect(pad, b.origin.y + b.size.h - 24, w, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    return;
  }

  // Header badge with pulsing dot
  int hdr_y = b.origin.y + (wide ? 16 : 10);
  const char *mode_label = s_voice_mode ? "VOICE NOTE" : "RAMBLE";
  if (s_state == RambleRecording) {
    bool pulse = (s_ticks % 2) == 0;
    int dot_r = wide ? 5 : 4;
    int dot_x = b.size.w / 2 - (s_voice_mode ? 60 : 44);
    int dot_y = hdr_y + 11;
    graphics_context_set_fill_color(ctx, pulse ? PBL_IF_COLOR_ELSE(GColorRed, GColorWhite)
                                               : PBL_IF_COLOR_ELSE(GColorDarkCandyAppleRed, GColorDarkGray));
    graphics_fill_circle(ctx, GPoint(dot_x, dot_y), dot_r);
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorRed, GColorWhite));
    graphics_draw_text(ctx, mode_label, title_font, GRect(pad + 12, hdr_y, w - 12, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else if (s_state == RambleInterrupted) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorChromeYellow, GColorWhite));
    graphics_draw_text(ctx, "MIC STOPPED", title_font, GRect(pad, hdr_y, w, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else if (s_state == RambleSaving) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorCyan, GColorWhite));
    graphics_draw_text(ctx, s_voice_mode ? "SENDING AUDIO" : "SAVING NOTE", title_font, GRect(pad, hdr_y, w, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    graphics_draw_text(ctx, mode_label, title_font, GRect(pad, hdr_y, w, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  }

  // Center display: live timer or connecting/saving status
  if (s_state == RambleConnecting) {
    static const char *const DOTS[4] = { "Starting mic", "Starting mic.", "Starting mic..", "Starting mic..." };
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, DOTS[s_save_step % 4], sub_font,
                       GRect(pad, cy - 14, w, 28),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else if (s_state == RambleSaving) {
    static const char *const R_DOTS[4] = { "Parakeet", "Parakeet.", "Parakeet..", "Parakeet..." };
    static const char *const V_DOTS[4] = { "Uploading", "Uploading.", "Uploading..", "Uploading..." };
    char dur[36];
    char tbuf[16];
    prv_format_timer(s_elapsed, tbuf, sizeof(tbuf));
    snprintf(dur, sizeof(dur), "%s -> %s", tbuf, s_voice_mode ? "#voice-notes" : "Obsidian");
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, (s_voice_mode ? V_DOTS : R_DOTS)[s_save_step % 4],
                       fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
                       GRect(pad, cy - 22, w, 30),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    graphics_draw_text(ctx, dur, sub_font,
                       GRect(pad, cy + 12, w, 24),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else {
    char tbuf[16];
    prv_format_timer(s_elapsed, tbuf, sizeof(tbuf));
    int num_h = wide ? 44 : 38;
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, tbuf, num_font,
                       GRect(pad, cy - num_h / 2 - 8, w, num_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

    // Subtle animated equalizer bars while actively recording
    if (s_state == RambleRecording) {
      int bars = 7;
      int bw = 4, gap = 5;
      int total_w = bars * bw + (bars - 1) * gap;
      int bx = b.size.w / 2 - total_w / 2;
      int by = cy + num_h / 2 + 4;
      static const int H_PATTERN[7] = { 6, 12, 16, 10, 15, 11, 7 };
      graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(GColorRed, GColorWhite));
      for (int i = 0; i < bars; i++) {
        int h = H_PATTERN[(i + s_ticks) % 7];
        graphics_fill_rect(ctx, GRect(bx + i * (bw + gap), by + (16 - h) / 2, bw, h), 1, GCornersAll);
      }
    }
  }

  // Bottom hint inside unobstructed bounds
  int hint_y = b.origin.y + b.size.h - (wide ? 26 : 22);
  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  if (s_state == RambleRecording || s_state == RambleInterrupted) {
    graphics_draw_text(ctx, s_voice_mode ? "Select sends  |  Back cancels" : "Select saves  |  Back cancels",
                       hint_font,
                       GRect(pad, hint_y, w, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else if (s_state == RambleSaving) {
    graphics_draw_text(ctx, s_voice_mode ? "Compressing & sending..." : "Transcribing on Air...",
                       hint_font,
                       GRect(pad, hint_y, w, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  }
}

// ------------------------------------------------------------ clicks & lifecycle

static void prv_select_click(ClickRecognizerRef rec, void *ctx) {
  if (s_state == RambleRecording || s_state == RambleInterrupted) {
    prv_begin_save();
  } else if (s_state == RambleError) {
    prv_start_stream();
  }
}

static void prv_back_click(ClickRecognizerRef rec, void *ctx) {
#ifdef _PBL_API_EXISTS_mic_stream_to_phone_start
  if (mic_stream_to_phone_is_active()) mic_stream_to_phone_stop();
#endif
  if (s_state == RambleRecording || s_state == RambleConnecting || s_state == RambleInterrupted) {
    comm_ramble_action(0, 0);  // tell phone to drop buffered audio
  }
  prv_unquiet();
  window_stack_pop(true);
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select_click);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_back_click);
}

static void prv_unobstructed_change(AnimationProgress progress, void *ctx) {
  prv_mark_dirty();
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  window_set_background_color(window, GColorBlack);
  s_canvas = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_canvas, prv_canvas_update);
  layer_add_child(root, s_canvas);
  window_set_click_config_provider(window, prv_click_config);

  UnobstructedAreaHandlers uh = { .change = prv_unobstructed_change };
  unobstructed_area_service_subscribe(uh, NULL);

  prv_start_stream();
}

static void prv_unload(Window *window) {
#ifdef _PBL_API_EXISTS_mic_stream_to_phone_start
  if (mic_stream_to_phone_is_active()) mic_stream_to_phone_stop();
#endif
  unobstructed_area_service_unsubscribe();
  prv_cancel_timer(&s_tick_timer);
  prv_cancel_timer(&s_retry_timer);
  prv_cancel_timer(&s_timeout_timer);
  s_pending_save = false;
  prv_unquiet();
  layer_destroy(s_canvas);
  s_canvas = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

static void prv_push_mode(bool voice_mode) {
  if (s_window) return;
  s_voice_mode = voice_mode;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}

void ramble_window_push(void) {
  prv_push_mode(false);
}

void voice_note_window_push(void) {
  prv_push_mode(true);
}

void ramble_handle_result(int32_t request_id, int ok, const char *headline, const char *body) {
  if (!s_window || s_state != RambleSaving) return;
  if (request_id > 0 && s_req_id > 0 && request_id != s_req_id) return;
  prv_cancel_timer(&s_tick_timer);
  prv_cancel_timer(&s_retry_timer);
  prv_cancel_timer(&s_timeout_timer);
  s_pending_save = false;
  if (ok) {
    vibes_double_pulse();
    window_stack_pop(false);
    reply_window_push(headline && headline[0] ? headline : (s_voice_mode ? "Voice note sent" : "Saved to Obsidian"),
                      body ? body : "");
  } else {
    vibes_short_pulse();
    prv_set_error(headline && headline[0] ? headline : (s_voice_mode ? "Voice note failed" : "Ramble failed"), body);
  }
}
