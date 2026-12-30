// Bedroq: the Hermes chat screen. A red header with the name over a white page of bubbles:
// what you said on the right, Hermes on the left. Select asks a follow-up by voice; the phone
// posts it in the same Discord thread, so Hermes keeps the conversation. Up and Down scroll,
// Back leaves (the conversation is kept until a new question starts another).
#include "app.h"

#define CHAT_MAX 6
#define CHAT_LEN 1000
#define HEADER_H PBL_IF_ROUND_ELSE(50, 34)
#define SIDE PBL_IF_ROUND_ELSE(22, 6)
#define BUBBLE_PAD 5
#define GAP 6
#define WAIT_MS 170000  // the phone gives up at 150s and says so; this covers a lost phone

typedef struct {
  bool mine;
  bool status;  // a failure or the typing dots: replaced by the next line
  bool typing;  // Hermes is thinking: a bubble of three dots lighting up in turn
  char *text;   // on the heap
} ChatLine;

static Window *s_window;
static TextLayer *s_title;
static BitmapLayer *s_head;
static GBitmap *s_head_bmp;
static ScrollLayer *s_scroll;
static Layer *s_page;
static AppTimer *s_wait_timer;
static ChatLine s_lines[CHAT_MAX];
static int s_count;
static int32_t s_request_id;  // see prv_next_id
static bool s_waiting;
static AppTimer *s_dots_timer;
static int s_dots_step;

// Ids start from the clock, apart from home's, so an answer meant for an earlier run of the app
// can't land in this one's conversation.
static void prv_next_id(void) {
  if (!s_request_id) s_request_id = 1000000000 + (time(NULL) % 50000000) * 16;
  s_request_id++;
}

static char *prv_copy(const char *text, size_t n) {
  if (n >= CHAT_LEN) {
    n = CHAT_LEN - 1;
    while (n && ((uint8_t)text[n] & 0xC0) == 0x80) n--;  // not in the middle of a letter
  }
  char *copy = malloc(n + 1);
  if (!copy) return NULL;
  memcpy(copy, text, n);
  copy[n] = '\0';
  return copy;
}

static void prv_clear(void) {
  for (int i = 0; i < s_count; i++) free(s_lines[i].text);
  s_count = 0;
}

static GFont prv_font(bool mine) {
  return fonts_get_system_font(mine ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_24_BOLD);
}

static int prv_width(void) {
  return s_window ? layer_get_bounds(window_get_root_layer(s_window)).size.w : 144;
}

// The box a line's words take, before the bubble's padding.
static GSize prv_text_size(const ChatLine *line, int max_w) {
  if (line->typing) return GSize(34, line->text[0] ? 32 : 14);
  GSize s = graphics_text_layout_get_content_size(line->text, prv_font(line->mine),
                                                  GRect(0, 0, max_w, 4000),
                                                  GTextOverflowModeWordWrap, GTextAlignmentLeft);
  return GSize(s.w + 2, s.h + 4);
}

static int prv_max_text_w(const ChatLine *line) {
  int w = prv_width() - 2 * SIDE - 2 * BUBBLE_PAD;
  return line->mine ? w * 5 / 6 : w;
}

static int prv_hint_h(void) { return s_waiting ? 0 : 26; }

static int prv_content_h(void) {
  int y = GAP;
  for (int i = 0; i < s_count; i++) {
    y += prv_text_size(&s_lines[i], prv_max_text_w(&s_lines[i])).h + 2 * BUBBLE_PAD + GAP;
  }
  return y + prv_hint_h() + PBL_IF_ROUND_ELSE(30, 4);
}

static void prv_page_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
#if !defined(PBL_COLOR)
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, 2), 0, GCornerNone);
#endif
  int w = b.size.w;
  int y = GAP;
  for (int i = 0; i < s_count; i++) {
    ChatLine *line = &s_lines[i];
    GSize t = prv_text_size(line, prv_max_text_w(line));
    int bw = t.w + 2 * BUBBLE_PAD, bh = t.h + 2 * BUBBLE_PAD;
    int box_h = line->typing ? 14 + 2 * BUBBLE_PAD : bh;
    int x = line->mine ? w - SIDE - bw : SIDE;
    GRect bubble = GRect(x, y, bw, box_h);
    GColor fg;
    if (line->mine) {
      graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(THEME_BG, GColorBlack));
      graphics_fill_rect(ctx, bubble, 8, GCornersAll);
      fg = GColorWhite;
    } else if (line->status && !line->typing) {
      fg = PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack);
    } else {
#if defined(PBL_COLOR)
      graphics_context_set_fill_color(ctx, GColorLightGray);
      graphics_fill_rect(ctx, bubble, 8, GCornersAll);
#else
      graphics_context_set_stroke_color(ctx, GColorBlack);
      graphics_draw_round_rect(ctx, bubble, 8);
#endif
      fg = GColorBlack;
    }
    if (line->typing) {
      for (int d = 0; d < 3; d++) {
        bool lit = (s_dots_step % 4) == d;
        graphics_context_set_fill_color(ctx, lit ? GColorBlack : PBL_IF_COLOR_ELSE(GColorDarkGray, GColorWhite));
        GPoint p = GPoint(x + BUBBLE_PAD + 7 + d * 10, y + box_h / 2);
        graphics_fill_circle(ctx, p, lit ? 3 : 2);
#if !defined(PBL_COLOR)
        if (!lit) { graphics_context_set_stroke_color(ctx, GColorBlack); graphics_draw_circle(ctx, p, 2); }
#endif
      }
      if (line->text[0]) {
        graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack));
        graphics_draw_text(ctx, line->text, fonts_get_system_font(FONT_KEY_GOTHIC_14),
                           GRect(SIDE, y + box_h + 2, w - 2 * SIDE, 16),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
      y += bh + GAP;
      continue;
    }
    graphics_context_set_text_color(ctx, fg);
    graphics_draw_text(ctx, line->text, prv_font(line->mine),
                       GRect(x + BUBBLE_PAD, y + BUBBLE_PAD - 3, t.w, t.h + 4),
                       GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
    y += bh + GAP;
  }
  if (!s_waiting) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack));
    graphics_draw_text(ctx, "Select: ask a follow-up", fonts_get_system_font(FONT_KEY_GOTHIC_14),
                       GRect(0, y, w, 20), GTextOverflowModeTrailingEllipsis,
                       GTextAlignmentCenter, NULL);
  }
}

// Lays the page out again and shows the start of the newest line (or as much as fits).
static void prv_relayout(void) {
  if (!s_window) return;
  int w = prv_width();
  int h = prv_content_h();
  GRect view = layer_get_bounds(scroll_layer_get_layer(s_scroll));
  if (h < view.size.h) h = view.size.h;
  layer_set_frame(s_page, GRect(0, 0, w, h));
  scroll_layer_set_content_size(s_scroll, GSize(w, h));
  int last_top = GAP;
  for (int i = 0; i < s_count - 1; i++) {
    last_top += prv_text_size(&s_lines[i], prv_max_text_w(&s_lines[i])).h + 2 * BUBBLE_PAD + GAP;
  }
  int offset = last_top - GAP;
  if (offset > h - view.size.h) offset = h - view.size.h;
  if (offset < 0) offset = 0;
  scroll_layer_set_content_offset(s_scroll, GPoint(0, -offset), true);
  layer_mark_dirty(s_page);
}

static void prv_dots_tick(void *ctx) {
  s_dots_timer = NULL;
  if (!s_waiting) return;
  s_dots_step++;
  if (s_page) layer_mark_dirty(s_page);
  s_dots_timer = app_timer_register(350, prv_dots_tick, NULL);
}

static void prv_add_line(bool mine, bool status, bool typing, const char *text);

static void prv_add(bool mine, bool status, const char *text) {
  prv_add_line(mine, status, false, text);
}

static void prv_add_line(bool mine, bool status, bool typing, const char *text) {
  if (s_count && s_lines[s_count - 1].status) free(s_lines[--s_count].text);  // the answer replaces "Thinking..."
  if (!text || (!text[0] && !typing)) text = typing ? "" : " ";
  char *copy = prv_copy(text, strlen(text));
  // Short of memory: the oldest lines go first.
  while (s_count && (s_count == CHAT_MAX || !copy)) {
    free(s_lines[0].text);
    memmove(&s_lines[0], &s_lines[1], sizeof(ChatLine) * (CHAT_MAX - 1));
    s_count--;
    if (!copy) copy = prv_copy(text, strlen(text));
  }
  if (!copy) return;
  s_lines[s_count++] = (ChatLine){ .mine = mine, .status = status, .typing = typing, .text = copy };
  prv_relayout();
}

static void prv_cancel_wait(void) {
  if (s_wait_timer) app_timer_cancel(s_wait_timer);
  s_wait_timer = NULL;
}

static void prv_gave_up(void *ctx) {
  s_wait_timer = NULL;
  if (!s_waiting) return;
  s_waiting = false;
  prv_next_id();
  prv_add(false, true, "No answer from the phone. It may be in Discord #watch.");
  vibes_double_pulse();
}

// Right after dictation the phone link is often still busy, so a follow-up is held and tried
// again every SEND_RETRY_MS until it goes or SEND_TRIES run out.
#define SEND_RETRY_MS 250
#define SEND_TRIES 24
static char *s_pending;
static int s_send_tries;
static AppTimer *s_send_timer;

static void prv_try_send(void *ctx) {
  s_send_timer = NULL;
  // Only a busy link (nothing went out) is tried again; anything else may have reached the
  // phone, so it waits for the answer (the phone drops a repeat of the same follow-up).
  if (comm_send_followup(s_pending, s_request_id) != 1) {
    free(s_pending);
    s_pending = NULL;
    return;
  }
  if (++s_send_tries < SEND_TRIES) {
    s_send_timer = app_timer_register(SEND_RETRY_MS, prv_try_send, NULL);
    return;
  }
  s_waiting = false;
  prv_cancel_wait();
  prv_add(false, true, "Couldn't reach the phone. Select to try again.");
  vibes_double_pulse();
}

void chat_send_followup(const char *text) {
  if (!text || !text[0]) return;
  prv_next_id();
  prv_add(true, false, text);
  free(s_pending);
  s_pending = prv_copy(text, strlen(text));
  if (!s_pending) return;
  s_send_tries = 0;
  if (s_send_timer) app_timer_cancel(s_send_timer);
  s_send_timer = app_timer_register(SEND_RETRY_MS, prv_try_send, NULL);
  s_waiting = true;
  s_dots_step = 0;
  prv_add_line(false, true, true, "");
  if (s_dots_timer) app_timer_cancel(s_dots_timer);
  s_dots_timer = app_timer_register(350, prv_dots_tick, NULL);
  prv_cancel_wait();
  s_wait_timer = app_timer_register(WAIT_MS, prv_gave_up, NULL);
}

void chat_dictation_done(DictationSessionStatus status, char *transcription) {
  if (status != DictationSessionStatusSuccess || !transcription || !transcription[0]) {
    if (status == DictationSessionStatusFailureNoSpeechDetected) {
      prv_add(false, true, "Didn't catch that. Select to try again.");
    } else if (status == DictationSessionStatusFailureConnectivityError ||
               status == DictationSessionStatusFailureDisabled) {
      prv_add(false, true, "Can't listen right now.");
    }
    return;
  }
  if (settings_confirm()) {
    reply_window_push_followup(transcription);
    return;
  }
  chat_send_followup(transcription);
}

static void prv_select(ClickRecognizerRef rec, void *ctx) {
  if (s_waiting) return;
  if (!home_dictate_for_chat()) prv_add(false, true, "Can't listen right now.");
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  // Header: her head and the name. Colour watches put it on the theme red; black and white ones
  // on white with a rule under it, so the black hair still shows.
  s_head_bmp = gbitmap_create_with_resource(RESOURCE_ID_CHAT_HEAD);
  int title_w = 80;
#if defined(PBL_ROUND)
  int head_x = (bounds.size.w - 36 - 4 - title_w) / 2, head_y = 14;
#else
  int head_x = 4, head_y = 2;
#endif
  s_head = bitmap_layer_create(GRect(head_x, head_y, 36, 30));
  bitmap_layer_set_bitmap(s_head, s_head_bmp);
  bitmap_layer_set_compositing_mode(s_head, GCompOpSet);
  layer_add_child(root, bitmap_layer_get_layer(s_head));
  s_title = text_layer_create(GRect(head_x + 40, head_y - 1, title_w, 30));
  text_layer_set_text(s_title, "Hermes");
  text_layer_set_font(s_title, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_background_color(s_title, GColorClear);
  text_layer_set_text_color(s_title, PBL_IF_COLOR_ELSE(theme_text(), GColorBlack));
  layer_add_child(root, text_layer_get_layer(s_title));

  s_scroll = scroll_layer_create(GRect(0, HEADER_H, bounds.size.w, bounds.size.h - HEADER_H));
  scroll_layer_set_shadow_hidden(s_scroll, true);
  scroll_layer_set_click_config_onto_window(s_scroll, window);
  scroll_layer_set_callbacks(s_scroll, (ScrollLayerCallbacks){ .click_config_provider = prv_click_config });
  s_page = layer_create(GRect(0, 0, bounds.size.w, bounds.size.h - HEADER_H));
  layer_set_update_proc(s_page, prv_page_update);
  scroll_layer_add_child(s_scroll, s_page);
  layer_add_child(root, scroll_layer_get_layer(s_scroll));

  prv_relayout();
}

static void prv_unload(Window *window) {
  layer_destroy(s_page);
  scroll_layer_destroy(s_scroll);
  text_layer_destroy(s_title);
  bitmap_layer_destroy(s_head);
  gbitmap_destroy(s_head_bmp);
  window_destroy(s_window);
  s_window = NULL;
  s_page = NULL;
  if (s_dots_timer) app_timer_cancel(s_dots_timer);
  s_dots_timer = NULL;
  // A follow-up still trying to go out keeps trying; its answer lands in the conversation.
  // A late answer still lands in the conversation for next time; nothing is waiting on screen.
}

static void prv_push_window(void) {
  if (s_window) {
    prv_relayout();
    return;
  }
  s_window = window_create();
  window_set_background_color(s_window, PBL_IF_COLOR_ELSE(theme_bg(), GColorWhite));
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
}

// Chats: open a past conversation. Its title shows while the phone fetches the history.
void chat_window_open_thread(int index, const char *title) {
  prv_cancel_wait();
  prv_clear();
  prv_next_id();
  prv_add(true, false, title);
  s_waiting = true;
  s_dots_step = 0;
  prv_add_line(false, true, true, "");
  if (s_dots_timer) app_timer_cancel(s_dots_timer);
  s_dots_timer = app_timer_register(350, prv_dots_tick, NULL);
  prv_push_window();
  if (!comm_open_thread(index, s_request_id)) {
    s_waiting = false;
    prv_add(false, true, "Couldn't reach the phone. Back and try again.");
    return;
  }
  s_wait_timer = app_timer_register(30000, prv_gave_up, NULL);
}

// The history: lines split by \x1f, each starting '>' (you) or '<' (Hermes).
void chat_handle_history(int32_t request_id, const char *text) {
  if (request_id != s_request_id) return;
  s_waiting = false;
  prv_cancel_wait();
  prv_clear();
  const char *p = text ? text : "";
  while (*p) {
    const char *end = strchr(p, '\x1f');
    if (!end) end = p + strlen(p);
    int n = end - p - 1;
    if (n > 0) {
      char *line = prv_copy(p + 1, n);
      if (line) prv_add(*p == '>', false, line);
      free(line);
    }
    p = *end ? end + 1 : end;
  }
  if (!s_count) prv_add(false, true, "Nothing in this chat yet.");
  prv_relayout();
}

void chat_window_open(const char *question, const char *answer) {
  prv_cancel_wait();
  if (s_send_timer) app_timer_cancel(s_send_timer);
  s_send_timer = NULL;
  if (s_dots_timer) app_timer_cancel(s_dots_timer);
  s_dots_timer = NULL;
  prv_next_id();  // answers still on their way were for the conversation before this one
  s_waiting = false;
  prv_clear();
  if (question && question[0]) prv_add(true, false, question);
  prv_add(false, false, answer);
  if (s_window) {
    prv_relayout();
    return;
  }
  s_window = window_create();
  // The header colour; the page under it is white.
  window_set_background_color(s_window, PBL_IF_COLOR_ELSE(theme_bg(), GColorWhite));
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
}

void chat_handle_progress(int32_t request_id, const char *text) {
  if (request_id != s_request_id || !s_waiting || !s_count) return;
  ChatLine *last = &s_lines[s_count - 1];
  if (!last->typing) return;
  char *copy = prv_copy(text ? text : "", text ? strlen(text) : 0);
  if (!copy) return;
  free(last->text);
  last->text = copy;
  prv_cancel_wait();
  s_wait_timer = app_timer_register(WAIT_MS, prv_gave_up, NULL);
  prv_relayout();
}

void chat_handle_answer(int32_t request_id, int ok, const char *text) {
  // The latest follow-up's answer counts even after the watch gave up on it (it replaces the
  // failure line).
  if (request_id != s_request_id) return;
  if (s_send_timer) app_timer_cancel(s_send_timer);
  s_send_timer = NULL;
  free(s_pending);
  s_pending = NULL;
  s_waiting = false;
  prv_cancel_wait();
  prv_add(false, !ok, text);
  if (ok) vibes_short_pulse(); else vibes_double_pulse();
}
