// Home screen: the time big on top, what's ahead under it, and Bedroq below, blinking now and then.
// While she works on something the clock makes way for the words she heard, and what she is doing
// runs along the bottom. What came of it goes on a card of its own (card.c).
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
#define BLINK_MS 140
#define BIG (PBL_DISPLAY_WIDTH >= 200)
#define PERSIST_KEY_STATS 11
#define COIN_TEXT_H 36
// How long to wait for the phone to turn Quiet Time on before listening anyway.
#define QUIET_WAIT_MS 1500

static Window *s_window;
static ActionBarLayer *s_action_bar;
static GBitmap *s_icon_prompts;
static GBitmap *s_icon_talk;
static GBitmap *s_icon_menu;
static TextLayer *s_time;
static Layer *s_sprite;
static Layer *s_heard;   // the words she heard, over her head while she works
static Layer *s_strip;   // what she is doing, along the bottom
static TextLayer *s_main;
// A coin flip shows a coin where she stands, and the word big. Both go back with the text.
static GBitmap *s_coin;
static BitmapLayer *s_coin_layer;
static int s_coin_side;
static GRect s_coin_rest;
static bool s_coin_shown;
static GPoint s_sprite_at;
// Bedroq: while waiting she stands still with a thought bubble whose dots light up in turn.
static BitmapLayer *s_think;
static GBitmap *s_cloud_bmp;
static int s_think_step;
static GRect s_main_frame;
static DictationSession *s_dictation;

static char s_time_text[8];
static char s_main_text[MAIN_LEN + 32];
static char s_heard_text[SUB_LEN];
static char s_step_text[MAIN_LEN];
static char s_idle_text[72];
static int s_heard_in;   // the words popping in, 0 to 1000
static int32_t s_request_id;
static bool s_waiting;
static bool s_start_talking;
static bool s_quick;
static AppTimer *s_anim_timer;
static AppTimer *s_timeout_timer;
static AppTimer *s_settle_timer;
static AppTimer *s_exit_timer;
static AppTimer *s_clear_timer;
static AppTimer *s_blink_timer;
static AppTimer *s_quiet_timer;
// The phone was asked to turn Quiet Time on for this dictation and hasn't been told it's over.
static bool s_quieted;
static void prv_unquiet(void);
static void prv_line(void);
#define LINE_FONT (BIG ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_14_BOLD)

static void prv_set_frame(SpriteFrame frame) {
  sprite_layer_set(s_sprite, frame);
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

// What's ahead, for the line under the time: the day's tasks, and the next thing to ring.
typedef struct { int16_t day, today, late, inbox; } Stats;
static Stats s_stats = { .day = -1 };

static int prv_day(void) {
  time_t now = time(NULL);
  return localtime(&now)->tm_yday;
}

void home_set_stats(const char *text) {
  Stats next = { .day = prv_day(), .today = atoi(text) };
  const char *p = strchr(text, '\t');
  if (p) {
    next.late = atoi(p + 1);
    p = strchr(p + 1, '\t');
    if (p) next.inbox = atoi(p + 1);
  }
  if (memcmp(&next, &s_stats, sizeof(next)) == 0) return;
  s_stats = next;
  persist_write_data(PERSIST_KEY_STATS, &s_stats, sizeof(s_stats));
  if (s_main && !s_main_text[0]) prv_line();
}

// Fills s_idle_text; true when a timer in it is counting down.
static bool prv_idle_text(void) {
  size_t used = 0;
  s_idle_text[0] = '\0';
  if (s_stats.day == prv_day()) {
    if (s_stats.late > 0 && s_stats.today > s_stats.late) used = snprintf(s_idle_text, sizeof(s_idle_text), "%d today, %d late", s_stats.today - s_stats.late, s_stats.late);
    else if (s_stats.late > 0) used = snprintf(s_idle_text, sizeof(s_idle_text), "%d late", s_stats.late);
    else if (s_stats.today > 0) used = snprintf(s_idle_text, sizeof(s_idle_text), "%d to do today", s_stats.today);
    else if (s_stats.inbox > 0) used = snprintf(s_idle_text, sizeof(s_idle_text), "%d in the inbox", s_stats.inbox);
  }
  time_t now = time(NULL);
  for (int i = 0; i < clock_count(); i++) {
    const ClockItem *item = clock_get(i);
    int left = item->when - now;
    if (left <= 0) continue;
    if (left > 12 * 3600) break;
    const char *gap = used ? "\n" : "";
    bool timer = item->kind == ClockKindTimer;
    char at[16];
    if (timer && left >= 3600) snprintf(at, sizeof(at), "%d:%02d:%02d", left / 3600, left / 60 % 60, left % 60);
    else if (timer) snprintf(at, sizeof(at), "%d:%02d", left / 60, left % 60);
    else clock_format_time(item->when, false, at, sizeof(at));
    snprintf(s_idle_text + used, sizeof(s_idle_text) - used, "%s%s %s", gap, at,
             item->label[0] ? item->label : timer ? "timer" : item->kind == ClockKindAlarm ? "alarm" : "reminder");
    return timer;
  }
  return false;
}

// The line under the time: something that just happened, or else what's ahead.
static void prv_line(void) {
  if (!s_main) return;
  if (!s_main_text[0]) prv_idle_text();
  text_layer_set_text(s_main, s_main_text[0] ? s_main_text : s_idle_text);
}

static void prv_show(const char *main, const char *sub) {
  if (main && main[0] && sub && sub[0]) snprintf(s_main_text, sizeof(s_main_text), "%s\n%s", main, sub);
  else snprintf(s_main_text, sizeof(s_main_text), "%s", main ? main : "");
  prv_line();
}

static void prv_step(const char *text) {
  snprintf(s_step_text, sizeof(s_step_text), "%s", text);
  if (s_strip) layer_mark_dirty(s_strip);
}

// The words she heard, in a bubble that pops open where the clock was.
static void prv_heard_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  int grow = ease_back(s_heard_in);
  int w = b.size.w * grow / 1000, h = b.size.h * grow / 1000;
  if (w > b.size.w) w = b.size.w;
  if (h > b.size.h) h = b.size.h;
  GRect box = GRect((b.size.w - w) / 2, (b.size.h - h) / 2, w, h);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, box, 8, GCornersAll);
#if !defined(PBL_COLOR)
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_draw_round_rect(ctx, box, 8);
#endif
  if (s_heard_in < 600) return;
  graphics_context_set_text_color(ctx, GColorBlack);
  // As big as fits.
  GRect text = GRect(6, 0, b.size.w - 12, b.size.h - 6);
  GFont font = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  GSize size = graphics_text_layout_get_content_size(s_heard_text, font, GRect(0, 0, text.size.w, 300), GTextOverflowModeWordWrap, GTextAlignmentCenter);
  if (size.h > text.size.h) {
    font = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
    size = graphics_text_layout_get_content_size(s_heard_text, font, GRect(0, 0, text.size.w, 300), GTextOverflowModeWordWrap, GTextAlignmentCenter);
  }
  if (size.h < text.size.h) {
    text.origin.y += (b.size.h - size.h) / 2 - 4;
    text.size.h = size.h + 6;
  }
  graphics_draw_text(ctx, s_heard_text, font, text, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void prv_strip_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, b, PBL_IF_ROUND_ELSE(6, 0), GCornersAll);
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, s_step_text, fonts_get_system_font(BIG ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_14_BOLD),
                     GRect(4, BIG ? -1 : 1, b.size.w - 8, b.size.h), GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void prv_heard_step(int t) {
  if (!s_heard) return;
  s_heard_in = t;
  layer_mark_dirty(s_heard);
}

// Working: the clock and its line make way for the words and the step.
static void prv_working(bool on) {
  if (!s_heard) return;
  layer_set_hidden(s_heard, !on || !s_heard_text[0]);
  layer_set_hidden(s_strip, !on);
  layer_set_hidden(text_layer_get_layer(s_time), on && s_heard_text[0]);
  layer_set_hidden(text_layer_get_layer(s_main), on);
}

static void prv_coin_off(void) {
  if (!s_coin_shown) return;
  s_coin_shown = false;
  if (s_main) {
    text_layer_set_font(s_main, fonts_get_system_font(LINE_FONT));
    layer_set_frame(text_layer_get_layer(s_main), s_main_frame);
  }
  layer_set_hidden(s_sprite, false);
  if (s_coin_layer) bitmap_layer_destroy(s_coin_layer);
  s_coin_layer = NULL;
  if (s_coin) gbitmap_destroy(s_coin);
  s_coin = NULL;
}

static void prv_coin_face(int side) {
#if PBL_DISPLAY_WIDTH >= 200
  uint32_t id = side == 2 ? RESOURCE_ID_COIN_TAILS_BIG : RESOURCE_ID_COIN_HEADS_BIG;
#else
  uint32_t id = side == 2 ? RESOURCE_ID_COIN_TAILS : RESOURCE_ID_COIN_HEADS;
#endif
  GBitmap *coin = gbitmap_create_with_resource(id);
  if (!coin) return;
  bitmap_layer_set_bitmap(s_coin_layer, coin);
  if (s_coin) gbitmap_destroy(s_coin);
  s_coin = coin;
}

// The coin goes up turning over, comes down, and only then is the word shown.
static void prv_coin_step(int t) {
  if (!s_coin_shown || !s_coin_layer) return;
  static int s_turn;
  int turn = t >= 1000 ? 8 : t * 8 / 1000;
  if (turn != s_turn) {
    s_turn = turn;
    prv_coin_face(turn == 8 || turn % 2 == 0 ? s_coin_side : 3 - s_coin_side);
  }
  int u = t - 500;
  int up = (250 - u * u / 1000) * 4 * (BIG ? 50 : 34) / 1000;
  GRect f = s_coin_rest;
  f.origin.y -= up;
  layer_set_frame(bitmap_layer_get_layer(s_coin_layer), f);
  if (t >= 1000) {
    layer_set_hidden(text_layer_get_layer(s_main), false);
    vibes_short_pulse();
  }
}

// side 2 is tails, anything else heads.
static void prv_coin_on(int side) {
  if (!s_window || !s_sprite || !s_main) return;
  prv_coin_off();
  s_coin_side = side == 2 ? 2 : 1;
  s_coin_layer = bitmap_layer_create(GRectZero);
  prv_coin_face(s_coin_side);
  if (!s_coin) {
    bitmap_layer_destroy(s_coin_layer);
    s_coin_layer = NULL;
    return;
  }
  s_coin_shown = true;
  GRect bounds = layer_get_bounds(window_get_root_layer(s_window));
  GRect text = s_main_frame;
  text.size.h = COIN_TEXT_H;
  layer_set_frame(text_layer_get_layer(s_main), text);
  text_layer_set_font(s_main, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD));
  layer_set_hidden(text_layer_get_layer(s_main), true);
  layer_set_hidden(s_sprite, true);
  // The coin sits in the middle of the space under the word.
  GSize size = gbitmap_get_bounds(s_coin).size;
  int width = bounds.size.w - ACTION_BAR_WIDTH;
  int below = text.origin.y + text.size.h;
  int space = bounds.size.h - PBL_IF_ROUND_ELSE(8, 0) - below;
  int top = below + (space > size.h ? (space - size.h) / 2 : 0);
  s_coin_rest = GRect((width - size.w) / 2, top, size.w, size.h);
  layer_set_frame(bitmap_layer_get_layer(s_coin_layer), s_coin_rest);
  bitmap_layer_set_compositing_mode(s_coin_layer, GCompOpSet);
  layer_add_child(window_get_root_layer(s_window), bitmap_layer_get_layer(s_coin_layer));
  anim_start(800, 0, prv_coin_step);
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
  prv_working(false);
  prv_show("", "");
  prv_set_frame(SpriteIdle);
}

static void prv_start_waiting(const char *step) {
  prv_coin_off();
  s_waiting = true;
  s_think_step = 0;
  prv_show("", "");
  prv_step(step);
  s_heard_in = 0;
  prv_working(true);
  if (s_heard_text[0]) anim_start(260, 0, prv_heard_step);
  prv_set_frame(SpriteThinkA);
  prv_cancel(&s_settle_timer);
  prv_cancel(&s_anim_timer);
  s_anim_timer = app_timer_register(ANIM_MS, prv_anim_tick, NULL);
}

// An answer is here: back to the clock. What it says is up to whoever called.
static void prv_stop_waiting(void) {
  s_waiting = false;
  prv_cancel(&s_anim_timer);
  prv_think_show(false);
  prv_cancel(&s_timeout_timer);
  prv_working(false);
  prv_show("", "");
  prv_set_frame(SpriteIdle);
}

// Something small, said under the time for a few seconds.
static void prv_finish(bool ok, const char *main, const char *sub) {
  prv_stop_waiting();
  prv_show(main, sub);
  prv_set_frame(ok ? SpriteWave : SpriteSad);
  prv_cancel(&s_settle_timer);
  s_settle_timer = app_timer_register(ok ? WAVE_MS : CLEAR_MS, prv_settle, NULL);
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
  s_request_id++;  // a late answer to this one no longer moves this screen
  prv_stop_waiting();
  card_say(false, "info", "No answer", s_heard_text, "Is the Pebble app running?", false);
}

// Hands words to the phone, whether spoken or picked from the example prompts.
static void prv_send(const char *text) {
  snprintf(s_heard_text, sizeof(s_heard_text), "%s", text);
  prv_cancel(&s_clear_timer);
  s_request_id++;
  bool was_quiet = s_quieted;
  s_quieted = false;
  if (!comm_send_transcript(text, s_request_id, was_quiet)) {
    s_quieted = was_quiet;
    prv_unquiet();
    prv_stop_waiting();
    card_say(false, "info", "Phone's not there", s_heard_text, "Nothing was sent", false);
    return;
  }
  prv_start_waiting("Got it...");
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
      prv_finish(false, "Didn't catch that", "Select to retry");
      return;
    case DictationSessionStatusFailureConnectivityError:
    case DictationSessionStatusFailureDisabled:
      prv_finish(false, "Can't listen now", "Is the phone near?");
      return;
    default:
      prv_finish(false, "Didn't work", "Select to retry");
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
    prv_finish(false, "Can't listen", "No microphone");
    return;
  }
  // A notification popping up mid-sentence ends the dictation, so the app can have the
  // phone turn Quiet Time on first. The phone answers when it's done; if it doesn't
  // answer soon, it listens anyway.
  if (settings_quiet_listen() && !s_quiet_timer && comm_listen(true)) {
    s_quieted = true;
    s_quiet_timer = app_timer_register(QUIET_WAIT_MS, prv_listen, NULL);
    prv_show("One moment...", "");
    prv_set_frame(SpriteListen);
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
  s_quick = false;  // you're staying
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
  // A timer counting down under the clock needs every second; the clock only every minute.
  bool counting = !s_main_text[0] && !s_waiting && prv_idle_text();
  prv_line();
  s_tick_timer = app_timer_register(counting ? 1000 : (60 - t->tm_sec) * 1000 + 50, prv_tick, NULL);
}

// A blink every few seconds, now and then two.
static void prv_blink(void *ctx) {
  static bool s_shut;
  s_blink_timer = NULL;
  if (!s_sprite) return;
  if (s_shut) {
    s_shut = false;
    if (!s_waiting && !s_settle_timer) prv_set_frame(SpriteIdle);
  } else if (!s_waiting && !s_settle_timer && !s_quiet_timer) {
    s_shut = true;
    prv_set_frame(SpriteBlink);
  }
  s_blink_timer = app_timer_register(s_shut ? BLINK_MS : rand() % 5 == 0 ? 200 : 2500 + rand() % 3500, prv_blink, NULL);
}

// She comes up from the bottom edge when Bedroq opens.
static void prv_enter(int t) {
  if (!s_sprite) return;
  GRect f = layer_get_frame(s_sprite);
  f.origin.y = s_sprite_at.y + SPRITE_H * (1000 - ease_back(t)) / 1000;
  layer_set_frame(s_sprite, f);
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

  // Two short lines under the time.
  int status_top = time_top + time_h;
  int status_inset = PBL_IF_ROUND_ELSE(10, 2);

  // The sprite stands on the bottom edge.
  s_sprite_at = GPoint(left + (width - SPRITE_W) / 2, bounds.size.h - SPRITE_H - PBL_IF_ROUND_ELSE(6, 0));
  int status_h = s_sprite_at.y - status_top + 2 * SPRITE_PX;
  s_sprite = sprite_layer_create(s_sprite_at, SpriteIdle);
  layer_add_child(root, s_sprite);
  if (!s_start_talking) anim_start(320, 80, prv_enter);

  // The thought cloud: its puffs end by the top-right of her head; kept clear of the action bar.
#if PBL_DISPLAY_WIDTH >= 200
  GSize cloud = GSize(60, 48);
  int px = 3;
#else
  GSize cloud = GSize(40, 32);
  int px = 2;
#endif
  int cloud_x = s_sprite_at.x + 18 * SPRITE_PX - px;
  if (cloud_x + cloud.w > width - PBL_IF_ROUND_ELSE(12, 1)) cloud_x = width - PBL_IF_ROUND_ELSE(12, 1) - cloud.w;
  int cloud_y = s_sprite_at.y + 4 * SPRITE_PX - cloud.h;
  s_think = bitmap_layer_create(GRect(cloud_x, cloud_y, cloud.w, cloud.h));
  bitmap_layer_set_compositing_mode(s_think, GCompOpSet);
  layer_set_hidden(bitmap_layer_get_layer(s_think), true);
  layer_add_child(root, bitmap_layer_get_layer(s_think));

  s_main_frame = GRect(left + status_inset, status_top, width - 2 * status_inset, status_h);
  s_main = text_layer_create(s_main_frame);
  text_layer_set_font(s_main, fonts_get_system_font(LINE_FONT));
  text_layer_set_text_alignment(s_main, GTextAlignmentCenter);
  text_layer_set_background_color(s_main, GColorClear);
  text_layer_set_text_color(s_main, theme_text());
  text_layer_set_overflow_mode(s_main, GTextOverflowModeTrailingEllipsis);
  layer_add_child(root, text_layer_get_layer(s_main));

  int heard_top = PBL_IF_ROUND_ELSE(BIG ? 26 : 18, 4);
  int heard_inset = PBL_IF_ROUND_ELSE(BIG ? 34 : 26, 4);
  s_heard = layer_create(GRect(heard_inset, heard_top, width - heard_inset - PBL_IF_ROUND_ELSE(6, 4), cloud_y - heard_top - 1));
  layer_set_update_proc(s_heard, prv_heard_update);
  layer_add_child(root, s_heard);
  int strip_h = BIG ? 24 : 20;
  int strip_inset = PBL_IF_ROUND_ELSE(BIG ? 48 : 34, 0);
  s_strip = layer_create(GRect(strip_inset, bounds.size.h - strip_h - PBL_IF_ROUND_ELSE(BIG ? 26 : 20, 0), width - strip_inset - PBL_IF_ROUND_ELSE(8, 0), strip_h));
  layer_set_update_proc(s_strip, prv_strip_update);
  layer_add_child(root, s_strip);
  prv_working(false);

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
  prv_cancel(&s_blink_timer);
  s_blink_timer = app_timer_register(1500, prv_blink, NULL);
}

// Under another screen nothing here needs to move.
static void prv_disappear(Window *window) {
  prv_cancel(&s_tick_timer);
  prv_cancel(&s_blink_timer);
}

static void prv_unload(Window *window) {
  prv_cancel(&s_tick_timer);
  prv_cancel(&s_anim_timer);
  prv_cancel(&s_timeout_timer);
  prv_cancel(&s_settle_timer);
  prv_cancel(&s_exit_timer);
  prv_cancel(&s_clear_timer);
  prv_cancel(&s_quiet_timer);
  prv_cancel(&s_blink_timer);
  s_waiting = false;
  prv_unquiet();
  if (s_dictation) dictation_session_destroy(s_dictation);
  s_dictation = NULL;
  prv_coin_off();
  text_layer_destroy(s_main);
  layer_destroy(s_heard);
  layer_destroy(s_strip);
  s_heard = s_strip = NULL;
  bitmap_layer_destroy(s_think);
  s_think = NULL;
  if (s_cloud_bmp) gbitmap_destroy(s_cloud_bmp);
  s_cloud_bmp = NULL;
  layer_destroy(s_sprite);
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
  // Ids start from the clock, so an answer to an earlier run of the app can't be taken for this one's.
  s_request_id = 1 + (time(NULL) % 50000000) * 16;
  if (persist_exists(PERSIST_KEY_STATS)) persist_read_data(PERSIST_KEY_STATS, &s_stats, sizeof(s_stats));
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .appear = prv_appear,
    .disappear = prv_disappear,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}

void home_refresh_settings(void) {
  // The colours may have changed while the home screen is up.
  if (!s_window || !s_time) return;
  window_set_background_color(s_window, theme_bg());
  text_layer_set_text_color(s_time, theme_clock());
  text_layer_set_text_color(s_main, theme_text());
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
  prv_stop_waiting();
  vibes_short_pulse();
  worldtime_window_push(payload);
}

static bool prv_mine(int32_t request_id) {
  return s_window && request_id == s_request_id && s_waiting;
}

static void prv_restart_timeout(void) {
  prv_cancel(&s_timeout_timer);
  s_timeout_timer = app_timer_register(REQUEST_TIMEOUT_MS, prv_timeout, NULL);
}

void home_handle_result(int32_t request_id, int ok, const char *text, const char *detail,
                        const char *reply) {
  if (!prv_mine(request_id)) return;
  if (ok == 2) {
    prv_step(text);
    // Still working: give a slow plugin (a message, an app list) the full wait again.
    prv_restart_timeout();
    return;
  }
  bool quick = s_quick;
  prv_stop_waiting();
  if (ok == 3) {
    // A message to check: nothing is sent until Select on the next screen.
    s_quick = false;
    reply_window_push_confirm(text, reply, request_id);
    return;
  }
  if (ok == 4) {
    // "Did you mean...": the choices go on their own screen, nothing is set yet.
    s_quick = false;
    suggest_window_push(text, detail, reply);
    return;
  }
  if (ok == 1 && reply && reply[0]) {
    // Something to read: stay open, and show it on the reply screen.
    s_quick = false;
    vibes_short_pulse();
    reply_window_push(text, reply);
    return;
  }
  if (ok == 0 && detail && strlen(detail) > 60) {
    // More of a reason than a card can hold.
    vibes_double_pulse();
    reply_window_push(text, detail);
    return;
  }
  card_say(ok == 1, ok == 1 ? "done" : "info", ok == 1 ? "Done" : "That didn't work", text, detail, ok == 1 && quick);
}

void home_handle_card(int32_t request_id, const char *fields, const char *trouble) {
  if (prv_mine(request_id)) {
    bool quick = s_quick;
    prv_stop_waiting();
    card_show(request_id, fields, trouble, quick);
  } else if (card_showing(request_id) || !s_waiting) {
    // The second half of a card that is up, or news of an older request.
    card_show(request_id, fields, trouble, false);
  }
}

void home_handle_tasks(int32_t request_id, const char *text) {
  if (!prv_mine(request_id)) return;
  s_quick = false;
  prv_stop_waiting();
  vibes_short_pulse();
  tasks_set(text, true);
}

void home_handle_chat(int32_t request_id, const char *question, const char *answer) {
  if (!prv_mine(request_id)) return;
  s_quick = false;
  prv_stop_waiting();
  vibes_short_pulse();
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
    card_say(false, "info", "Phone's not there", "Nothing was sent", "", false);
    return;
  }
  prv_start_waiting("Sending...");
  prv_restart_timeout();
}

void home_handle_clock(int32_t request_id, int kind, int32_t value, const char *label) {
  if (!prv_mine(request_id)) return;
  char main[MAIN_LEN];
  bool quick = s_quick;
  prv_stop_waiting();
  switch (kind) {
    case 1:    // a timer: value is its length
    case 2:    // an alarm: value is when
    case 6: {  // a reminder: value is when, label its words
      ClockKind clock_kind = kind == 1 ? ClockKindTimer : kind == 2 ? ClockKindAlarm : ClockKindReminder;
      time_t when = kind == 1 ? time(NULL) + value : (time_t)value;
      StatusCode result = clock_add(when, clock_kind, label, kind == 1 ? value : 0);
      if (result == S_SUCCESS) {
        card_clock(clock_kind, when, label, quick);
        return;
      }
      clock_describe_result(result, clock_kind, when, main, sizeof(main));
      card_say(false, kind == 1 ? "timer" : kind == 2 ? "alarm" : "reminder", "Not set", main, label, false);
      return;
    }
    case 3:
    case 4:
    case 7: {
      ClockKind clock_kind = kind == 3 ? ClockKindTimer : kind == 4 ? ClockKindAlarm : ClockKindReminder;
      const char *noun = kind == 3 ? "timer" : kind == 4 ? "alarm" : "reminder";
      int removed = clock_remove_labelled(clock_kind, label);
      if (removed == 0) snprintf(main, sizeof(main), "No %s%s%s to cancel", label ? label : "", label && label[0] ? " " : "", noun);
      else if (removed == 1) snprintf(main, sizeof(main), "%s%s%s is off", label && label[0] ? label : "Your", " ", noun);
      else snprintf(main, sizeof(main), "%d %ss are off", removed, noun);
      card_say(removed > 0, noun, removed ? "Cancelled" : "Nothing there", main, "", removed > 0 && quick);
      return;
    }
    case 5:
    default:
      // value says which list: 1 timers, 2 alarms, 3 reminders, 0 the menu with all three.
      s_quick = false;
      vibes_short_pulse();
      if (value == 1) clock_list_push(ClockKindTimer);
      else if (value == 2) clock_list_push(ClockKindAlarm);
      else if (value == 3) clock_list_push(ClockKindReminder);
      else menu_window_push();
      return;
  }
}
