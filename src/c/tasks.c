// The list from the Mac: Today, Inbox, or whatever was asked for. Select ticks a task off (and on
// again); holding Select offers tomorrow and the other lists. The phone keeps the real list; this
// holds just what is on screen, and every change names the list it was made on.
#include "app.h"

#define TASKS_MAX 16
#define TICK_MS 350
#define PERSIST_KEY_VIEW 170

typedef struct {
  char *title;       // on the heap: titles are most of the memory
  char when[26];
  char flag;         // how close it is, as on the Space: L late, H in hours, T today, M tomorrow, W week; N a note, - a task
  bool sub;          // snapped into the one above
  bool placed;       // on the Space
  bool done;
} Task;

static Window *s_window;
static TextLayer *s_name;
static MenuLayer *s_menu;
static Layer *s_sprite;
static TextLayer *s_empty;
static Task s_tasks[TASKS_MAX];
static int s_count;
static int s_more;
static int s_token;
static char s_view[14] = "Today";
static bool s_last_read;
static int s_last;   // the list that was open last, in VIEWS
static char s_note[64];
static bool s_loading;
static int s_ticking = -1;   // the row whose tick is being drawn
static int s_tick;

static const struct { const char *key; const char *name; } VIEWS[] = {
  { "today", "Today" }, { "space", "The Space" }, { "soon", "Due soon" }, { "inbox", "Inbox" }, { "tomorrow", "Tomorrow" },
  { "week", "This week" }, { "late", "Late" },
};

static void prv_clear(void) {
  for (int i = 0; i < s_count; i++) free(s_tasks[i].title);
  s_count = 0;
}

// ------------------------------------------------------------ rows

#define BOX (PBL_DISPLAY_WIDTH >= 200 ? 18 : 14)
#define LEFT PBL_IF_ROUND_ELSE(24, 7)
#define SUB_IN 16   // how far in a step sits under its task

static int prv_text_x(int row) { return LEFT + BOX + 8 + (s_tasks[row].sub ? SUB_IN : 0); }

static bool prv_big(int row) { return PBL_DISPLAY_WIDTH >= 200 && !s_tasks[row].sub; }

static int prv_line(int row) { return prv_big(row) ? 24 : 18; }

static GFont prv_font(int row) {
  return fonts_get_system_font(prv_big(row) ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD);
}

// The colours the cards have on the Mac.
static GColor prv_heat(char flag) {
#if defined(PBL_COLOR)
  switch (flag) {
    case 'L': return GColorRed;
    case 'H': return GColorOrange;
    case 'T': return GColorYellow;
    case 'M': return GColorIslamicGreen;
    case 'W': return GColorBlueMoon;
  }
#endif
  return GColorClear;
}

static int prv_title_h(int row, int width) {
  int line = prv_line(row);
  GSize size = graphics_text_layout_get_content_size(s_tasks[row].title, prv_font(row), GRect(0, 0, width, line * 2 + 6),
                                                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
  return size.h;
}

static uint16_t prv_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return s_count + (s_more > 0 ? 1 : 0);
}

static int16_t prv_row_h(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (index->row >= s_count) return 28;
  int width = layer_get_bounds(menu_layer_get_layer(menu)).size.w - prv_text_x(index->row) - PBL_IF_ROUND_ELSE(20, 4);
  return prv_title_h(index->row, width) + (s_tasks[index->row].when[0] ? 18 : 0) + 11;
}

static void prv_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *data) {
  GRect b = layer_get_bounds(cell);
  if (index->row >= s_count) {
    char more[24];
    snprintf(more, sizeof(more), "and %d more", s_more);
    graphics_draw_text(ctx, more, fonts_get_system_font(FONT_KEY_GOTHIC_18), GRect(0, 2, b.size.w, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    return;
  }
  Task *task = &s_tasks[index->row];
  bool on = menu_cell_layer_is_highlighted(cell);
  GColor ink = on ? LIST_HIGHLIGHT_FG : LIST_FG;
  int x = prv_text_x(index->row), w = b.size.w - x - PBL_IF_ROUND_ELSE(20, 4);
  int th = prv_title_h(index->row, w);
  graphics_context_set_stroke_color(ctx, ink);
  graphics_context_set_fill_color(ctx, ink);

  // The box, and the tick going into it.
  GRect box = GRect(x - BOX - 8, prv_big(index->row) ? 9 : 5, BOX, BOX);
  GColor heat = prv_heat(task->flag);
  if (task->sub) {
    // Hangs from the task above it.
    graphics_context_set_stroke_width(ctx, 2);
    int from = LEFT + BOX / 2;
    graphics_draw_line(ctx, GPoint(from, 0), GPoint(from, box.origin.y + BOX / 2));
    graphics_draw_line(ctx, GPoint(from, box.origin.y + BOX / 2), GPoint(box.origin.x - 3, box.origin.y + BOX / 2));
  }
  int drawn = !task->done ? 0 : index->row == s_ticking ? s_tick : 1000;
  if (task->flag == 'N') {
    graphics_fill_circle(ctx, GPoint(box.origin.x + BOX / 2, box.origin.y + BOX / 2), 3);
  } else {
    if (!gcolor_equal(heat, GColorClear)) {
      graphics_context_set_fill_color(ctx, heat);
      graphics_fill_rect(ctx, box, 3, GCornersAll);
    }
    graphics_context_set_stroke_width(ctx, 2);
    graphics_draw_round_rect(ctx, box, 3);
  }
  if (drawn) {
    graphics_context_set_stroke_width(ctx, 3);
#if defined(PBL_COLOR)
    if (!gcolor_equal(heat, GColorClear)) graphics_context_set_stroke_color(ctx, gcolor_legible_over(heat));
#endif
    GPoint p1 = GPoint(box.origin.x + 3, box.origin.y + BOX / 2), p2 = GPoint(box.origin.x + BOX * 4 / 10, box.origin.y + BOX - 4);
    GPoint p3 = GPoint(box.origin.x + BOX + 2, box.origin.y - 1);
    int first = drawn > 300 ? 1000 : drawn * 1000 / 300, second = drawn < 300 ? 0 : (drawn - 300) * 1000 / 700;
    graphics_draw_line(ctx, p1, GPoint(p1.x + (p2.x - p1.x) * first / 1000, p1.y + (p2.y - p1.y) * first / 1000));
    if (second) graphics_draw_line(ctx, p2, GPoint(p2.x + (p3.x - p2.x) * second / 1000, p2.y + (p3.y - p2.y) * second / 1000));
  }
  graphics_context_set_stroke_width(ctx, 1);
  graphics_context_set_stroke_color(ctx, ink);

  graphics_context_set_text_color(ctx, task->done && !on ? PBL_IF_COLOR_ELSE(GColorLightGray, LIST_FG) : ink);
  graphics_draw_text(ctx, task->title, prv_font(index->row), GRect(x, -1, w, th + 4), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (drawn) {
    // Struck through, line by line, as far as the tick has got.
    int line = prv_line(index->row);
    GSize whole = graphics_text_layout_get_content_size(task->title, prv_font(index->row), GRect(0, 0, w, line * 2 + 6),
                                                        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    graphics_context_set_stroke_width(ctx, 2);
    for (int y = line * 6 / 10 + 2; y < th; y += line) {
      graphics_draw_line(ctx, GPoint(x, y), GPoint(x + whole.w * drawn / 1000, y));
    }
    graphics_context_set_stroke_width(ctx, 1);
  }
  if (task->when[0]) {
#if defined(PBL_COLOR)
    graphics_context_set_text_color(ctx, on ? ink : task->flag == 'L' ? GColorMelon : GColorLightGray);
#endif
    graphics_draw_text(ctx, task->when, fonts_get_system_font(task->flag == 'L' ? FONT_KEY_GOTHIC_14_BOLD : FONT_KEY_GOTHIC_14),
                       GRect(x, th + 3, w, 18), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
}

// ------------------------------------------------------------ asking and changing

static void prv_show_state(void) {
  if (!s_window) return;
  bool empty = !s_count;
  layer_set_hidden(menu_layer_get_layer(s_menu), empty);
  layer_set_hidden(s_sprite, !empty);
  layer_set_hidden(text_layer_get_layer(s_empty), !empty);
  sprite_layer_set(s_sprite, s_loading ? SpriteThinkA : s_note[0] ? SpriteSad : SpriteCheer);
  text_layer_set_text(s_empty, s_loading ? "Getting your list..." : s_note[0] ? s_note
                      : strcmp(s_view, "Inbox") == 0 ? "Inbox is empty!" 
                      : strcmp(s_view, "The Space") == 0 ? "Nothing on the Space." : "Nothing left. Nice!");
  text_layer_set_text(s_name, s_view);
  // Her black hair would vanish on the black page, so she stands on the theme's colour.
  window_set_background_color(s_window, empty ? theme_bg() : LIST_BG);
  menu_layer_reload_data(s_menu);
}

static void prv_ask(const char *key) {
  s_loading = true;
  s_note[0] = '\0';
  comm_tasks(key);
  prv_show_state();
}

static void prv_tick(int t) {
  if (!s_window) return;
  s_tick = t;
  layer_mark_dirty(menu_layer_get_layer(s_menu));
  if (t >= 1000) s_ticking = -1;
}

static void prv_op(int row, const char *op) {
  char text[32];
  snprintf(text, sizeof(text), "%d\t%d\t%s", s_token, row, op);
  comm_task_do(text);
}

static bool prv_choosing(void) { return strcmp(s_view, "Which one?") == 0; }

static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (index->row >= s_count) return;
  if (prv_choosing()) {
    // "Which one?": the phone does what was asked to this one and answers with a card.
    prv_op(index->row, "pick");
    window_stack_remove(s_window, true);
    return;
  }
  Task *task = &s_tasks[index->row];
  task->done = !task->done;
  prv_op(index->row, task->done ? "done" : "open");
  vibes_short_pulse();
  if (task->done) {
    s_ticking = index->row;
    anim_start(TICK_MS, 0, prv_tick);
  }
  layer_mark_dirty(menu_layer_get_layer(s_menu));
}

static int s_held;
static bool s_to_top;  // another list was chosen: start at its first row

static void prv_pick_tomorrow(ActionMenu *menu, const ActionMenuItem *item, void *ctx) {
  if (s_held >= s_count) return;
  prv_op(s_held, strcmp(s_view, "Tomorrow") == 0 ? "today" : "tomorrow");
  vibes_short_pulse();
  // The row stays, saying where it went: the phone knows the rows by their place.
  s_tasks[s_held].done = false;
  snprintf(s_tasks[s_held].when, sizeof(s_tasks[0].when), "%s", strcmp(s_view, "Tomorrow") == 0 ? "Moved to today" : "Moved to tomorrow");
}

static void prv_pick_space(ActionMenu *menu, const ActionMenuItem *item, void *ctx) {
  if (s_held >= s_count) return;
  Task *task = &s_tasks[s_held];
  prv_op(s_held, task->placed ? "unspace" : "space");
  vibes_short_pulse();
  task->placed = !task->placed;
  snprintf(task->when, sizeof(task->when), "%s", task->placed ? "On the Space" : "Off the Space");
}

static void prv_pick_view(ActionMenu *menu, const ActionMenuItem *item, void *ctx) {
  int i = (int)(intptr_t)action_menu_item_get_action_data(item);
  snprintf(s_view, sizeof(s_view), "%s", VIEWS[i].name);
  s_last = i;
  persist_write_int(PERSIST_KEY_VIEW, i);
  s_to_top = true;
  prv_clear();
  prv_ask(VIEWS[i].key);
}

static void prv_menu_closed(ActionMenu *menu, const ActionMenuItem *performed, void *ctx) {
  action_menu_hierarchy_destroy(action_menu_get_root_level(menu), NULL, NULL);
  prv_show_state();
}

static void prv_options(int row) {
  s_held = row;
  ActionMenuLevel *root = action_menu_level_create(2 + ARRAY_LENGTH(VIEWS));
  if (row < s_count) {
    action_menu_level_add_action(root, strcmp(s_view, "Tomorrow") == 0 ? "Do it today" : "Do it tomorrow", prv_pick_tomorrow, NULL);
    // A step goes where its task goes.
    if (!s_tasks[row].sub) {
      action_menu_level_add_action(root, s_tasks[row].placed ? "Take off the Space" : "Put on the Space", prv_pick_space, NULL);
    }
  }
  for (int i = 0; i < (int)ARRAY_LENGTH(VIEWS); i++) {
    if (strcmp(VIEWS[i].name, s_view) != 0) action_menu_level_add_action(root, VIEWS[i].name, prv_pick_view, (void *)(intptr_t)i);
  }
  ActionMenuConfig config = (ActionMenuConfig){
    .root_level = root,
    .colors = {
      .background = PBL_IF_COLOR_ELSE(theme_bg(), GColorBlack),
      .foreground = PBL_IF_COLOR_ELSE(theme_text(), GColorWhite),
    },
    .align = ActionMenuAlignCenter,
    .did_close = prv_menu_closed,
  };
  action_menu_open(&config);
}

static void prv_long_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  if (!prv_choosing()) prv_options(index->row);
}

// With nothing listed, Select offers the other lists.
static void prv_empty_select(ClickRecognizerRef rec, void *ctx) {
  prv_options(TASKS_MAX);
}

static void prv_empty_clicks(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_empty_select);
}

static void prv_set_clicks(void) {
  if (!s_window) return;
  if (s_count) menu_layer_set_click_config_onto_window(s_menu, s_window);
  else window_set_click_config_provider(s_window, prv_empty_clicks);
}

// ------------------------------------------------------------ window

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  int top = PBL_IF_ROUND_ELSE(38, 28);
  // The view's name on a strip darker than the chosen row.
  s_name = text_layer_create(GRect(0, 0, b.size.w, top));
  text_layer_set_background_color(s_name, PBL_IF_COLOR_ELSE(theme_pill_bg(), GColorWhite));
  text_layer_set_text_color(s_name, PBL_IF_COLOR_ELSE(theme_muted(), GColorBlack));
  text_layer_set_font(s_name, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text_alignment(s_name, GTextAlignmentCenter);
  layer_add_child(root, text_layer_get_layer(s_name));

  s_menu = menu_layer_create(GRect(0, top, b.size.w, b.size.h - top));
  menu_layer_set_callbacks(s_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows = prv_rows,
    .get_cell_height = prv_row_h,
    .draw_row = prv_draw_row,
    .select_click = prv_select,
    .select_long_click = prv_long_select,
  });
  menu_layer_set_normal_colors(s_menu, LIST_BG, LIST_FG);
  menu_layer_set_highlight_colors(s_menu, LIST_HIGHLIGHT, LIST_HIGHLIGHT_FG);
  layer_add_child(root, menu_layer_get_layer(s_menu));

  s_empty = text_layer_create(GRect(PBL_IF_ROUND_ELSE(24, 8), top + 4, b.size.w - PBL_IF_ROUND_ELSE(48, 16), 48));
  text_layer_set_background_color(s_empty, GColorClear);
  text_layer_set_text_color(s_empty, theme_text());
  text_layer_set_font(s_empty, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_empty, GTextAlignmentCenter);
  layer_add_child(root, text_layer_get_layer(s_empty));
  s_sprite = sprite_layer_create(GPoint((b.size.w - SPRITE_W) / 2, b.size.h - SPRITE_H + PBL_IF_ROUND_ELSE(-6, 0)), SpriteThinkA);
  layer_add_child(root, s_sprite);
  prv_show_state();
  prv_set_clicks();
}

static void prv_unload(Window *window) {
  text_layer_destroy(s_name);
  text_layer_destroy(s_empty);
  menu_layer_destroy(s_menu);
  layer_destroy(s_sprite);
  s_name = s_empty = NULL;
  s_menu = NULL;
  s_sprite = NULL;
  window_destroy(window);
  s_window = NULL;
  prv_clear();
}

static void prv_push(void) {
  if (s_window) return;
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, true);
}

void tasks_window_push(void) {
  if (!s_last_read) {
    s_last_read = true;
    s_last = persist_exists(PERSIST_KEY_VIEW) ? persist_read_int(PERSIST_KEY_VIEW) : 0;
    if (s_last < 0 || s_last >= (int)ARRAY_LENGTH(VIEWS)) s_last = 0;
  }
  snprintf(s_view, sizeof(s_view), "%s", VIEWS[s_last].name);
  s_loading = true;
  s_note[0] = '\0';
  prv_push();
  prv_ask(VIEWS[s_last].key);
}

// From the phone: "token<tab>name<tab>more", then "flags<tab>words<tab>when" lines (the first flag
// is how close it is, then s for a step of the one above and p for on the Space); or "!" and a problem.
// `open` when it answers something said: the screen comes up with it.
void tasks_set(const char *text, bool open) {
  if (!s_window && !open) return;
  s_loading = false;
  s_ticking = -1;
  if (text[0] == '!') {
    if (s_count) vibes_double_pulse();
    prv_clear();
    snprintf(s_note, sizeof(s_note), "%s", text + 1);
  } else {
    prv_clear();
    s_note[0] = '\0';
    s_token = atoi(text);
    const char *p = strchr(text, '\t');
    p = p ? p + 1 : text + strlen(text);
    size_t n = strcspn(p, "\t\n");
    snprintf(s_view, sizeof(s_view), "%.*s", (int)(n < sizeof(s_view) ? n : sizeof(s_view) - 1), p);
    p += n;
    s_more = *p == '\t' ? atoi(p + 1) : 0;
    p += strcspn(p, "\n");
    while (*p == '\n' && s_count < TASKS_MAX) {
      p++;
      char flag = *p;
      size_t len = strcspn(p, "\t\n");
      if (!len || p[len] != '\t') break;
      Task *task = &s_tasks[s_count];
      task->sub = task->placed = false;
      for (size_t i = 1; i < len; i++) {
        if (p[i] == 's') task->sub = true;
        if (p[i] == 'p') task->placed = true;
      }
      p += len + 1;
      len = strcspn(p, "\t\n");
      task->title = malloc(len + 1);
      if (!task->title) break;
      memcpy(task->title, p, len);
      task->title[len] = '\0';
      p += len;
      task->when[0] = '\0';
      if (*p == '\t') {
        p++;
        len = strcspn(p, "\n");
        size_t keep = len < sizeof(task->when) - 1 ? len : sizeof(task->when) - 1;
        memcpy(task->when, p, keep);
        task->when[keep] = '\0';
        p += len;
      }
      task->flag = flag;
      task->done = false;
      s_count++;
    }
  }
  prv_push();
  prv_show_state();
  if (s_menu && s_count) {
    // A shorter list than the last one would leave the highlight past its end.
    MenuIndex at = menu_layer_get_selected_index(s_menu);
    if (s_to_top || at.row >= s_count) menu_layer_set_selected_index(s_menu, MenuIndex(0, 0), MenuRowAlignTop, false);
    s_to_top = false;
  }
  prv_set_clicks();
}
