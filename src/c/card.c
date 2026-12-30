// The confirmation: what was saved, when it is for and where it went. She pops up behind a white
// card, and the badge beside her turns from a spinner into a tick (or a cross, or a clock for
// something kept on the phone until it's back online).
// Down takes it back, any other button closes it, and it closes by itself.
#include "app.h"

typedef enum { CardFailed = 0, CardSaved = 1, CardSaving = 2, CardKept = 3 } CardState;

#define SHOW_MS 7000
#define QUICK_MS 4500       // opened by holding a button: get out of the way sooner
#define SAVING_MAX_MS 15000
#define SPIN_MS 80
#define BIG (PBL_DISPLAY_WIDTH >= 200)
#define BADGE_R (BIG ? 17 : 13)
#define BADGE_BOX (BADGE_R * 2 + 22)
#define PANEL_TOP PBL_IF_ROUND_ELSE(BIG ? 92 : 62, BIG ? 78 : 56)
#define COUNT_H (BIG ? 44 : 30)
#define WHEN_H (BIG ? 28 : 21)
#define WHERE_H (BIG ? 23 : 19)
#define SPRITE_TOP PBL_IF_ROUND_ELSE(BIG ? 20 : 8, BIG ? 8 : 4)
#define MARGIN PBL_IF_ROUND_ELSE(0, BIG ? 6 : 4)
#define INSET PBL_IF_ROUND_ELSE(BIG ? 30 : 20, 9)

static Window *s_window;
static Layer *s_sprite;
static Layer *s_panel;
static Layer *s_badge;
static CardState s_state;
static char s_kind[10];
static char s_headline[42];
static char s_title[232];
static char s_when[62];
static char s_where[62];
static int32_t s_request;
static bool s_quick;
static int32_t s_deadline;   // a timer: counts down on the card
static ClockKind s_local;    // a timer or alarm set here: Down removes it
static int32_t s_local_when;
static bool s_can_undo;
static int s_pop;            // the badge settling, 0 to 1000
static int s_spin;
static AppTimer *s_spin_timer;
static AppTimer *s_close_timer;

static bool prv_is(const char *kind) { return strcmp(s_kind, kind) == 0; }

// ------------------------------------------------------------ drawing

static void prv_line(GContext *ctx, GPoint o, int x1, int y1, int x2, int y2) {
  graphics_draw_line(ctx, GPoint(o.x + x1, o.y + y1), GPoint(o.x + x2, o.y + y2));
}

#if !defined(PBL_ROUND)
// A 15 pixel picture of the kind of thing it is, beside the headline.
static void prv_glyph(GContext *ctx, GPoint o) {
  graphics_context_set_stroke_width(ctx, 2);
  if (prv_is("note")) {
    graphics_draw_rect(ctx, GRect(o.x + 1, o.y, 12, 15));
    prv_line(ctx, o, 4, 5, 9, 5);
    prv_line(ctx, o, 4, 9, 9, 9);
  } else if (prv_is("idea")) {
    graphics_draw_circle(ctx, GPoint(o.x + 7, o.y + 5), 5);
    prv_line(ctx, o, 5, 11, 9, 11);
    prv_line(ctx, o, 5, 14, 9, 14);
  } else if (prv_is("reminder") || prv_is("moved")) {
    graphics_fill_circle(ctx, GPoint(o.x + 7, o.y + 5), 4);
    graphics_fill_rect(ctx, GRect(o.x + 3, o.y + 5, 9, 6), 0, GCornerNone);
    prv_line(ctx, o, 1, 11, 13, 11);
    graphics_fill_circle(ctx, GPoint(o.x + 7, o.y + 13), 1);
  } else if (prv_is("timer") || prv_is("alarm")) {
    graphics_draw_circle(ctx, GPoint(o.x + 7, o.y + 8), 6);
    prv_line(ctx, o, 7, 8, 7, 5);
    prv_line(ctx, o, 7, 8, 9, 8);
    if (prv_is("timer")) prv_line(ctx, o, 5, 0, 9, 0);
    else { prv_line(ctx, o, 1, 2, 3, 0); prv_line(ctx, o, 11, 0, 13, 2); }
  } else if (prv_is("several")) {
    for (int i = 0; i < 3; i++) prv_line(ctx, o, 1, 2 + i * 5, 13, 2 + i * 5);
  } else if (prv_is("undone")) {
    prv_line(ctx, o, 2, 5, 12, 5);
    prv_line(ctx, o, 2, 5, 6, 1);
    prv_line(ctx, o, 2, 5, 6, 9);
  } else if (prv_is("info")) {
    graphics_draw_round_rect(ctx, GRect(o.x, o.y + 1, 15, 10), 3);
    prv_line(ctx, o, 4, 11, 4, 14);
    prv_line(ctx, o, 4, 14, 7, 11);
  } else {  // task, done
    graphics_draw_rect(ctx, GRect(o.x + 1, o.y + 1, 13, 13));
    prv_line(ctx, o, 4, 7, 6, 10);
    prv_line(ctx, o, 6, 10, 10, 4);
  }
  graphics_context_set_stroke_width(ctx, 1);
}

#endif

static int prv_row(GContext *ctx, GRect box, const char *text, GFont font, GTextOverflowMode mode) {
  GTextAlignment align = PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft);
  GSize size = graphics_text_layout_get_content_size(text, font, box, mode, align);
  graphics_draw_text(ctx, text, font, box, mode, align, NULL);
  return size.h;
}

static void prv_panel_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, PBL_IF_ROUND_ELSE(0, 8), GCornersTop);
#if !defined(PBL_COLOR)
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_draw_round_rect(ctx, GRect(b.origin.x, b.origin.y, b.size.w, b.size.h + 8), PBL_IF_ROUND_ELSE(0, 8));
#endif
  GColor accent = PBL_IF_COLOR_ELSE(s_state == CardFailed ? GColorBlack : GColorDarkCandyAppleRed, GColorBlack);
  graphics_context_set_text_color(ctx, accent);
  graphics_context_set_stroke_color(ctx, accent);
  graphics_context_set_fill_color(ctx, accent);

  int x = INSET, w = b.size.w - 2 * INSET;
  int bottom = b.size.h - PBL_IF_ROUND_ELSE(BIG ? 40 : 26, 4);
  GFont small = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  int y = 2;
#if defined(PBL_ROUND)
  prv_row(ctx, GRect(x, y, w, 22), s_headline, small, GTextOverflowModeTrailingEllipsis);
#else
  prv_glyph(ctx, GPoint(x, y + 6));
  prv_row(ctx, GRect(x + 20, y, w - 20, 22), s_headline, small, GTextOverflowModeTrailingEllipsis);
#endif
  y += 23;

  bool counting = s_deadline > 0;
  int foot = (s_when[0] || counting ? (counting ? COUNT_H : WHEN_H) : 0) + (s_where[0] ? WHERE_H : 0);
  graphics_context_set_text_color(ctx, GColorBlack);
  int room = bottom - foot - y - 4;
  if (s_title[0] && room > 20) {
    // The biggest letters the words fit in.
    static const char *const FONTS[3] = { FONT_KEY_GOTHIC_28_BOLD, FONT_KEY_GOTHIC_24_BOLD, FONT_KEY_GOTHIC_18_BOLD };
    GFont font = NULL;
    int h = 0;
    for (int i = BIG ? 0 : 1; i < 3; i++) {
      font = fonts_get_system_font(FONTS[i]);
      h = graphics_text_layout_get_content_size(s_title, font, GRect(0, 0, w, 400), GTextOverflowModeWordWrap,
                                                PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft)).h;
      if (h <= room) break;
    }
    if (h > room) h = room;
    prv_row(ctx, GRect(x, y - 3, w, h + 4), s_title, font, GTextOverflowModeTrailingEllipsis);
    y += h + 5;
  }
  if (foot && s_title[0]) {
    graphics_context_set_stroke_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorBlack));
    for (int i = x; i < x + w; i += 4) graphics_draw_pixel(ctx, GPoint(i, y));
    graphics_draw_line(ctx, GPoint(x, y), GPoint(x + w, y));
  }
  if (counting) {
    int left = s_deadline - time(NULL);
    if (left < 0) left = 0;
    char clock[16];
    if (left >= 3600) snprintf(clock, sizeof(clock), "%d:%02d:%02d", left / 3600, left / 60 % 60, left % 60);
    else snprintf(clock, sizeof(clock), "%d:%02d", left / 60, left % 60);
    prv_row(ctx, GRect(x, y + 1, w, COUNT_H), clock, fonts_get_system_font(BIG ? FONT_KEY_LECO_38_BOLD_NUMBERS : FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM), GTextOverflowModeTrailingEllipsis);
    y += COUNT_H;
  } else if (s_when[0]) {
    graphics_context_set_text_color(ctx, accent);
    prv_row(ctx, GRect(x, y, w, WHEN_H + 4), s_when, fonts_get_system_font(BIG ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD), GTextOverflowModeTrailingEllipsis);
    y += WHEN_H - 1;
  }
  if (s_where[0]) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack));
    prv_row(ctx, GRect(x, y + 1, w - (s_can_undo ? 12 : 0), WHERE_H + 2), s_where, fonts_get_system_font(BIG ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_14_BOLD), GTextOverflowModeTrailingEllipsis);
  }

  if (s_can_undo) {
    // A tab at the edge by the Down button: an arrow turning back.
    int ty = b.size.h * 3 / 4 - PBL_IF_ROUND_ELSE(16, 6);
    int tx = b.size.w - PBL_IF_ROUND_ELSE(56, 17);
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_rect(ctx, GRect(tx, ty, PBL_IF_ROUND_ELSE(22, 30), 26), 6, PBL_IF_ROUND_ELSE(GCornersAll, GCornersLeft));
    graphics_context_set_stroke_color(ctx, GColorWhite);
    graphics_context_set_stroke_width(ctx, 2);
    GPoint o = GPoint(tx + 3, ty + 7);
    prv_line(ctx, o, 1, 3, 8, 3);
    prv_line(ctx, o, 1, 3, 4, 0);
    prv_line(ctx, o, 1, 3, 4, 6);
    prv_line(ctx, o, 8, 3, 10, 6);
    prv_line(ctx, o, 10, 6, 8, 11);
    prv_line(ctx, o, 8, 11, 4, 11);
    graphics_context_set_stroke_width(ctx, 1);
  }
}

static GPoint prv_on_circle(GPoint c, int r, int angle) {
  return GPoint(c.x + sin_lookup(angle) * r / TRIG_MAX_RATIO, c.y - cos_lookup(angle) * r / TRIG_MAX_RATIO);
}

static void prv_badge_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  GPoint c = grect_center_point(&b);
  if (s_state == CardSaving) {
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_circle(ctx, c, BADGE_R);
    for (int i = 0; i < 8; i++) {
      // A dot runs round with a tail behind it.
      int age = (s_spin - i + 80) % 8;
      graphics_context_set_fill_color(ctx, GColorWhite);
      int r = age == 0 ? 3 : age < 3 ? 2 : age < 5 ? 1 : 0;
      if (r) graphics_fill_circle(ctx, prv_on_circle(c, BADGE_R - 6, TRIG_MAX_ANGLE * i / 8), r);
    }
    return;
  }
  int grow = ease_back(s_pop);
  int r = BADGE_R * grow / 1000;
  if (s_state == CardSaved && s_pop > 250 && s_pop < 1000) {
    // A burst of short rays flying out as it lands.
    graphics_context_set_stroke_color(ctx, PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack));
    graphics_context_set_stroke_width(ctx, 3);
    int out = BADGE_R + 2 + (s_pop - 250) * 7 / 750;
    int in = out - (1000 - s_pop) * 6 / 750;
    for (int i = 0; i < 8; i++) {
      int a = TRIG_MAX_ANGLE * i / 8 + TRIG_MAX_ANGLE / 16;
      graphics_draw_line(ctx, prv_on_circle(c, in, a), prv_on_circle(c, out, a));
    }
  }
#if defined(PBL_COLOR)
  graphics_context_set_fill_color(ctx, s_state == CardSaved ? GColorWhite : GColorBlack);
  GColor ink = s_state == CardSaved ? GColorIslamicGreen : GColorWhite;
#else
  graphics_context_set_fill_color(ctx, GColorBlack);
  GColor ink = GColorWhite;
#endif
  graphics_fill_circle(ctx, c, r);
  graphics_context_set_stroke_color(ctx, ink);
  graphics_context_set_stroke_width(ctx, BIG ? 5 : 3);
  int k = BIG ? 10 : 8;  // half the drawing's width
  int done = (s_pop - 300) * 1000 / 500;
  if (done < 0) done = 0;
  if (done > 1000) done = 1000;
  if (s_state == CardSaved) {
    // The tick is drawn as if by hand: down, then up.
    GPoint p1 = GPoint(c.x - k * 7 / 10, c.y), p2 = GPoint(c.x - k * 2 / 10, c.y + k * 5 / 10), p3 = GPoint(c.x + k * 7 / 10, c.y - k * 5 / 10);
    int first = done > 350 ? 1000 : done * 1000 / 350;
    int second = done < 350 ? 0 : (done - 350) * 1000 / 650;
    if (first) graphics_draw_line(ctx, p1, GPoint(p1.x + (p2.x - p1.x) * first / 1000, p1.y + (p2.y - p1.y) * first / 1000));
    if (second) graphics_draw_line(ctx, p2, GPoint(p2.x + (p3.x - p2.x) * second / 1000, p2.y + (p3.y - p2.y) * second / 1000));
  } else if (s_state == CardFailed) {
    int d = k * 5 / 10 * done / 1000;
    if (d) {
      graphics_draw_line(ctx, GPoint(c.x - d, c.y - d), GPoint(c.x + d, c.y + d));
      graphics_draw_line(ctx, GPoint(c.x - d, c.y + d), GPoint(c.x + d, c.y - d));
    }
  } else {
    graphics_context_set_stroke_width(ctx, 3);
    graphics_draw_line(ctx, c, GPoint(c.x, c.y - k * 7 / 10));
    graphics_draw_line(ctx, c, GPoint(c.x + k * 5 / 10, c.y + k * 2 / 10));
  }
  graphics_context_set_stroke_width(ctx, 1);
}

// ------------------------------------------------------------ moving

static void prv_slide(int t) {
  if (!s_window) return;
  GRect b = layer_get_bounds(window_get_root_layer(s_window));
  int gone = 1000 - ease_out(t);
  layer_set_frame(s_panel, GRect(MARGIN, PANEL_TOP + (b.size.h - PANEL_TOP) * gone / 1000, b.size.w - 2 * MARGIN, b.size.h - PANEL_TOP));
}

// She comes up from behind the card a moment later, a little too far, then settles.
static void prv_peek(int t) {
  if (!s_window) return;
  GRect f = layer_get_frame(s_sprite);
  f.origin.y = PANEL_TOP - (PANEL_TOP - SPRITE_TOP) * ease_back(t) / 1000;
  layer_set_frame(s_sprite, f);
}

static void prv_settle(int t) {
  if (!s_window) return;
  s_pop = t;
  layer_mark_dirty(s_badge);
}

static void prv_spin(void *ctx) {
  s_spin_timer = NULL;
  if (!s_window) return;
  if (s_state == CardSaving) {
    s_spin++;
    layer_mark_dirty(s_badge);
    s_spin_timer = app_timer_register(SPIN_MS, prv_spin, NULL);
  } else if (s_deadline) {
    layer_mark_dirty(s_panel);
    s_spin_timer = app_timer_register(1000, prv_spin, NULL);
  }
}

static void prv_cancel(AppTimer **timer) {
  if (*timer) app_timer_cancel(*timer);
  *timer = NULL;
}

static void prv_close(void *ctx) {
  s_close_timer = NULL;
  if (!s_window) return;
  if (s_quick && window_stack_get_top_window() == s_window) window_stack_pop_all(true);
  else window_stack_remove(s_window, true);
}

// The state just changed (or the card just opened): face, buzz, badge and how long it stays.
static void prv_enter(void) {
  sprite_layer_set(s_sprite, s_state == CardSaved ? SpriteCheer : s_state == CardFailed ? SpriteSad : s_state == CardSaving ? SpriteIdle : SpriteTalk);
  prv_cancel(&s_spin_timer);
  if (s_state != CardSaving) {
    s_pop = 0;
    anim_start(600, 0, prv_settle);
    if (s_state == CardFailed) vibes_double_pulse();
    else vibes_short_pulse();
  }
  if (s_state == CardSaving || s_deadline) s_spin_timer = app_timer_register(SPIN_MS, prv_spin, NULL);
  prv_cancel(&s_close_timer);
  s_close_timer = app_timer_register(s_state == CardSaving ? SAVING_MAX_MS : s_quick ? QUICK_MS : SHOW_MS, prv_close, NULL);
  layer_mark_dirty(s_panel);
  layer_mark_dirty(s_badge);
}

// ------------------------------------------------------------ buttons

static void prv_click_close(ClickRecognizerRef rec, void *ctx) {
  s_quick = false;
  window_stack_remove(s_window, true);
}

static void prv_click_undo(ClickRecognizerRef rec, void *ctx) {
  if (!s_can_undo) {
    prv_click_close(rec, ctx);
    return;
  }
  s_can_undo = false;
  if (s_local) {
    bool gone = clock_remove_exact(s_local, s_local_when, s_title[0] && s_when[0] ? s_title : NULL);
    s_deadline = 0;
    s_when[0] = '\0';
    snprintf(s_where, sizeof(s_where), "%s", gone ? "Nothing will ring" : "It wasn't there any more");
    snprintf(s_kind, sizeof(s_kind), "undone");
    snprintf(s_headline, sizeof(s_headline), "Taken back");
    s_state = CardSaved;
  } else {
    comm_undo(s_request);
    snprintf(s_headline, sizeof(s_headline), "Taking it back...");
    s_state = CardSaving;
    s_spin = 0;
  }
  prv_enter();
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_click_close);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_click_close);
  window_single_click_subscribe(BUTTON_ID_UP, prv_click_close);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_click_undo);
}

// ------------------------------------------------------------ window

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  int x = (b.size.w - SPRITE_W) / 2 - PBL_IF_ROUND_ELSE(BIG ? 18 : 14, BIG ? 26 : 18);
  s_sprite = sprite_layer_create(GPoint(x, PANEL_TOP), SpriteIdle);
  layer_add_child(root, s_sprite);
  int badge_x = x + SPRITE_W + (b.size.w - PBL_IF_ROUND_ELSE(BIG ? 40 : 28, 0) - x - SPRITE_W) / 2;
  s_badge = layer_create(GRect(badge_x - BADGE_BOX / 2, PANEL_TOP - BADGE_BOX + 4 - PBL_IF_ROUND_ELSE(0, BIG ? 6 : 0), BADGE_BOX, BADGE_BOX));
  layer_set_update_proc(s_badge, prv_badge_update);
  layer_add_child(root, s_badge);
  s_panel = layer_create(GRect(MARGIN, b.size.h, b.size.w - 2 * MARGIN, b.size.h - PANEL_TOP));
  layer_set_update_proc(s_panel, prv_panel_update);
  layer_add_child(root, s_panel);
  anim_start(260, 60, prv_slide);
  anim_start(380, 220, prv_peek);
  prv_enter();
}

static void prv_unload(Window *window) {
  prv_cancel(&s_spin_timer);
  prv_cancel(&s_close_timer);
  layer_destroy(s_sprite);
  layer_destroy(s_badge);
  layer_destroy(s_panel);
  s_sprite = s_badge = s_panel = NULL;
  window_destroy(window);
  if (s_window == window) s_window = NULL;
}

static void prv_push(bool quick) {
  s_quick = quick;
  s_spin = 0;
  s_pop = 0;
  if (s_window) {
    // One is up already: this one takes it over.
    prv_enter();
    return;
  }
  s_window = window_create();
  window_set_background_color(s_window, theme_bg());
  window_set_click_config_provider(s_window, prv_click_config);
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
}

// ------------------------------------------------------------ what it says

// Copies up to the end of the line and returns what follows. \x01 is a line break within a field.
static const char *prv_field(const char *p, char *out, size_t size) {
  size_t n = 0;
  while (*p && *p != '\n') {
    if (n < size - 1) out[n++] = *p == '\x01' ? '\n' : *p;
    p++;
  }
  // Never leave half a letter at the cut.
  if (n == size - 1) while (n && ((uint8_t)out[n - 1] & 0xC0) == 0x80) n--;
  if (n == size - 1 && n && ((uint8_t)out[n - 1] & 0x80)) n--;
  out[n] = '\0';
  return *p ? p + 1 : p;
}

void card_show(int32_t request_id, const char *fields, const char *trouble, bool quick) {
  bool same = s_window && s_request == request_id;
  // Seen while it was saving and closed since: nothing more to say unless it went wrong.
  if (!s_window && s_request == request_id && fields[0] == '1') return;
  CardState was = s_state;
  char state[4];
  const char *p = prv_field(fields, state, sizeof(state));
  p = prv_field(p, s_kind, sizeof(s_kind));
  p = prv_field(p, s_headline, sizeof(s_headline));
  if (*p != '\n' || !same) p = prv_field(p, s_title, sizeof(s_title));
  else p++;  // taken back: the words stay up, so it's clear what went
  p = prv_field(p, s_when, sizeof(s_when));
  prv_field(p, s_where, sizeof(s_where));
  if (trouble && trouble[0]) snprintf(s_where, sizeof(s_where), "%s", trouble);
  s_state = (CardState)(state[0] - '0');
  s_request = request_id;
  s_deadline = 0;
  s_local = 0;
  s_can_undo = s_state != CardFailed && !prv_is("undone") && !prv_is("done") && s_title[0] && !prv_is("moved");
  if (same && was == s_state) {
    layer_mark_dirty(s_panel);
    return;
  }
  prv_push(same ? s_quick : quick);
}

bool card_showing(int32_t request_id) {
  return s_window && s_request == request_id;
}

// Something the watch did by itself, or a failure it noticed.
void card_say(bool ok, const char *kind, const char *headline, const char *title, const char *where, bool quick) {
  s_state = ok ? CardSaved : CardFailed;
  snprintf(s_kind, sizeof(s_kind), "%s", kind);
  snprintf(s_headline, sizeof(s_headline), "%s", headline);
  snprintf(s_title, sizeof(s_title), "%s", title ? title : "");
  s_when[0] = '\0';
  snprintf(s_where, sizeof(s_where), "%s", where ? where : "");
  s_request = 0;
  s_deadline = 0;
  s_local = 0;
  s_can_undo = false;
  prv_push(quick);
}

// A timer (which counts down on the card), an alarm or a reminder just set here.
void card_clock(ClockKind kind, time_t when, const char *label, bool quick) {
  s_state = CardSaved;
  snprintf(s_kind, sizeof(s_kind), "%s", kind == ClockKindTimer ? "timer" : kind == ClockKindAlarm ? "alarm" : "reminder");
  snprintf(s_headline, sizeof(s_headline), "%s", kind == ClockKindTimer ? "Timer going" : kind == ClockKindAlarm ? "Alarm set" : "Reminder set");
  snprintf(s_title, sizeof(s_title), "%s", label ? label : "");
  s_when[0] = '\0';
  if (kind == ClockKindTimer) {
    s_deadline = when;
  } else {
    s_deadline = 0;
    char at[32];
    clock_format_time(when, true, at, sizeof(at));
    // An alarm with no name is all about its time.
    if (s_title[0]) snprintf(s_when, sizeof(s_when), "%s", at);
    else snprintf(s_title, sizeof(s_title), "%s", at);
  }
  s_where[0] = '\0';
  s_request = 0;
  s_local = kind;
  s_local_when = when;
  s_can_undo = true;
  prv_push(quick);
}
