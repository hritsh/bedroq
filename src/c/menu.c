// The Down menu. Each row is a line in the table: its icon, what it opens, and a few live words.
#include "app.h"

static Window *s_window;
static StatusBarLayer *s_status;
static MenuLayer *s_menu;

typedef struct {
  const char *title;
  uint32_t icon;
  void (*go)(void);
  const char *(*words)(char *buf, size_t size);  // the line under it; NULL for `about`
  const char *about;
} Row;

static const char *prv_clocks(ClockKind kind, char *buf, size_t size) {
  int count = 0;
  const ClockItem *next = NULL;
  for (int i = 0; i < clock_count(); i++) {
    if (clock_get(i)->kind != kind) continue;
    if (!count++) next = clock_get(i);
  }
  if (!count) return NULL;
  char at[24];
  clock_format_time(next->when, true, at, sizeof(at));
  if (count > 1) snprintf(buf, size, "%d set, next %s", count, at);
  else snprintf(buf, size, "%s", at);
  return buf;
}

static const char *prv_reminders(char *buf, size_t size) { return prv_clocks(ClockKindReminder, buf, size); }
static const char *prv_timers(char *buf, size_t size) { return prv_clocks(ClockKindTimer, buf, size); }
static const char *prv_alarms(char *buf, size_t size) { return prv_clocks(ClockKindAlarm, buf, size); }
static const char *prv_notes(char *buf, size_t size) {
  if (!notes_count()) return NULL;
  snprintf(buf, size, "%d on the watch", notes_count());
  return buf;
}
static const char *prv_reasoning(char *buf, size_t size) { return settings_reasoning_name(); }
static const char *prv_confirm(char *buf, size_t size) { return settings_confirm() ? "On (ask first)" : "Off"; }

static void prv_open_reminders(void) { clock_list_push(ClockKindReminder); }
static void prv_open_timers(void) { clock_list_push(ClockKindTimer); }
static void prv_open_alarms(void) { clock_list_push(ClockKindAlarm); }
static void prv_flip_reasoning(void) { settings_cycle_reasoning(); menu_layer_reload_data(s_menu); }
static void prv_flip_confirm(void) { settings_toggle_confirm(); menu_layer_reload_data(s_menu); }

static const Row ROWS[] = {
  { "Tasks", RESOURCE_ID_MENU_TASKS, tasks_window_push, NULL, "From your Mac" },
  { "Chats", RESOURCE_ID_MENU_CHATS, threads_list_push, NULL, "Hermes threads" },
  { "Ramble", RESOURCE_ID_MENU_NOTES, ramble_window_push, NULL, "Long note" },
  { "Voice note", RESOURCE_ID_MENU_VOICE, voice_note_window_push, NULL, "Audio to Discord" },
  { "Notes", RESOURCE_ID_MENU_NOTES, notes_list_push, prv_notes, NULL },
  { "Reminders", RESOURCE_ID_MENU_REMINDERS, prv_open_reminders, prv_reminders, NULL },
  { "Timers", RESOURCE_ID_MENU_TIMERS, prv_open_timers, prv_timers, NULL },
  { "Alarms", RESOURCE_ID_MENU_ALARMS, prv_open_alarms, prv_alarms, NULL },
  { "Limits", RESOURCE_ID_MENU_LIMITS, limits_window_push, NULL, "Claude & Codex" },
  { "Reasoning", RESOURCE_ID_MENU_REASONING, prv_flip_reasoning, prv_reasoning, NULL },
  { "Confirm voice", RESOURCE_ID_MENU_CONFIRM, prv_flip_confirm, prv_confirm, NULL },
};
#define ROW_COUNT ((int)ARRAY_LENGTH(ROWS))
static GBitmap *s_icons[ARRAY_LENGTH(ROWS)];

static uint16_t prv_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return ROW_COUNT;
}

static void prv_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *data) {
  const Row *row = &ROWS[index->row];
  char buf[40];
  GBitmap *icon = s_icons[index->row];
#if !defined(PBL_COLOR)
  // The chosen row is white here, and so are the icons.
  if (menu_cell_layer_is_highlighted(cell)) icon = NULL;
#endif
  menu_cell_basic_draw(ctx, cell, row->title, row->words ? row->words(buf, sizeof(buf)) : row->about, icon);
}

// Up from the top goes to the bottom, and the other way round.
static void prv_move(bool up) {
  int row = menu_layer_get_selected_index(s_menu).row;
  if (up && row == 0) menu_layer_set_selected_index(s_menu, MenuIndex(0, ROW_COUNT - 1), MenuRowAlignBottom, true);
  else if (!up && row >= ROW_COUNT - 1) menu_layer_set_selected_index(s_menu, MenuIndex(0, 0), MenuRowAlignTop, true);
  else menu_layer_set_selected_next(s_menu, up, MenuRowAlignCenter, true);
}

static void prv_up(ClickRecognizerRef rec, void *ctx) { prv_move(true); }
static void prv_down(ClickRecognizerRef rec, void *ctx) { prv_move(false); }
static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) { ROWS[index->row].go(); }
static void prv_select_click(ClickRecognizerRef rec, void *ctx) { ROWS[menu_layer_get_selected_index(s_menu).row].go(); }

static void prv_click_config(void *ctx) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 100, prv_up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 100, prv_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select_click);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, LIST_BG);
  for (int i = 0; i < ROW_COUNT; i++) s_icons[i] = gbitmap_create_with_resource(ROWS[i].icon);

  s_status = status_bar_layer_create();
  status_bar_layer_set_colors(s_status, LIST_BG, LIST_FG);
  status_bar_layer_set_separator_mode(s_status, StatusBarLayerSeparatorModeDotted);
  layer_add_child(root, status_bar_layer_get_layer(s_status));

  s_menu = menu_layer_create(GRect(0, STATUS_BAR_LAYER_HEIGHT, bounds.size.w, bounds.size.h - STATUS_BAR_LAYER_HEIGHT));
  menu_layer_set_callbacks(s_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows = prv_rows,
    .draw_row = prv_draw_row,
    .select_click = prv_select,
  });
  menu_layer_set_normal_colors(s_menu, LIST_BG, LIST_FG);
  menu_layer_set_highlight_colors(s_menu, LIST_HIGHLIGHT, LIST_HIGHLIGHT_FG);
  window_set_click_config_provider(window, prv_click_config);
  layer_add_child(root, menu_layer_get_layer(s_menu));
}

static void prv_appear(Window *window) {
  // The words change when something rings or is deleted from a list.
  if (s_menu) menu_layer_reload_data(s_menu);
}

static void prv_unload(Window *window) {
  menu_layer_destroy(s_menu);
  status_bar_layer_destroy(s_status);
  for (int i = 0; i < ROW_COUNT; i++) {
    gbitmap_destroy(s_icons[i]);
    s_icons[i] = NULL;
  }
  s_menu = NULL;
  s_status = NULL;
  window_destroy(s_window);
  s_window = NULL;
}

void menu_window_push(void) {
  if (s_window) return;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .appear = prv_appear,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}
