// Bedroq: Limits, a SketchyBar-style graphical view of AI usage quotas (Claude, Codex, OpenRouter).
// The phone pulls a live JSON snapshot directly (no AI call), recalculates exact reset countdowns
// and even-pace markers, and sends compact lines. Up/Down (or touch swipe) scrolls; Select refreshes.
#include "app.h"

#define LIMITS_MAX_ITEMS 12
#define NAME_LEN 20
#define RESET_LEN 14
#define NOTE_LEN 48

typedef struct {
  bool header;     // true: provider title; false: bar row
  char color;      // 'o' orange (Claude), 'c' cyan (Codex), 'g' green (OpenRouter), 'w' white
  char label[NAME_LEN];
  int left;        // 0..100 % remaining
  int pace;        // 0..100 % of window time remaining, or -1 for none
  char reset[RESET_LEN];
} LimitItem;

static Window *s_window;
static StatusBarLayer *s_status;
static ScrollLayer *s_scroll;
static Layer *s_page;
static LimitItem s_items[LIMITS_MAX_ITEMS];
static int s_count;
static bool s_loading;
static char s_footer[NOTE_LEN];
static char s_note[NOTE_LEN];

static GColor prv_color(char code) {
#if defined(PBL_COLOR)
  switch (code) {
    case 'o': return GColorChromeYellow;
    case 'c': return GColorCyan;
    case 'g': return GColorMintGreen;
    default:  return GColorWhite;
  }
#else
  return GColorWhite;
#endif
}

static int prv_content_h(void) {
  if (!s_count) return 100;
  int y = PBL_IF_ROUND_ELSE(12, 6);
  for (int i = 0; i < s_count; i++) {
    y += s_items[i].header ? (i == 0 ? 22 : 28) : 34;
  }
  return y + 28 + PBL_IF_ROUND_ELSE(24, 6);
}

static void prv_relayout(void) {
  if (!s_window || !s_scroll || !s_page) return;
  GRect view = layer_get_bounds(scroll_layer_get_layer(s_scroll));
  int h = prv_content_h();
  if (h < view.size.h) h = view.size.h;
  layer_set_frame(s_page, GRect(0, 0, view.size.w, h));
  scroll_layer_set_content_size(s_scroll, GSize(view.size.w, h));
  layer_mark_dirty(s_page);
}

static void prv_page_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int pad = PBL_IF_ROUND_ELSE(22, 8);
  int w = b.size.w - 2 * pad;

  if (!s_count) {
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, s_loading ? "Loading limits..." : s_note,
                       fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(pad, 24, w, 64), GTextOverflowModeWordWrap,
                       GTextAlignmentCenter, NULL);
    return;
  }

  int y = PBL_IF_ROUND_ELSE(12, 6);
  for (int i = 0; i < s_count; i++) {
    LimitItem *it = &s_items[i];
    GColor ink = prv_color(it->color);
    if (it->header) {
      if (i > 0) y += 6;
      graphics_context_set_text_color(ctx, ink);
      graphics_draw_text(ctx, it->label, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                         GRect(pad, y - 3, w, 22), GTextOverflowModeTrailingEllipsis,
                         GTextAlignmentLeft, NULL);
      y += 22;
      continue;
    }

    // Top row: window label (left), % left (accent, middle/right), reset countdown (right)
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    graphics_draw_text(ctx, it->label, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                       GRect(pad, y - 2, w / 2, 16), GTextOverflowModeTrailingEllipsis,
                       GTextAlignmentLeft, NULL);

    char pct[8];
    snprintf(pct, sizeof(pct), "%d%%", it->left);
    int pct_w = 34;
    int rst_w = it->reset[0] ? 52 : 0;
    graphics_context_set_text_color(ctx, ink);
    graphics_draw_text(ctx, pct, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                       GRect(pad + w - rst_w - pct_w, y - 2, pct_w, 16),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);

    if (it->reset[0]) {
      graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
      graphics_draw_text(ctx, it->reset, fonts_get_system_font(FONT_KEY_GOTHIC_14),
                         GRect(pad + w - rst_w, y - 2, rst_w, 16),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
    }

    // Progress bar: filled with what's left + vertical white tick at even pace
    int by = y + 17;
    int bh = 8;
    int fw = (w * it->left) / 100;
    if (it->left > 0 && fw < 3) fw = 3;
    if (fw > w) fw = w;

#if defined(PBL_COLOR)
    graphics_context_set_fill_color(ctx, GColorDarkGray);
    graphics_fill_rect(ctx, GRect(pad, by, w, bh), 3, GCornersAll);
    if (fw > 0) {
      graphics_context_set_fill_color(ctx, ink);
      graphics_fill_rect(ctx, GRect(pad, by, fw, bh), 3, GCornersAll);
    }
    if (it->pace >= 0 && it->pace <= 100) {
      int tx = pad + (w * it->pace) / 100;
      if (tx < pad + 1) tx = pad + 1;
      if (tx > pad + w - 2) tx = pad + w - 2;
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(tx - 1, by - 3, 2, bh + 6), 1, GCornersAll);
    }
#else
    graphics_context_set_stroke_color(ctx, GColorWhite);
    graphics_draw_round_rect(ctx, GRect(pad, by, w, bh), 2);
    if (fw > 2) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(pad + 1, by + 1, fw - 2, bh - 2), 1, GCornersAll);
    }
    if (it->pace >= 0 && it->pace <= 100) {
      int tx = pad + (w * it->pace) / 100;
      if (tx < pad + 1) tx = pad + 1;
      if (tx > pad + w - 2) tx = pad + w - 2;
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(tx - 1, by - 3, 2, 3), 0, GCornerNone);
      graphics_fill_rect(ctx, GRect(tx - 1, by + bh, 2, 3), 0, GCornerNone);
      graphics_context_set_fill_color(ctx, GColorBlack);
      graphics_fill_rect(ctx, GRect(tx - 1, by + 1, 2, bh - 2), 0, GCornerNone);
    }
#endif
    y += 34;
  }

  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  const char *foot = s_loading ? "Refreshing..." : (s_footer[0] ? s_footer : "Select: refresh");
  graphics_draw_text(ctx, foot, fonts_get_system_font(FONT_KEY_GOTHIC_14),
                     GRect(pad, y + 4, w, 18), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
}

static void prv_select(ClickRecognizerRef rec, void *ctx) {
  if (s_loading) return;
  s_loading = true;
  if (!comm_request_limits(true)) {
    s_loading = false;
    snprintf(s_footer, sizeof(s_footer), "Phone unreachable");
  }
  if (s_page) layer_mark_dirty(s_page);
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, GColorBlack);

  s_status = status_bar_layer_create();
  status_bar_layer_set_colors(s_status, GColorBlack, GColorWhite);
  status_bar_layer_set_separator_mode(s_status, StatusBarLayerSeparatorModeDotted);
  layer_add_child(root, status_bar_layer_get_layer(s_status));

  s_scroll = scroll_layer_create(GRect(0, STATUS_BAR_LAYER_HEIGHT, bounds.size.w,
                                       bounds.size.h - STATUS_BAR_LAYER_HEIGHT));
  scroll_layer_set_shadow_hidden(s_scroll, true);
  scroll_layer_set_click_config_onto_window(s_scroll, window);
  scroll_layer_set_callbacks(s_scroll, (ScrollLayerCallbacks){ .click_config_provider = prv_click_config });

  s_page = layer_create(GRect(0, 0, bounds.size.w, bounds.size.h - STATUS_BAR_LAYER_HEIGHT));
  layer_set_update_proc(s_page, prv_page_update);
  scroll_layer_add_child(s_scroll, s_page);
  layer_add_child(root, scroll_layer_get_layer(s_scroll));

  prv_relayout();
}

static void prv_unload(Window *window) {
  layer_destroy(s_page);
  scroll_layer_destroy(s_scroll);
  status_bar_layer_destroy(s_status);
  s_page = NULL;
  s_scroll = NULL;
  s_status = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

void limits_window_push(void) {
  if (s_window) return;
  s_loading = true;
  snprintf(s_note, sizeof(s_note), "Loading limits...");
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
  if (!comm_request_limits(false)) {
    s_loading = false;
    snprintf(s_note, sizeof(s_note), "Couldn't reach the phone. Select to retry.");
    if (s_page) layer_mark_dirty(s_page);
  }
}

static const char *prv_next_field(const char *p, const char *end, char *out, size_t out_sz) {
  const char *tab = memchr(p, '\t', end - p);
  const char *stop = tab ? tab : end;
  size_t n = (size_t)(stop - p);
  if (n >= out_sz) n = out_sz - 1;
  memcpy(out, p, n);
  out[n] = '\0';
  return tab ? tab + 1 : end;
}

void limits_set(const char *text) {
  s_loading = false;
  s_footer[0] = '\0';
  if (text && text[0] == '!') {
    if (!s_count) snprintf(s_note, sizeof(s_note), "%s", text + 1);
    else snprintf(s_footer, sizeof(s_footer), "%s", text + 1);
    prv_relayout();
    return;
  }
  s_count = 0;
  snprintf(s_note, sizeof(s_note), "No limits yet. Select to refresh.");
  const char *p = text ? text : "";
  while (*p && s_count < LIMITS_MAX_ITEMS) {
    const char *end = strchr(p, '\n');
    if (!end) end = p + strlen(p);
    if (end > p) {
      char kind[4];
      const char *q = prv_next_field(p, end, kind, sizeof(kind));
      if (kind[0] == 'P') {
        char col[4], name[NAME_LEN];
        q = prv_next_field(q, end, col, sizeof(col));
        prv_next_field(q, end, name, sizeof(name));
        LimitItem *it = &s_items[s_count++];
        it->header = true;
        it->color = col[0] ? col[0] : 'w';
        snprintf(it->label, sizeof(it->label), "%s", name);
        it->left = 0;
        it->pace = -1;
        it->reset[0] = '\0';
      } else if (kind[0] == 'W') {
        char col[4], lbl[NAME_LEN], lstr[8], pstr[8], rstr[RESET_LEN];
        q = prv_next_field(q, end, col, sizeof(col));
        q = prv_next_field(q, end, lbl, sizeof(lbl));
        q = prv_next_field(q, end, lstr, sizeof(lstr));
        q = prv_next_field(q, end, pstr, sizeof(pstr));
        prv_next_field(q, end, rstr, sizeof(rstr));
        LimitItem *it = &s_items[s_count++];
        it->header = false;
        it->color = col[0] ? col[0] : 'w';
        snprintf(it->label, sizeof(it->label), "%s", lbl);
        it->left = atoi(lstr);
        if (it->left < 0) it->left = 0;
        if (it->left > 100) it->left = 100;
        it->pace = pstr[0] && pstr[0] != '-' ? atoi(pstr) : -1;
        snprintf(it->reset, sizeof(it->reset), "%s", rstr);
      } else if (kind[0] == 'A') {
        prv_next_field(q, end, s_footer, sizeof(s_footer));
      }
    }
    p = *end ? end + 1 : end;
  }
  prv_relayout();
}
