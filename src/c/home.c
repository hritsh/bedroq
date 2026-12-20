// Home screen, laid out like Bobby's: the time big on top and the sprite below.
// Up shows example prompts, Select talks, Down opens Alarms and Timers.
// Dictation goes to the phone, which either hands back a timer/alarm command
// for the watch or passes the words to the chosen agent plugin.
#include "app.h"

#define MAIN_LEN 64
#define SUB_LEN 160
#define REQUEST_TIMEOUT_MS 45000
#define ANIM_MS 450
#define WAVE_MS 3000
#define QUICK_EXIT_MS 4000
#define CLEAR_MS 8000
#define COIN_TEXT_H 36
// How long to wait for the phone to turn Quiet Time on before listening anyway.
#define QUIET_WAIT_MS 1500

static Window *s_window;
static ActionBarLayer *s_action_bar;
static GBitmap *s_icon_prompts;
static GBitmap *s_icon_talk;
static GBitmap *s_icon_menu;
static TextLayer *s_time;
static BitmapLayer *s_sprite;
static Layer *s_pill;
static TextLayer *s_main;
// A coin flip shows a coin where Bucky stands, and the word big. Both go back with the text.
static GBitmap *s_coin;
static bool s_coin_shown;
static GRect s_sprite_frame;
// Bedroq: while waiting she stands still with a thought bubble whose dots light up in turn.
static BitmapLayer *s_think;
static GBitmap *s_cloud_bmp;
static int s_think_step;
static GRect s_main_frame;
static DictationSession *s_dictation;

static char s_time_text[8];
static char s_main_text[MAIN_LEN];
static char s_sub_text[SUB_LEN];
static int32_t s_request_id;
static bool s_waiting;
static bool s_start_talking;
static bool s_quick;
static AppTimer *s_anim_timer;
static AppTimer *s_timeout_timer;
static AppTimer *s_settle_timer;
static AppTimer *s_exit_timer;
static AppTimer *s_clear_timer;
static AppTimer *s_quiet_timer;
// The phone was asked to turn Quiet Time on for this dictation and hasn't been told it's over.
static bool s_quieted;
static void prv_unquiet(void);

static void prv_set_frame(SpriteFrame frame) {
  if (s_sprite && !s_coin_shown) {
    bitmap_layer_set_bitmap(s_sprite, sprite_frame(frame));
    layer_mark_dirty(bitmap_layer_get_layer(s_sprite));
  }
}

static void prv_cancel(AppTimer **timer) {
  if (*timer) {
    app_timer_cancel(*timer);
    *timer = NULL;
  }
}

// Thinking: her chin-on-fist pose, glancing one way then the other, and a pixel thought cloud
// over her shoulder whose dots fill in one, two, three, then start again.
static const uint32_t s_cloud_ids[3] = {
#if PBL_DISPLAY_WIDTH >= 200
  RESOURCE_ID_CLOUD_1_BIG, RESOURCE_ID_CLOUD_2_BIG, RESOURCE_ID_CLOUD_3_BIG,
#else
  RESOURCE_ID_CLOUD_1, RESOURCE_ID_CLOUD_2, RESOURCE_ID_CLOUD_3,
#endif
};

static void prv_think_show(bool on) {
  if (!s_think) return;
  if (s_cloud_bmp) gbitmap_destroy(s_cloud_bmp);
  s_cloud_bmp = NULL;
  if (on && !s_coin_shown) s_cloud_bmp = gbitmap_create_with_resource(s_cloud_ids[s_think_step % 3]);
  bitmap_layer_set_bitmap(s_think, s_cloud_bmp);
  layer_set_hidden(bitmap_layer_get_layer(s_think), !s_cloud_bmp);
}

static void prv_anim_tick(void *ctx) {
  s_anim_timer = NULL;
  if (!s_waiting) {
    prv_think_show(false);
    return;
  }
  s_think_step++;
  prv_set_frame((s_think_step / 6) % 2 ? SpriteThinkB : SpriteThinkA);
  prv_think_show(true);
  s_anim_timer = app_timer_register(ANIM_MS, prv_anim_tick, NULL);
}

static void prv_settle(void *ctx) {
  s_settle_timer = NULL;
  if (!s_waiting) prv_set_frame(SpriteIdle);
}

static void prv_quick_exit(void *ctx) {
  s_exit_timer = NULL;
  window_stack_pop_all(true);
}

// One short line between the time and the sprite: what the app is doing or what came of it.
// It clears itself a few seconds after a result, so the idle screen has no text.
// While waiting, sit it inside a subtle darker pill with regular white text so live tool steps
// stay crisp on the red e-paper screen without being flashy.
static void prv_pill_update(Layer *layer, GContext *ctx) {
#if defined(PBL_COLOR)
  if (!s_waiting || s_coin_shown || !s_main_text[0]) return;
  graphics_context_set_fill_color(ctx, theme_pill_bg());
  graphics_fill_rect(ctx, layer_get_bounds(layer), 6, GCornersAll);
#endif
}

static void prv_set_main_style(bool muted) {
  if (!s_main || s_coin_shown) return;
  text_layer_set_font(s_main, fonts_get_system_font(muted ? FONT_KEY_GOTHIC_14 : FONT_KEY_GOTHIC_14_BOLD));
  text_layer_set_text_color(s_main, muted ? theme_muted() : theme_text());
  GRect f = s_main_frame;
  if (muted) { f.origin.x += 6; f.origin.y += 4; f.size.w -= 12; f.size.h = 18; }
  layer_set_frame(text_layer_get_layer(s_main), f);
  if (s_pill) layer_mark_dirty(s_pill);
}

static void prv_show(const char *main, const char *sub) {
  snprintf(s_main_text, sizeof(s_main_text), "%s", main ? main : "");
  snprintf(s_sub_text, sizeof(s_sub_text), "%s", sub ? sub : "");
  if (s_main) text_layer_set_text(s_main, s_main_text);
  if (s_pill) layer_mark_dirty(s_pill);
}

static void prv_coin_off(void) {
  if (!s_coin_shown) return;
  s_coin_shown = false;
  if (s_main) {
    text_layer_set_font(s_main, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD));
    layer_set_frame(text_layer_get_layer(s_main), s_main_frame);
  }
  if (s_sprite) {
    layer_set_frame(bitmap_layer_get_layer(s_sprite), s_sprite_frame);
    bitmap_layer_set_bitmap(s_sprite, sprite_frame(SpriteIdle));
  }
  if (s_coin) {
    gbitmap_destroy(s_coin);
    s_coin = NULL;
  }
}

// side 2 is tails, anything else heads.
static void prv_coin_on(int side) {
  if (!s_window || !s_sprite || !s_main) return;
#if PBL_DISPLAY_WIDTH >= 200
  uint32_t id = side == 2 ? RESOURCE_ID_COIN_TAILS_BIG : RESOURCE_ID_COIN_HEADS_BIG;
#else
  uint32_t id = side == 2 ? RESOURCE_ID_COIN_TAILS : RESOURCE_ID_COIN_HEADS;
#endif
  GBitmap *coin = gbitmap_create_with_resource(id);
  if (!coin) return;
  if (s_coin) gbitmap_destroy(s_coin);
  s_coin = coin;
  s_coin_shown = true;
  GRect bounds = layer_get_bounds(window_get_root_layer(s_window));
  GRect text = s_main_frame;
  text.size.h = COIN_TEXT_H;
  layer_set_frame(text_layer_get_layer(s_main), text);
  text_layer_set_font(s_main, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD));
  // The coin sits in the middle of the space under the word.
  GSize size = gbitmap_get_bounds(coin).size;
  int width = bounds.size.w - ACTION_BAR_WIDTH;
  int below = text.origin.y + text.size.h;
  int space = bounds.size.h - PBL_IF_ROUND_ELSE(8, 0) - below;
  int top = below + (space > size.h ? (space - size.h) / 2 : 0);
  layer_set_frame(bitmap_layer_get_layer(s_sprite), GRect((width - size.w) / 2, top, size.w, size.h));
  bitmap_layer_set_bitmap(s_sprite, coin);
}

static void prv_clear(void *ctx) {
  s_clear_timer = NULL;
  if (!s_waiting) {
    prv_coin_off();
    prv_show("", "");
  }
}

static void prv_show_idle(void) {
  prv_coin_off();
  prv_set_main_style(false);
  prv_show("", "");
  prv_set_frame(SpriteIdle);
}

static void prv_start_waiting(void) {
  prv_coin_off();
  s_waiting = true;
  s_think_step = 0;
  prv_set_main_style(true);
  prv_cancel(&s_anim_timer);
  s_anim_timer = app_timer_register(ANIM_MS, prv_anim_tick, NULL);
}

static void prv_finish(bool ok, const char *main, const char *sub) {
  s_waiting = false;
  prv_cancel(&s_anim_timer);
  prv_think_show(false);
  prv_cancel(&s_timeout_timer);
  prv_set_main_style(false);
  prv_show(main, sub);
  prv_set_frame(ok ? SpriteWave : SpriteIdle);
  prv_cancel(&s_settle_timer);
  s_settle_timer = app_timer_register(WAVE_MS, prv_settle, NULL);
  prv_cancel(&s_clear_timer);
  s_clear_timer = app_timer_register(CLEAR_MS, prv_clear, NULL);
  if (ok) {
    vibes_short_pulse();
    if (s_quick) {
      prv_cancel(&s_exit_timer);
      s_exit_timer = app_timer_register(QUICK_EXIT_MS, prv_quick_exit, NULL);
    }
  } else {
    vibes_double_pulse();
  }
}

static void prv_timeout(void *ctx) {
  s_timeout_timer = NULL;
  if (!s_waiting) return;
  s_request_id++;  // ignore a late answer to this one
  prv_finish(false, "No answer from the phone", "Check the Pebble app is running. If it was a message, check the chat before sending again.");
}

static void prv_quote(const char *transcript, char *buf, size_t size) {
  snprintf(buf, size, "\"%s\"", transcript);
}

// Hands words to the phone, whether spoken or picked from the example prompts.
static void prv_send(const char *text) {
  char quoted[SUB_LEN];
  prv_quote(text, quoted, sizeof(quoted));
  prv_cancel(&s_clear_timer);
  s_request_id++;
  bool was_quiet = s_quieted;
  s_quieted = false;
  if (!comm_send_transcript(text, s_request_id, was_quiet)) {
    s_quieted = was_quiet;
    prv_unquiet();
    prv_finish(false, "Couldn't reach the phone", quoted);
    return;
  }
  prv_show("Working on it...", quoted);
  prv_start_waiting();
  prv_cancel(&s_timeout_timer);
  s_timeout_timer = app_timer_register(REQUEST_TIMEOUT_MS, prv_timeout, NULL);
}

// Listening is over: the phone puts Quiet Time back the way it was. The outbox may be
// busy for a moment, so this tries a few times (the phone also puts it back on its own
// after a while if the word never arrives).
static int s_unquiet_tries;

static void prv_unquiet_retry(void *ctx) {
  if (comm_listen(false) || ++s_unquiet_tries >= 5) return;
  app_timer_register(300, prv_unquiet_retry, NULL);
}

static void prv_unquiet(void) {
  if (!s_quieted) return;
  s_quieted = false;
  s_unquiet_tries = 0;
  prv_unquiet_retry(NULL);
}

// The chat screen borrows home's dictation session: two sessions in one app both got the
// words, so a follow-up also went out as a new question.
static bool s_for_chat;

bool home_dictate_for_chat(void) {
  if (!s_dictation) return false;
  s_for_chat = true;
  dictation_session_enable_confirmation(s_dictation, false);
  dictation_session_enable_error_dialogs(s_dictation, false);
  if (dictation_session_start(s_dictation) != DictationSessionStatusSuccess) {
    s_for_chat = false;
    return false;
  }
  return true;
}

static void prv_dictation_cb(DictationSession *session, DictationSessionStatus status,
                             char *transcription, void *ctx) {
  if (s_for_chat) {
    s_for_chat = false;
    chat_dictation_done(status, transcription);
    return;
  }
  // The transcript itself tells the phone listening is over; anything else says so now.
  if (status != DictationSessionStatusSuccess) prv_unquiet();
  switch (status) {
    case DictationSessionStatusSuccess:
      break;
    case DictationSessionStatusFailureTranscriptionRejected:
    case DictationSessionStatusFailureTranscriptionRejectedWithError:
      prv_show_idle();
      return;
    case DictationSessionStatusFailureNoSpeechDetected:
      prv_finish(false, "Didn't catch that", "Select to try again.");
      return;
    case DictationSessionStatusFailureConnectivityError:
    case DictationSessionStatusFailureDisabled:
      prv_finish(false, "Can't listen right now", "The phone or its dictation service isn't reachable.");
      return;
    default:
      prv_finish(false, "Dictation failed", "Select to try again.");
      return;
  }
  // "Confirm transcription": the words on the app's own screen, which can count down
  // and send by itself. The phone hears nothing until it's sent.
  if (settings_confirm()) {
    prv_show_idle();
    reply_window_push_transcript(transcription);
    return;
  }
  prv_send(transcription);
}

static void prv_listen(void *ctx) {
  s_quiet_timer = NULL;
  if (!s_dictation) return;
  dictation_session_enable_confirmation(s_dictation, false);
  dictation_session_enable_error_dialogs(s_dictation, false);
  s_for_chat = false;
  dictation_session_start(s_dictation);
}

static void prv_talk(void) {
  prv_cancel(&s_exit_timer);
  if (s_waiting) return;
  if (!s_dictation) {
    prv_finish(false, "Can't listen", "This watch has no microphone.");
    return;
  }
  // A notification popping up mid-sentence ends the dictation, so the app can have the
  // phone turn Quiet Time on first. The phone answers when it's done; if it doesn't
  // answer soon, it listens anyway.
  if (settings_quiet_listen() && !s_quiet_timer && comm_listen(true)) {
    s_quieted = true;
    s_quiet_timer = app_timer_register(QUIET_WAIT_MS, prv_listen, NULL);
    prv_show("One moment...", "Turning on Quiet Time");
    return;
  }
  if (s_quiet_timer) return;
  prv_listen(NULL);
}

void home_quiet_ready(void) {
  if (!s_quiet_timer) return;
  app_timer_cancel(s_quiet_timer);
  prv_listen(NULL);
}

static void prv_select(ClickRecognizerRef rec, void *ctx) {
  prv_talk();
}

// ------------------------------------------------------------ example prompts (Up)

static ActionMenuLevel *s_prompt_level;

static void prv_prompt_picked(ActionMenu *menu, const ActionMenuItem *item, void *ctx) {
  const char *text = (const char *)action_menu_item_get_action_data(item);
  if (!text || s_waiting) return;
  prv_send(text);
}

static void prv_prompts_closed(ActionMenu *menu, const ActionMenuItem *performed, void *ctx) {
  action_menu_hierarchy_destroy(action_menu_get_root_level(menu), NULL, NULL);
  s_prompt_level = NULL;
}

static void prv_up(ClickRecognizerRef rec, void *ctx) {
  prv_cancel(&s_exit_timer);
  if (s_waiting || s_prompt_level) return;
  int count = prompts_count();
  if (count == 0) return;
  s_prompt_level = action_menu_level_create(count);
  for (int i = 0; i < count; i++) {
    action_menu_level_add_action(s_prompt_level, prompts_get(i), prv_prompt_picked, (void *)prompts_get(i));
  }
  ActionMenuConfig config = (ActionMenuConfig){
    .root_level = s_prompt_level,
    .colors = {
      .background = PBL_IF_COLOR_ELSE(theme_bg(), GColorBlack),
      .foreground = PBL_IF_COLOR_ELSE(theme_text(), GColorWhite),
    },
    .align = ActionMenuAlignTop,
    .did_close = prv_prompts_closed,
  };
  action_menu_open(&config);
}

static void prv_down(ClickRecognizerRef rec, void *ctx) {
  prv_cancel(&s_exit_timer);
  menu_window_push();
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
  window_single_click_subscribe(BUTTON_ID_UP, prv_up);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_down);
}

// The clock ticks on an app timer, not the tick service: the ringing screen uses that,
// and there is only one subscription per app.
static AppTimer *s_tick_timer;

static void prv_tick(void *ctx) {
  s_tick_timer = NULL;
  if (!s_time) return;
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  strftime(s_time_text, sizeof(s_time_text), clock_is_24h_style() ? "%H:%M" : "%I:%M", t);
  // "09:41" reads as "9:41" on a 12-hour clock.
  text_layer_set_text(s_time, (!clock_is_24h_style() && s_time_text[0] == '0') ? s_time_text + 1 : s_time_text);
  s_tick_timer = app_timer_register((60 - t->tm_sec) * 1000 + 50, prv_tick, NULL);
}

static void prv_start_talking(void *ctx) {
  prv_talk();
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, theme_bg());

  s_icon_prompts = gbitmap_create_with_resource(RESOURCE_ID_ACTION_PROMPTS);
  s_icon_talk = gbitmap_create_with_resource(RESOURCE_ID_ACTION_TALK);
  s_icon_menu = gbitmap_create_with_resource(RESOURCE_ID_ACTION_MENU);
  s_action_bar = action_bar_layer_create();
  action_bar_layer_set_background_color(s_action_bar, GColorBlack);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_UP, s_icon_prompts);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_SELECT, s_icon_talk);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_DOWN, s_icon_menu);
  action_bar_layer_set_click_config_provider(s_action_bar, prv_click_config);

  int width = bounds.size.w - ACTION_BAR_WIDTH;
  int left = 0;
#if PBL_DISPLAY_WIDTH >= 200
  int time_h = 48;
  const char *time_font = FONT_KEY_LECO_42_NUMBERS;
#else
  int time_h = 40;
  const char *time_font = FONT_KEY_LECO_36_BOLD_NUMBERS;
#endif
  int time_top = PBL_IF_ROUND_ELSE(14, 2);
  s_time = text_layer_create(GRect(left, time_top, width, time_h));
  text_layer_set_font(s_time, fonts_get_system_font(time_font));
  text_layer_set_text_alignment(s_time, GTextAlignmentCenter);
  text_layer_set_background_color(s_time, GColorClear);
  text_layer_set_text_color(s_time, theme_clock());
  layer_add_child(root, text_layer_get_layer(s_time));

  // Two short lines for what the app is doing, under the time.
  int status_top = time_top + time_h;
  int status_h = 32;
  int status_inset = PBL_IF_ROUND_ELSE(10, 2);

  // The sprite stands on the bottom edge; on small screens its feet may go off it.
  GBitmap *idle = sprite_frame(SpriteIdle);
  GSize size = gbitmap_get_bounds(idle).size;
  int sprite_top = bounds.size.h - size.h;
  if (sprite_top < status_top + status_h - 4) sprite_top = status_top + status_h - 4;
#if defined(PBL_ROUND)
  sprite_top -= 6;
#endif
  s_sprite_frame = GRect(left + (width - size.w) / 2, sprite_top, size.w, size.h);
  s_sprite = bitmap_layer_create(s_sprite_frame);
  bitmap_layer_set_compositing_mode(s_sprite, GCompOpSet);
  bitmap_layer_set_bitmap(s_sprite, idle);
  layer_add_child(root, bitmap_layer_get_layer(s_sprite));

  // The thought cloud: its puffs end by the top-right of her head; kept clear of the action bar.
#if PBL_DISPLAY_WIDTH >= 200
  GSize cloud = GSize(60, 48);
  int px = 3;
#else
  GSize cloud = GSize(40, 32);
  int px = 2;
#endif
  int sprite_px = size.w / 22;
  int cloud_x = s_sprite_frame.origin.x + 16 * sprite_px - px;
  if (cloud_x + cloud.w > width - PBL_IF_ROUND_ELSE(12, 1)) cloud_x = width - PBL_IF_ROUND_ELSE(12, 1) - cloud.w;
  int cloud_y = sprite_top + (size.h - 27 * sprite_px) + 3 * sprite_px - cloud.h;
  s_think = bitmap_layer_create(GRect(cloud_x, cloud_y, cloud.w, cloud.h));
  bitmap_layer_set_compositing_mode(s_think, GCompOpSet);
  layer_set_hidden(bitmap_layer_get_layer(s_think), true);
  layer_add_child(root, bitmap_layer_get_layer(s_think));

  s_main_frame = GRect(left + status_inset, status_top, width - 2 * status_inset, status_h);
  s_pill = layer_create(GRect(s_main_frame.origin.x + 2, status_top + 4, s_main_frame.size.w - 4, 20));
  layer_set_update_proc(s_pill, prv_pill_update);
  layer_add_child(root, s_pill);

  s_main = text_layer_create(s_main_frame);
  text_layer_set_font(s_main, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD));
  text_layer_set_text_alignment(s_main, GTextAlignmentCenter);
  text_layer_set_background_color(s_main, GColorClear);
  text_layer_set_text_color(s_main, theme_text());
  text_layer_set_overflow_mode(s_main, GTextOverflowModeTrailingEllipsis);
  layer_add_child(root, text_layer_get_layer(s_main));

  action_bar_layer_add_to_window(s_action_bar, window);

  prv_tick(NULL);

  s_dictation = dictation_session_create(512, prv_dictation_cb, NULL);
  prv_show_idle();
  if (s_start_talking) {
    s_start_talking = false;
    app_timer_register(150, prv_start_talking, NULL);
  }
}

static void prv_appear(Window *window) {
  // Back from a list or a ringing alarm: the minute may have changed meanwhile.
  prv_cancel(&s_tick_timer);
  prv_tick(NULL);
}

static void prv_unload(Window *window) {
  prv_cancel(&s_tick_timer);
  prv_cancel(&s_anim_timer);
  prv_cancel(&s_timeout_timer);
  prv_cancel(&s_settle_timer);
  prv_cancel(&s_exit_timer);
  prv_cancel(&s_clear_timer);
  prv_cancel(&s_quiet_timer);
  prv_unquiet();
  if (s_dictation) dictation_session_destroy(s_dictation);
  s_dictation = NULL;
  if (s_coin) gbitmap_destroy(s_coin);
  s_coin = NULL;
  s_coin_shown = false;
  text_layer_destroy(s_main);
  layer_destroy(s_pill);
  s_pill = NULL;
  bitmap_layer_destroy(s_think);
  s_think = NULL;
  if (s_cloud_bmp) gbitmap_destroy(s_cloud_bmp);
  s_cloud_bmp = NULL;
  bitmap_layer_destroy(s_sprite);
  text_layer_destroy(s_time);
  action_bar_layer_destroy(s_action_bar);
  gbitmap_destroy(s_icon_prompts);
  gbitmap_destroy(s_icon_talk);
  gbitmap_destroy(s_icon_menu);
  s_main = s_time = NULL;
  s_sprite = NULL;
  s_action_bar = NULL;
  s_icon_prompts = s_icon_talk = s_icon_menu = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

void home_window_push(bool start_talking) {
  s_start_talking = start_talking;
  s_quick = start_talking;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .appear = prv_appear,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}

void home_refresh_settings(void) {
  // The colours may have changed while the home screen is up.
  if (!s_window || !s_time) return;
  window_set_background_color(s_window, theme_bg());
  text_layer_set_text_color(s_time, theme_clock());
  text_layer_set_text_color(s_main, s_waiting ? theme_muted() : theme_text());
  layer_mark_dirty(window_get_root_layer(s_window));
}

void home_handle_coin(int32_t request_id, int side, const char *text) {
  if (!s_window || request_id != s_request_id || !s_waiting) return;
  prv_finish(true, text, "");
  prv_coin_on(side);
}

void home_handle_worldtime(int32_t request_id, const char *payload) {
  if (!s_window || request_id != s_request_id || !s_waiting) return;
  s_quick = false;
  prv_finish(true, "", "");
  worldtime_window_push(payload);
}

void home_handle_result(int32_t request_id, int ok, const char *text, const char *detail,
                        const char *reply) {
  if (!s_window || request_id != s_request_id || !s_waiting) return;
  if (ok == 2) {
    prv_show(text, detail && detail[0] ? detail : s_sub_text);
    // Still working: give a slow plugin (a message, an app list) the full wait again.
    prv_cancel(&s_timeout_timer);
    s_timeout_timer = app_timer_register(REQUEST_TIMEOUT_MS, prv_timeout, NULL);
    return;
  }
  if (ok == 3) {
    // A message to check: nothing is sent until Select on the next screen.
    s_waiting = false;
    s_quick = false;
    prv_cancel(&s_anim_timer);
    prv_cancel(&s_timeout_timer);
    prv_show("", "");
    prv_set_frame(SpriteIdle);
    reply_window_push_confirm(text, reply, request_id);
    return;
  }
  if (ok == 4) {
    // "Did you mean...": the choices go on their own screen, nothing is set yet.
    s_waiting = false;
    s_quick = false;
    prv_cancel(&s_anim_timer);
    prv_cancel(&s_timeout_timer);
    prv_show("", "");
    prv_set_frame(SpriteIdle);
    suggest_window_push(text, detail, reply);
    return;
  }
  if (ok == 1 && reply && reply[0]) {
    // Something to read: stay open, and show it on the reply screen.
    s_quick = false;
    prv_finish(true, text, "");
    reply_window_push(text, reply);
    return;
  }
  if (ok == 0 && detail && detail[0]) {
    // A failure with a reason: show the reason, which the one-line status can't fit.
    prv_finish(false, text, detail);
    reply_window_push(text, detail);
    return;
  }
  prv_finish(ok == 1, text, detail && detail[0] ? detail : s_sub_text);
}

void home_handle_chat(int32_t request_id, const char *question, const char *answer) {
  if (!s_window || request_id != s_request_id || !s_waiting) return;
  s_quick = false;
  prv_finish(true, "Hermes", "");
  chat_window_open(question, answer);
}

void home_send_text(const char *text) {
  if (!s_window || s_waiting || !text || !text[0]) return;
  prv_send(text);
}

void home_transcript_dropped(void) {
  prv_unquiet();
}

void home_talk(void) {
  if (!s_window) return;
  prv_talk();
}

void home_confirm_send(int32_t request_id) {
  if (!s_window || request_id != s_request_id || s_waiting) return;
  if (!comm_confirm_send(request_id)) {
    prv_finish(false, "Couldn't reach the phone", "Nothing was sent.");
    return;
  }
  prv_show("Sending...", "");
  prv_start_waiting();
  prv_cancel(&s_timeout_timer);
  s_timeout_timer = app_timer_register(REQUEST_TIMEOUT_MS, prv_timeout, NULL);
}

void home_handle_clock(int32_t request_id, int kind, int32_t value, const char *label) {
  if (!s_window || request_id != s_request_id || !s_waiting) return;
  char main[MAIN_LEN];
  char sub[SUB_LEN];
  snprintf(sub, sizeof(sub), "%s", label && label[0] ? label : "");
  switch (kind) {
    case 1:
    case 2: {
      ClockKind clock_kind = kind == 1 ? ClockKindTimer : ClockKindAlarm;
      time_t when = kind == 1 ? time(NULL) + value : (time_t)value;
      StatusCode result = clock_add(when, clock_kind, label, kind == 1 ? value : 0);
      clock_describe_result(result, clock_kind, when, main, sizeof(main));
      prv_finish(result == S_SUCCESS, main, sub);
      return;
    }
    case 3:
    case 4: {
      ClockKind clock_kind = kind == 3 ? ClockKindTimer : ClockKindAlarm;
      int removed = clock_remove_labelled(clock_kind, label);
      const char *noun = clock_kind == ClockKindTimer ? "timer" : "alarm";
      if (removed == 0) snprintf(main, sizeof(main), "No %s to cancel", noun);
      else snprintf(main, sizeof(main), "Cancelled %d %s%s", removed, noun, removed == 1 ? "" : "s");
      prv_finish(removed > 0, main, sub);
      return;
    }
    case 6: {
      // A reminder: value is when, label its words.
      time_t when = (time_t)value;
      StatusCode result = clock_add(when, ClockKindReminder, label, 0);
      clock_describe_result(result, ClockKindReminder, when, main, sizeof(main));
      prv_finish(result == S_SUCCESS, main, sub);
      return;
    }
    case 7: {
      int removed = clock_remove_labelled(ClockKindReminder, label);
      if (removed == 0) snprintf(main, sizeof(main), "No reminder to cancel");
      else snprintf(main, sizeof(main), "Cancelled %d reminder%s", removed, removed == 1 ? "" : "s");
      prv_finish(removed > 0, main, sub);
      return;
    }
    case 5:
    default:
      // value says which list: 1 timers, 2 alarms, 3 reminders, 0 the menu with all three.
      s_quick = false;
      prv_finish(true, value == 1 ? "Timers" : value == 2 ? "Alarms" : value == 3 ? "Reminders" : "Alarms and timers", "");
      if (value == 1) clock_list_push(ClockKindTimer);
      else if (value == 2) clock_list_push(ClockKindAlarm);
      else if (value == 3) clock_list_push(ClockKindReminder);
      else menu_window_push();
      return;
  }
}
