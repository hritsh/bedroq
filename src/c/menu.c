// The Down menu, like Bobby's but with only Alarms, Timers and Reminders, plus Bedroq's Chats and Notes.
#include "app.h"

static Window *s_window;
static StatusBarLayer *s_status;
static MenuLayer *s_menu;
#define ROWS 10
static GBitmap *s_icons[7];

static const char *const TITLES[ROWS] = {
  "Chats", "Ramble", "Voice note", "Limits", "Alarms", "Timers", "Reminders", "Notes", "Reasoning", "Confirm voice"
};
static const ClockKind KINDS[3] = { ClockKindAlarm, ClockKindTimer, ClockKindReminder };

static uint16_t prv_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return ROWS;
}

static void prv_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *data) {
  int count = 0;
  char subtitle[16];
  if (index->row == 0) {
    menu_cell_basic_draw(ctx, cell, TITLES[0], "Hermes threads", s_icons[0]);
    return;
  }
  if (index->row == 1) {
    menu_cell_basic_draw(ctx, cell, TITLES[1], "Long note (Parakeet)", s_icons[5]);
    return;
  }
  if (index->row == 2) {
    menu_cell_basic_draw(ctx, cell, TITLES[2], "Audio -> Discord", s_icons[6]);
    return;
  }
  if (index->row == 3) {
    menu_cell_basic_draw(ctx, cell, TITLES[3], "Claude & Codex", s_icons[1]);
    return;
  }
  if (index->row == 8) {
    menu_cell_basic_draw(ctx, cell, TITLES[8], settings_reasoning_name(), NULL);
    return;
  }
  if (index->row == 9) {
    menu_cell_basic_draw(ctx, cell, TITLES[9], settings_confirm() ? "On (ask first)" : "Off", NULL);
    return;
  }
  if (index->row == 7) {
    count = notes_count();
    if (count) snprintf(subtitle, sizeof(subtitle), "%d saved", count);
    menu_cell_basic_draw(ctx, cell, TITLES[7], count ? subtitle : NULL, s_icons[5]);
    return;
  }
  ClockKind kind = KINDS[index->row - 4];
  for (int i = 0; i < clock_count(); i++) {
    if (clock_get(i)->kind == kind) count++;
  }
  if (count) snprintf(subtitle, sizeof(subtitle), "%d set", count);
  menu_cell_basic_draw(ctx, cell, TITLES[index->row], count ? subtitle : NULL, s_icons[index->row - 2]);
}

static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (index->row == 0) {
    threads_list_push();
    return;
  }
  if (index->row == 1) {
    ramble_window_push();
    return;
  }
  if (index->row == 2) {
    voice_note_window_push();
    return;
  }
  if (index->row == 3) {
    limits_window_push();
    return;
  }
  if (index->row == 8) {
    settings_cycle_reasoning();
    menu_layer_reload_data(menu);
    return;
  }
  if (index->row == 9) {
    settings_toggle_confirm();
    menu_layer_reload_data(menu);
    return;
  }
  if (index->row == 7) {
    notes_list_push();
    return;
  }
  clock_list_push(KINDS[index->row - 4]);
}

static void prv_up(ClickRecognizerRef rec, void *ctx) {
  if (!s_menu) return;
  MenuIndex idx = menu_layer_get_selected_index(s_menu);
  if (idx.row == 0) {
    menu_layer_set_selected_index(s_menu, MenuIndex(0, ROWS - 1), MenuRowAlignBottom, true);
  } else {
    menu_layer_set_selected_next(s_menu, true, MenuRowAlignCenter, true);
  }
}

static void prv_down(ClickRecognizerRef rec, void *ctx) {
  if (!s_menu) return;
  MenuIndex idx = menu_layer_get_selected_index(s_menu);
  if (idx.row >= ROWS - 1) {
    menu_layer_set_selected_index(s_menu, MenuIndex(0, 0), MenuRowAlignTop, true);
  } else {
    menu_layer_set_selected_next(s_menu, false, MenuRowAlignCenter, true);
  }
}

static void prv_select_click(ClickRecognizerRef rec, void *ctx) {
  if (!s_menu) return;
  MenuIndex idx = menu_layer_get_selected_index(s_menu);
  prv_select(s_menu, &idx, NULL);
}

static void prv_click_config(void *ctx) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 100, prv_up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 100, prv_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select_click);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  window_set_background_color(window, LIST_BG);
  s_icons[0] = gbitmap_create_with_resource(RESOURCE_ID_MENU_CHATS);
  s_icons[1] = gbitmap_create_with_resource(RESOURCE_ID_MENU_LIMITS);
  s_icons[2] = gbitmap_create_with_resource(RESOURCE_ID_MENU_ALARMS);
  s_icons[3] = gbitmap_create_with_resource(RESOURCE_ID_MENU_TIMERS);
  s_icons[4] = gbitmap_create_with_resource(RESOURCE_ID_MENU_REMINDERS);
  s_icons[5] = gbitmap_create_with_resource(RESOURCE_ID_MENU_NOTES);
  s_icons[6] = gbitmap_create_with_resource(RESOURCE_ID_MENU_VOICE);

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
  // Counts change when something rings or is deleted from a list.
  if (s_menu) menu_layer_reload_data(s_menu);
}

static void prv_unload(Window *window) {
  menu_layer_destroy(s_menu);
  status_bar_layer_destroy(s_status);
  for (int i = 0; i < 7; i++) {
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
