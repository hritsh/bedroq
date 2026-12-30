// Bedroq: the notes you've saved, kept on the watch so they can be read without the phone.
// The phone sends NOTE_SAVED after a note goes out (or waits in the offline queue). The newest
// NOTES_MAX are kept, NOTES_TEXT_LEN - 1 characters each; the whole note is in the Obsidian inbox.
// Select reads one; a long press deletes it.
#include "app.h"

#define PERSIST_KEY_NOTES_BASE 300 // 300 .. 300 + NOTES_MAX - 1, newest first
#define NOTES_MAX 8
#define NOTES_TEXT_LEN 160

typedef struct {
  int32_t when;
  char text[NOTES_TEXT_LEN];
} Note;

static Note *s_notes;  // read from storage while the list is open or changing
static int s_count;

static Window *s_window;
static StatusBarLayer *s_status;
static MenuLayer *s_menu;
static TextLayer *s_empty;
static int s_delete_index = -1;

static void prv_show_state(void);

static void prv_save(void) {
  for (int i = 0; i < NOTES_MAX; i++) {
    if (i < s_count) persist_write_data(PERSIST_KEY_NOTES_BASE + i, &s_notes[i], sizeof(Note));
    else if (persist_exists(PERSIST_KEY_NOTES_BASE + i)) persist_delete(PERSIST_KEY_NOTES_BASE + i);
  }
}

static bool prv_read(void) {
  if (s_notes) return true;
  s_notes = calloc(NOTES_MAX, sizeof(Note));
  if (!s_notes) return false;
  for (int i = 0; i < s_count; i++) {
    persist_read_data(PERSIST_KEY_NOTES_BASE + i, &s_notes[i], sizeof(Note));
    s_notes[i].text[NOTES_TEXT_LEN - 1] = '\0';
  }
  return true;
}

static void prv_forget(void) {
  free(s_notes);
  s_notes = NULL;
}

void notes_init(void) {
  s_count = 0;
  while (s_count < NOTES_MAX && persist_get_size(PERSIST_KEY_NOTES_BASE + s_count) == (int)sizeof(Note)) s_count++;
}

int notes_count(void) {
  return s_count;
}

void notes_add(const char *text) {
  if (!text || !text[0] || !prv_read()) return;
  if (s_count == NOTES_MAX) s_count--;
  memmove(&s_notes[1], &s_notes[0], sizeof(Note) * s_count);
  memset(&s_notes[0], 0, sizeof(Note));
  s_notes[0].when = (int32_t)time(NULL);
  strncpy(s_notes[0].text, text, NOTES_TEXT_LEN - 1);
  s_count++;
  prv_save();
  if (s_window) prv_show_state();
  else prv_forget();
}

static void prv_remove(int index) {
  if (index < 0 || index >= s_count) return;
  memmove(&s_notes[index], &s_notes[index + 1], sizeof(Note) * (s_count - index - 1));
  s_count--;
  prv_save();
}

// "9:41 AM", "Yesterday", "Mon", "Dec 3": short enough for a subtitle.
static void prv_when(time_t when, char *buf, size_t size) {
  time_t now = time(NULL);
  struct tm today = *localtime(&now);
  struct tm then = *localtime(&when);
  if (then.tm_year == today.tm_year && then.tm_yday == today.tm_yday) {
    strftime(buf, size, clock_is_24h_style() ? "%H:%M" : "%l:%M %p", &then);
  } else if (then.tm_year == today.tm_year && today.tm_yday - then.tm_yday == 1) {
    snprintf(buf, size, "Yesterday");
  } else if (now - when < 6 * 24 * 3600) {
    strftime(buf, size, "%A", &then);
  } else {
    strftime(buf, size, "%b %e", &then);
  }
}

// ------------------------------------------------------------ list

static uint16_t prv_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return s_count;
}

static void prv_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *data) {
  const Note *note = &s_notes[index->row];
  char when[20];
  prv_when(note->when, when, sizeof(when));
  menu_cell_basic_draw(ctx, cell, note->text, when, NULL);
}

static void prv_show_state(void) {
  bool empty = s_count == 0;
  layer_set_hidden(menu_layer_get_layer(s_menu), empty);
  layer_set_hidden(text_layer_get_layer(s_empty), !empty);
  menu_layer_reload_data(s_menu);
}

static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (index->row >= s_count) return;
  static char headline[24];
  prv_when(s_notes[index->row].when, headline, sizeof(headline));
  reply_window_push(headline, s_notes[index->row].text);
}

static void prv_delete(ActionMenu *menu, const ActionMenuItem *item, void *ctx) {
  prv_remove(s_delete_index);
  vibes_short_pulse();
  s_delete_index = -1;
}

static void prv_action_closed(ActionMenu *menu, const ActionMenuItem *performed, void *ctx) {
  action_menu_hierarchy_destroy(action_menu_get_root_level(menu), NULL, NULL);
  if (s_window) prv_show_state();
}

static void prv_long_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (index->row >= s_count) return;
  s_delete_index = index->row;
  ActionMenuLevel *level = action_menu_level_create(1);
  action_menu_level_add_action(level, "Delete", prv_delete, NULL);
  ActionMenuConfig config = (ActionMenuConfig){
    .root_level = level,
    .colors = {
      .background = PBL_IF_COLOR_ELSE(theme_bg(), GColorBlack),
      .foreground = PBL_IF_COLOR_ELSE(theme_text(), GColorWhite),
    },
    .align = ActionMenuAlignCenter,
    .did_close = prv_action_closed,
  };
  action_menu_open(&config);
}

// ------------------------------------------------------------ window

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, LIST_BG);

  s_status = status_bar_layer_create();
  status_bar_layer_set_colors(s_status, LIST_BG, LIST_FG);
  status_bar_layer_set_separator_mode(s_status, StatusBarLayerSeparatorModeDotted);
  layer_add_child(root, status_bar_layer_get_layer(s_status));

  GRect list = GRect(0, STATUS_BAR_LAYER_HEIGHT, bounds.size.w, bounds.size.h - STATUS_BAR_LAYER_HEIGHT);
  s_menu = menu_layer_create(list);
  menu_layer_set_callbacks(s_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows = prv_rows,
    .draw_row = prv_draw_row,
    .select_click = prv_select,
    .select_long_click = prv_long_select,
  });
  menu_layer_set_normal_colors(s_menu, LIST_BG, LIST_FG);
  menu_layer_set_highlight_colors(s_menu, LIST_HIGHLIGHT, LIST_HIGHLIGHT_FG);
  menu_layer_set_click_config_onto_window(s_menu, window);
  layer_add_child(root, menu_layer_get_layer(s_menu));

  s_empty = text_layer_create(GRect(10, list.origin.y + list.size.h / 2 - 40, bounds.size.w - 20, 80));
  text_layer_set_text(s_empty, "No notes yet.\nSay \"take a note...\"");
  text_layer_set_font(s_empty, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text_alignment(s_empty, GTextAlignmentCenter);
  text_layer_set_text_color(s_empty, LIST_FG);
  text_layer_set_background_color(s_empty, GColorClear);
  layer_add_child(root, text_layer_get_layer(s_empty));
  prv_show_state();
}

static void prv_unload(Window *window) {
  text_layer_destroy(s_empty);
  menu_layer_destroy(s_menu);
  status_bar_layer_destroy(s_status);
  s_empty = NULL;
  s_menu = NULL;
  s_status = NULL;
  window_destroy(s_window);
  s_window = NULL;
  prv_forget();
}

void notes_list_push(void) {
  if (s_window || !prv_read()) return;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_load,
    .unload = prv_unload,
  });
  window_stack_push(s_window, true);
}
