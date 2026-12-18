// Bedroq: Chats, the recent Hermes conversations. The phone reads them from Discord (the threads
// under #watch) and sends titles; Select opens one on the chat screen with its history, and
// follow-ups go into that thread.
#include "app.h"

#define THREADS_MAX 12
#define TITLE_LEN 48
#define WHEN_LEN 16

static Window *s_window;
static StatusBarLayer *s_status;
static MenuLayer *s_menu;
static char s_titles[THREADS_MAX][TITLE_LEN];
static char s_whens[THREADS_MAX][WHEN_LEN];
static int s_count;
static bool s_loading;
static char s_note[48];

static uint16_t prv_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return s_count ? s_count : 1;
}

static int16_t prv_row_h(MenuLayer *menu, MenuIndex *index, void *ctx) {
  return s_count ? PBL_IF_ROUND_ELSE(60, 52) : 80;
}

static void prv_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *data) {
  GRect b = layer_get_bounds(cell);
  if (!s_count) {
    graphics_draw_text(ctx, s_loading ? "Loading chats..." : s_note,
                       fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD), GRect(8, 6, b.size.w - 16, b.size.h - 8),
                       GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
    return;
  }
  int i = index->row;
  int inset = PBL_IF_ROUND_ELSE(18, 6);
  graphics_draw_text(ctx, s_titles[i], fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(inset, -2, b.size.w - 2 * inset, 40), GTextOverflowModeTrailingEllipsis,
                     PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft), NULL);
  graphics_draw_text(ctx, s_whens[i], fonts_get_system_font(FONT_KEY_GOTHIC_14),
                     GRect(inset, b.size.h - 20, b.size.w - 2 * inset, 18), GTextOverflowModeTrailingEllipsis,
                     PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft), NULL);
}

static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (!s_count) {
    if (!s_loading) threads_refresh();
    return;
  }
  chat_window_open_thread(index->row, s_titles[index->row]);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, LIST_BG);
  s_status = status_bar_layer_create();
  status_bar_layer_set_colors(s_status, LIST_BG, LIST_FG);
  status_bar_layer_set_separator_mode(s_status, StatusBarLayerSeparatorModeDotted);
  layer_add_child(root, status_bar_layer_get_layer(s_status));
  s_menu = menu_layer_create(GRect(0, STATUS_BAR_LAYER_HEIGHT, bounds.size.w,
                                   bounds.size.h - STATUS_BAR_LAYER_HEIGHT));
  menu_layer_set_callbacks(s_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows = prv_rows,
    .get_cell_height = prv_row_h,
    .draw_row = prv_draw_row,
    .select_click = prv_select,
  });
  menu_layer_set_normal_colors(s_menu, LIST_BG, LIST_FG);
  menu_layer_set_highlight_colors(s_menu, LIST_HIGHLIGHT, LIST_HIGHLIGHT_FG);
  menu_layer_set_click_config_onto_window(s_menu, window);
  layer_add_child(root, menu_layer_get_layer(s_menu));
}

static void prv_unload(Window *window) {
  menu_layer_destroy(s_menu);
  status_bar_layer_destroy(s_status);
  s_menu = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

void threads_refresh(void) {
  s_loading = true;
  if (!comm_request_threads()) {
    s_loading = false;
    snprintf(s_note, sizeof(s_note), "Couldn't reach the phone. Select to retry.");
  }
  if (s_menu) menu_layer_reload_data(s_menu);
}

void threads_list_push(void) {
  if (s_window) return;
  s_count = 0;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
  threads_refresh();
}

// From the phone: one chat a line, "title\twhen". Empty: none yet; a line starting "!" is a problem.
void threads_set(const char *text) {
  s_loading = false;
  s_count = 0;
  if (text && text[0] == '!') {
    snprintf(s_note, sizeof(s_note), "%s", text + 1);
  } else {
    snprintf(s_note, sizeof(s_note), "No chats yet. Ask Hermes something first.");
    const char *p = text ? text : "";
    while (*p && s_count < THREADS_MAX) {
      const char *end = strchr(p, '\n');
      if (!end) end = p + strlen(p);
      const char *tab = memchr(p, '\t', end - p);
      int tl = (tab ? tab : end) - p;
      if (tl >= TITLE_LEN) tl = TITLE_LEN - 1;
      memcpy(s_titles[s_count], p, tl);
      s_titles[s_count][tl] = 0;
      s_whens[s_count][0] = 0;
      if (tab) {
        int wl = end - tab - 1;
        if (wl >= WHEN_LEN) wl = WHEN_LEN - 1;
        memcpy(s_whens[s_count], tab + 1, wl);
        s_whens[s_count][wl] = 0;
      }
      if (tl) s_count++;
      p = *end ? end + 1 : end;
    }
  }
  if (s_menu) menu_layer_reload_data(s_menu);
}
