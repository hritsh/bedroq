// Bedroq: World Time screen. Shows the requested city on top, your local time on the bottom,
// GMT offsets for both, and a 24-hour day/night timeline graphic in the middle with colored
// pins for each clock and a bold time-diff pill (-10h, -3h, +5h 30m, Same time).
#include "app.h"

#define WT_CITY_LEN 24
#define WT_TIME_LEN 14
#define WT_GMT_LEN 12
#define WT_DAY_LEN 14
#define WT_DIFF_LEN 16

typedef struct {
  char target_city[WT_CITY_LEN];
  char target_time[WT_TIME_LEN];
  char target_gmt[WT_GMT_LEN];
  char target_day[WT_DAY_LEN];
  int target_mins;  // 0..1439
  char local_city[WT_CITY_LEN];
  char local_time[WT_TIME_LEN];
  char local_gmt[WT_GMT_LEN];
  char local_day[WT_DAY_LEN];
  int local_mins;   // 0..1439
  char diff_label[WT_DIFF_LEN];
} WorldTimeData;

static Window *s_window;
static Layer *s_canvas;
static WorldTimeData s_data;

static const char *prv_next_field(const char *p, const char *end, char *out, size_t out_sz) {
  const char *tab = memchr(p, '\t', end - p);
  const char *stop = tab ? tab : end;
  size_t n = (size_t)(stop - p);
  if (n >= out_sz) n = out_sz - 1;
  memcpy(out, p, n);
  out[n] = '\0';
  return tab ? tab + 1 : end;
}

static void prv_parse(const char *payload) {
  memset(&s_data, 0, sizeof(s_data));
  const char *p = payload ? payload : "";
  const char *end = p + strlen(p);
  char tm_str[8], lm_str[8];
  p = prv_next_field(p, end, s_data.target_city, sizeof(s_data.target_city));
  p = prv_next_field(p, end, s_data.target_time, sizeof(s_data.target_time));
  p = prv_next_field(p, end, s_data.target_gmt, sizeof(s_data.target_gmt));
  p = prv_next_field(p, end, s_data.target_day, sizeof(s_data.target_day));
  p = prv_next_field(p, end, tm_str, sizeof(tm_str));
  p = prv_next_field(p, end, s_data.local_city, sizeof(s_data.local_city));
  p = prv_next_field(p, end, s_data.local_time, sizeof(s_data.local_time));
  p = prv_next_field(p, end, s_data.local_gmt, sizeof(s_data.local_gmt));
  p = prv_next_field(p, end, s_data.local_day, sizeof(s_data.local_day));
  p = prv_next_field(p, end, lm_str, sizeof(lm_str));
  prv_next_field(p, end, s_data.diff_label, sizeof(s_data.diff_label));
  s_data.target_mins = atoi(tm_str);
  s_data.local_mins = atoi(lm_str);
  if (s_data.target_mins < 0) s_data.target_mins = 0;
  if (s_data.target_mins > 1439) s_data.target_mins = 1439;
  if (s_data.local_mins < 0) s_data.local_mins = 0;
  if (s_data.local_mins > 1439) s_data.local_mins = 1439;
}

static void prv_draw_card(GContext *ctx, int y, int pad, int w, bool wide,
                          const char *city, const char *gmt, const char *time_str,
                          const char *day_str, GColor accent, bool day_highlight) {
  GFont city_font = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont gmt_font = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GFont time_font = fonts_get_system_font(wide ? FONT_KEY_GOTHIC_28_BOLD : FONT_KEY_GOTHIC_24_BOLD);
  GFont day_font = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);

  int gmt_w = 56;
  graphics_context_set_text_color(ctx, accent);
  graphics_draw_text(ctx, city, city_font, GRect(pad, y - 3, w - gmt_w, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  graphics_draw_text(ctx, gmt, gmt_font, GRect(pad + w - gmt_w, y, gmt_w, 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);

  int time_y = y + (wide ? 19 : 16);
  int day_w = wide ? 62 : 48;
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, time_str, time_font, GRect(pad, time_y - 4, w - day_w + 4, wide ? 34 : 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  graphics_context_set_text_color(ctx, day_highlight ? PBL_IF_COLOR_ELSE(GColorChromeYellow, GColorWhite)
                                                     : PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  graphics_draw_text(ctx, day_str, day_font, GRect(pad + w - day_w, time_y + (wide ? 8 : 5), day_w, 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
}

static void prv_canvas_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  bool wide = b.size.w >= 200;
  int pad = PBL_IF_ROUND_ELSE(22, wide ? 10 : 6);
  int w = b.size.w - 2 * pad;

  GColor target_col = PBL_IF_COLOR_ELSE(GColorCyan, GColorWhite);
  GColor local_col = PBL_IF_COLOR_ELSE(GColorChromeYellow, GColorWhite);

  // Top section: requested city
  int top_y = PBL_IF_ROUND_ELSE(20, wide ? 10 : 4);
  bool diff_day = strchr(s_data.target_day, 'd') != NULL;
  prv_draw_card(ctx, top_y, pad, w, wide, s_data.target_city, s_data.target_gmt,
                s_data.target_time, s_data.target_day, target_col, diff_day);

  // Center graphic: diff pill + 24h day/night timeline with pins for both cities
  int mid_y = b.size.h / 2 - (wide ? 24 : 16);
  int pill_w = wide ? 92 : 76;
  int pill_h = wide ? 22 : 18;
  int pill_x = (b.size.w - pill_w) / 2;

  // Subtle horizontal rule behind pill
  graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorWhite));
  graphics_fill_rect(ctx, GRect(pad, mid_y + pill_h / 2, w, 1), 0, GCornerNone);

  // Diff pill badge
  GRect pill = GRect(pill_x, mid_y, pill_w, pill_h);
#if defined(PBL_COLOR)
  graphics_context_set_fill_color(ctx, GColorDarkCandyAppleRed);
  graphics_fill_rect(ctx, pill, 6, GCornersAll);
#else
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, pill, 5, GCornersAll);
  graphics_context_set_stroke_color(ctx, GColorWhite);
  graphics_draw_round_rect(ctx, pill, 5);
#endif
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, s_data.diff_label,
                     fonts_get_system_font(wide ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_14_BOLD),
                     GRect(pill_x, mid_y - (wide ? 2 : 1), pill_w, pill_h + 2),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  // 24-hour day/night bar (00:00 -> 24:00)
  int bar_y = mid_y + pill_h + (wide ? 14 : 9);
  int bar_h = wide ? 10 : 8;
  int day_x = pad + (w * 6) / 24;    // 06:00
  int eve_x = pad + (w * 20) / 24;   // 20:00

#if defined(PBL_COLOR)
  // Night base (00-24)
  graphics_context_set_fill_color(ctx, GColorDarkGray);
  graphics_fill_rect(ctx, GRect(pad, bar_y, w, bar_h), 3, GCornersAll);
  // Daytime band (06-20)
  graphics_context_set_fill_color(ctx, GColorLightGray);
  graphics_fill_rect(ctx, GRect(day_x, bar_y, eve_x - day_x, bar_h), 0, GCornerNone);
#else
  graphics_context_set_stroke_color(ctx, GColorWhite);
  graphics_draw_round_rect(ctx, GRect(pad, bar_y, w, bar_h), 2);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(day_x, bar_y + 2, eve_x - day_x, bar_h - 4), 0, GCornerNone);
#endif

  // Hour guide ticks at 6a, 12p, 6p
  int noon_x = pad + w / 2;
  int sixp_x = pad + (w * 18) / 24;
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(day_x, bar_y, 1, bar_h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(noon_x, bar_y, 1, bar_h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(sixp_x, bar_y, 1, bar_h), 0, GCornerNone);

  // Target pin (Cyan, pointing up toward target city) & Local pin (Orange, pointing down toward local city)
  int tx = pad + (w * s_data.target_mins) / 1440;
  int lx = pad + (w * s_data.local_mins) / 1440;
  if (tx < pad + 2) tx = pad + 2;
  if (tx > pad + w - 3) tx = pad + w - 3;
  if (lx < pad + 2) lx = pad + 2;
  if (lx > pad + w - 3) lx = pad + w - 3;

  // Target pin (extends upward)
  graphics_context_set_fill_color(ctx, target_col);
  graphics_fill_rect(ctx, GRect(tx - 1, bar_y - 6, 3, bar_h + 6), 1, GCornersAll);
  graphics_fill_circle(ctx, GPoint(tx, bar_y - 6), 3);

  // Local pin (extends downward)
  graphics_context_set_fill_color(ctx, local_col);
  graphics_fill_rect(ctx, GRect(lx - 1, bar_y, 3, bar_h + 6), 1, GCornersAll);
  graphics_fill_circle(ctx, GPoint(lx, bar_y + bar_h + 6), 3);

  // Compact hour labels under bar on wide screens
  if (wide) {
    int lbl_y = bar_y + bar_h + 9;
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    GFont sm = fonts_get_system_font(FONT_KEY_GOTHIC_14);
    graphics_draw_text(ctx, "6a", sm, GRect(day_x - 10, lbl_y, 20, 14), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_draw_text(ctx, "12p", sm, GRect(noon_x - 14, lbl_y, 28, 14), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_draw_text(ctx, "6p", sm, GRect(sixp_x - 10, lbl_y, 20, 14), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  }

  // Bottom section: your local time
  int bot_y = b.size.h - PBL_IF_ROUND_ELSE(66, wide ? 56 : 48);
  prv_draw_card(ctx, bot_y, pad, w, wide, s_data.local_city, s_data.local_gmt,
                s_data.local_time, s_data.local_day, local_col, false);
}

static void prv_select(ClickRecognizerRef rec, void *ctx) {
  window_stack_remove(s_window, true);
  home_talk();
}

static void prv_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, GColorBlack);
  window_set_click_config_provider(window, prv_click_config);

  s_canvas = layer_create(bounds);
  layer_set_update_proc(s_canvas, prv_canvas_update);
  layer_add_child(root, s_canvas);
}

static void prv_unload(Window *window) {
  layer_destroy(s_canvas);
  s_canvas = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

void worldtime_window_push(const char *payload) {
  prv_parse(payload);
  if (s_window) {
    if (s_canvas) layer_mark_dirty(s_canvas);
    return;
  }
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}
