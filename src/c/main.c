// A Pebble voice agent (the name and look are in brand.h and resources/images).
// Talk, and it either sets a timer, alarm or reminder on the watch or hands your words
// to the agent plugin picked in settings (Claude, Muse, Grok, ChatGPT).
#include "app.h"

#define PERSIST_KEY_AGENT 1
#define PERSIST_KEY_CONFIRM 2
#define PERSIST_KEY_QUICK_TALK 3
#define PERSIST_KEY_VIBE_ALARM 4
#define PERSIST_KEY_VIBE_TIMER 5
#define PERSIST_KEY_QUIET_LISTEN 6
#define PERSIST_KEY_AUTO_SEND 9
#define PERSIST_KEY_REASONING 10

static char s_agent_name[AGENT_NAME_LEN] = "your agent";
static bool s_confirm = false;
static int s_reasoning = 1;  // 0 none, 1 low, 2 medium, 3 high
static bool s_quick_talk = true;
static int s_vibe_alarm = VibeStrong;
static int s_vibe_timer = VibeStrong;
static bool s_quiet_listen = false;
// Seconds the check screens wait before sending by themselves; 0 is never.
static int s_auto_send = 15;

const char *settings_agent_name(void) {
  return s_agent_name;
}

bool settings_confirm(void) {
  return s_confirm;
}

bool settings_toggle_confirm(void) {
  s_confirm = !s_confirm;
  persist_write_bool(PERSIST_KEY_CONFIRM, s_confirm);
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) == APP_MSG_OK) {
    dict_write_int8(iter, MESSAGE_KEY_CONFIRM, s_confirm ? 1 : 0);
    app_message_outbox_send();
  }
  return s_confirm;
}

int settings_reasoning(void) {
  return (s_reasoning >= 0 && s_reasoning <= 3) ? s_reasoning : 1;
}

const char *settings_reasoning_name(void) {
  static const char *const NAMES[4] = { "None (fastest)", "Low", "Medium", "High" };
  return NAMES[settings_reasoning()];
}

int settings_cycle_reasoning(void) {
  s_reasoning = (settings_reasoning() + 1) % 4;
  persist_write_int(PERSIST_KEY_REASONING, s_reasoning);
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) == APP_MSG_OK) {
    dict_write_int8(iter, MESSAGE_KEY_REASONING, s_reasoning);
    app_message_outbox_send();
  }
  return s_reasoning;
}

bool settings_quick_talk(void) {
  return s_quick_talk;
}

bool settings_quiet_listen(void) {
  return s_quiet_listen;
}

int settings_auto_send(void) {
  return s_auto_send;
}

Vibe settings_vibe(ClockKind kind) {
  int v = kind == ClockKindTimer ? s_vibe_timer : s_vibe_alarm;
  return (v >= VibeStrong && v <= VibeOff) ? (Vibe)v : VibeStrong;
}

static void prv_load_settings(void) {
  if (persist_exists(PERSIST_KEY_AGENT)) {
    persist_read_string(PERSIST_KEY_AGENT, s_agent_name, sizeof(s_agent_name));
  }
  if (persist_exists(PERSIST_KEY_CONFIRM)) s_confirm = persist_read_bool(PERSIST_KEY_CONFIRM);
  if (persist_exists(PERSIST_KEY_QUICK_TALK)) s_quick_talk = persist_read_bool(PERSIST_KEY_QUICK_TALK);
  if (persist_exists(PERSIST_KEY_VIBE_ALARM)) s_vibe_alarm = persist_read_int(PERSIST_KEY_VIBE_ALARM);
  if (persist_exists(PERSIST_KEY_VIBE_TIMER)) s_vibe_timer = persist_read_int(PERSIST_KEY_VIBE_TIMER);
  if (persist_exists(PERSIST_KEY_QUIET_LISTEN)) s_quiet_listen = persist_read_bool(PERSIST_KEY_QUIET_LISTEN);
  if (persist_exists(PERSIST_KEY_AUTO_SEND)) s_auto_send = persist_read_int(PERSIST_KEY_AUTO_SEND);
  if (persist_exists(PERSIST_KEY_REASONING)) {
    int r = persist_read_int(PERSIST_KEY_REASONING);
    if (r >= 0 && r <= 3) s_reasoning = r;
  }
}

bool comm_send_transcript(const char *text, int32_t request_id, bool done_listening) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_cstring(iter, MESSAGE_KEY_TRANSCRIPT, text);
  dict_write_int32(iter, MESSAGE_KEY_REQ_ID, request_id);
  // Quiet Time was turned on for this dictation: the phone puts it back.
  if (done_listening) dict_write_int8(iter, MESSAGE_KEY_LISTEN, 0);
  return app_message_outbox_send() == APP_MSG_OK;
}

bool comm_listen(bool listening) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int8(iter, MESSAGE_KEY_LISTEN, listening ? 1 : 0);
  return app_message_outbox_send() == APP_MSG_OK;
}

int comm_send_followup(const char *text, int32_t request_id) {
  DictionaryIterator *iter;
  AppMessageResult r = app_message_outbox_begin(&iter);
  if (r != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "follow-up: outbox_begin %d", (int)r);
    return 1;
  }
  dict_write_cstring(iter, MESSAGE_KEY_FOLLOWUP, text);
  dict_write_int32(iter, MESSAGE_KEY_REQ_ID, request_id);
  r = app_message_outbox_send();
  if (r != APP_MSG_OK) APP_LOG(APP_LOG_LEVEL_WARNING, "follow-up: outbox_send %d", (int)r);
  return r == APP_MSG_OK ? 0 : 2;
}

bool comm_request_threads(void) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int8(iter, MESSAGE_KEY_THREADS, 1);
  return app_message_outbox_send() == APP_MSG_OK;
}

bool comm_request_limits(bool refresh) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int8(iter, MESSAGE_KEY_LIMITS, refresh ? 2 : 1);
  return app_message_outbox_send() == APP_MSG_OK;
}

bool comm_ramble_action(int action, int32_t request_id) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int8(iter, MESSAGE_KEY_RAMBLE, (int8_t)action);
  if (request_id > 0) dict_write_int32(iter, MESSAGE_KEY_REQ_ID, request_id);
  return app_message_outbox_send() == APP_MSG_OK;
}

bool comm_open_thread(int index, int32_t request_id) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int32(iter, MESSAGE_KEY_OPEN_THREAD, index);
  dict_write_int32(iter, MESSAGE_KEY_REQ_ID, request_id);
  return app_message_outbox_send() == APP_MSG_OK;
}

// Select on a message's "Send?" screen: the phone sends the message it is holding for this request.
bool comm_confirm_send(int32_t request_id) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  dict_write_int32(iter, MESSAGE_KEY_CONFIRM_SEND, request_id);
  return app_message_outbox_send() == APP_MSG_OK;
}

// ------------------------------------------------------------ timeline pins

// The phone turns this list into timeline pins, so it is sent whole after every
// change. The outbox may be busy, or the phone away, so it retries for a while.
#define SYNC_RETRY_MS 750
#define SYNC_MAX_TRIES 20
// Timeline pins open the app on a list: 1 the menu (older pins), 2 timers, 3 alarms, 4 reminders.
#define OPEN_MENU_LAUNCH_CODE 1
#define OPEN_TIMERS_LAUNCH_CODE 2
#define OPEN_ALARMS_LAUNCH_CODE 3
#define OPEN_REMINDERS_LAUNCH_CODE 4

static AppTimer *s_sync_timer;
static bool s_sync_pending;
static int s_sync_tries;
static bool s_comm_open;

static void prv_sync(void *ctx) {
  s_sync_timer = NULL;
  if (!s_sync_pending) return;
  static char text[CLOCK_MAX_ITEMS * (CLOCK_TEXT_LEN + 32) + 1];
  size_t used = 0;
  text[0] = '\0';
  for (int i = 0; i < clock_count() && used < sizeof(text); i++) {
    const ClockItem *item = clock_get(i);
    int n = snprintf(text + used, sizeof(text) - used, "%d\t%ld\t%ld\t%s\n",
                     (int)item->kind, (long)item->when, (long)item->duration, clock_text(item));
    if (n < 0) break;
    used += (size_t)n;
  }
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) == APP_MSG_OK) {
    dict_write_cstring(iter, MESSAGE_KEY_PINS, text);
    if (app_message_outbox_send() == APP_MSG_OK) {
      s_sync_pending = false;
      return;
    }
  }
  if (++s_sync_tries < SYNC_MAX_TRIES) {
    s_sync_timer = app_timer_register(SYNC_RETRY_MS, prv_sync, NULL);
  } else {
    s_sync_pending = false;
  }
}

// ------------------------------------------------------------ app glance

// The app's row in the app list shows what's next: a timer counts down live
// (the watch re-renders time_until every second), an alarm shows its time.
static void prv_glance(AppGlanceReloadSession *session, size_t limit, void *ctx) {
  time_t now = time(NULL);
  size_t added = 0;
  for (int i = 0; i < clock_count() && added < limit; i++) {
    const ClockItem *item = clock_get(i);
    if ((time_t)item->when <= now) continue;
    char subtitle[112];
    if (item->kind == ClockKindTimer) {
      snprintf(subtitle, sizeof(subtitle), "%s {time_until(%ld)|format('%%T')}",
               item->label[0] ? item->label : "Timer", (long)item->when);
    } else {
      char at[24];
      clock_format_time(item->when, true, at, sizeof(at));
      const char *name = item->kind == ClockKindReminder ? clock_text(item) : item->label;
      snprintf(subtitle, sizeof(subtitle), "%s %s", name[0] ? name : item->kind == ClockKindReminder ? "Reminder" : "Alarm", at);
    }
    // Template strings treat these as special; labels come from speech, so drop them.
    for (char *c = subtitle; *c && !(c[0] == ' ' && c[1] == '{'); c++) {
      if (*c == '{' || *c == '}' || *c == '\\' || *c == '\'' || *c == '%') *c = ' ';
    }
    const AppGlanceSlice slice = {
      .layout = {
        .icon = APP_GLANCE_SLICE_DEFAULT_ICON,
        .subtitle_template_string = subtitle,
      },
      .expiration_time = (time_t)item->when,
    };
    if (app_glance_add_slice(session, slice) != APP_GLANCE_RESULT_SUCCESS) break;
    added++;
  }
}

void clock_changed(void) {
  app_glance_reload(prv_glance, NULL);
  s_sync_pending = true;
  s_sync_tries = 0;
  if (s_comm_open && !s_sync_timer) s_sync_timer = app_timer_register(100, prv_sync, NULL);
}

static void prv_send_ready(void) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  dict_write_int8(iter, MESSAGE_KEY_READY, 1);
  app_message_outbox_send();
}

static const char *prv_string(DictionaryIterator *iter, uint32_t key) {
  Tuple *t = dict_find(iter, key);
  return t && t->type == TUPLE_CSTRING ? t->value->cstring : "";
}

static int32_t prv_int(DictionaryIterator *iter, uint32_t key, int32_t fallback) {
  Tuple *t = dict_find(iter, key);
  if (!t) return fallback;
  switch (t->length) {
    case 1: return t->type == TUPLE_INT ? t->value->int8 : t->value->uint8;
    case 2: return t->type == TUPLE_INT ? t->value->int16 : t->value->uint16;
    default: return t->type == TUPLE_INT ? t->value->int32 : (int32_t)t->value->uint32;
  }
}

static void prv_inbox(DictionaryIterator *iter, void *ctx) {
  bool settings_changed = false;
  Tuple *agent = dict_find(iter, MESSAGE_KEY_AGENT_NAME);
  if (agent && agent->type == TUPLE_CSTRING) {
    snprintf(s_agent_name, sizeof(s_agent_name), "%s", agent->value->cstring);
    persist_write_string(PERSIST_KEY_AGENT, s_agent_name);
    settings_changed = true;
  }
  if (dict_find(iter, MESSAGE_KEY_CONFIRM)) {
    s_confirm = prv_int(iter, MESSAGE_KEY_CONFIRM, 0) != 0;
    persist_write_bool(PERSIST_KEY_CONFIRM, s_confirm);
    settings_changed = true;
  }
  if (dict_find(iter, MESSAGE_KEY_REASONING)) {
    int r = prv_int(iter, MESSAGE_KEY_REASONING, 1);
    if (r >= 0 && r <= 3) {
      s_reasoning = r;
      persist_write_int(PERSIST_KEY_REASONING, s_reasoning);
    }
  }
  if (dict_find(iter, MESSAGE_KEY_QUICK_TALK)) {
    s_quick_talk = prv_int(iter, MESSAGE_KEY_QUICK_TALK, 1) != 0;
    persist_write_bool(PERSIST_KEY_QUICK_TALK, s_quick_talk);
    settings_changed = true;
  }
  if (dict_find(iter, MESSAGE_KEY_AUTO_SEND)) {
    s_auto_send = prv_int(iter, MESSAGE_KEY_AUTO_SEND, 15);
    if (s_auto_send < 0 || s_auto_send > 120) s_auto_send = 15;
    persist_write_int(PERSIST_KEY_AUTO_SEND, s_auto_send);
  }
  if (dict_find(iter, MESSAGE_KEY_VIBE_ALARM)) {
    s_vibe_alarm = prv_int(iter, MESSAGE_KEY_VIBE_ALARM, 0);
    persist_write_int(PERSIST_KEY_VIBE_ALARM, s_vibe_alarm);
  }
  if (dict_find(iter, MESSAGE_KEY_VIBE_TIMER)) {
    s_vibe_timer = prv_int(iter, MESSAGE_KEY_VIBE_TIMER, 0);
    persist_write_int(PERSIST_KEY_VIBE_TIMER, s_vibe_timer);
  }
  if (dict_find(iter, MESSAGE_KEY_BG_COLOR) || dict_find(iter, MESSAGE_KEY_CLOCK_COLOR)) {
    if (theme_set(prv_int(iter, MESSAGE_KEY_BG_COLOR, 0), prv_int(iter, MESSAGE_KEY_CLOCK_COLOR, 0))) settings_changed = true;
  }
  if (dict_find(iter, MESSAGE_KEY_QUIET_LISTEN)) {
    s_quiet_listen = prv_int(iter, MESSAGE_KEY_QUIET_LISTEN, 0) != 0;
    persist_write_bool(PERSIST_KEY_QUIET_LISTEN, s_quiet_listen);
  }
  if (dict_find(iter, MESSAGE_KEY_LISTEN_READY)) home_quiet_ready();
  Tuple *prompts = dict_find(iter, MESSAGE_KEY_PROMPTS);
  if (prompts && prompts->type == TUPLE_CSTRING) prompts_set(prompts->value->cstring);
  Tuple *note = dict_find(iter, MESSAGE_KEY_NOTE_SAVED);
  if (note && note->type == TUPLE_CSTRING) notes_add(note->value->cstring);
  if (settings_changed) home_refresh_settings();

  Tuple *threads = dict_find(iter, MESSAGE_KEY_THREADS);
  if (threads && threads->type == TUPLE_CSTRING) threads_set(threads->value->cstring);
  Tuple *limits = dict_find(iter, MESSAGE_KEY_LIMITS);
  if (limits && limits->type == TUPLE_CSTRING) limits_set(limits->value->cstring);
  if (!dict_find(iter, MESSAGE_KEY_REQ_ID)) return;
  int32_t request_id = prv_int(iter, MESSAGE_KEY_REQ_ID, -1);
  Tuple *chat = dict_find(iter, MESSAGE_KEY_CHAT);
  if (chat) {
    // 1: Hermes answered home's question (the question is in RESULT_DETAIL).
    // 2: a follow-up's answer. 3: thread history. 4: live tool progress for a follow-up.
    int kind = (int)prv_int(iter, MESSAGE_KEY_CHAT, 0);
    if (kind == 4) {
      chat_handle_progress(request_id, prv_string(iter, MESSAGE_KEY_RESULT_TEXT));
    } else if (kind == 3) {
      chat_handle_history(request_id, prv_string(iter, MESSAGE_KEY_REPLY));
    } else if (kind == 1) {
      home_handle_chat(request_id, prv_string(iter, MESSAGE_KEY_RESULT_DETAIL), prv_string(iter, MESSAGE_KEY_REPLY));
    } else {
      chat_handle_answer(request_id, (int)prv_int(iter, MESSAGE_KEY_RESULT_OK, 0), prv_string(iter, MESSAGE_KEY_REPLY));
    }
    return;
  }
  if (dict_find(iter, MESSAGE_KEY_CLOCK_KIND)) {
    home_handle_clock(request_id,
                      (int)prv_int(iter, MESSAGE_KEY_CLOCK_KIND, 0),
                      prv_int(iter, MESSAGE_KEY_CLOCK_TIME, 0),
                      prv_string(iter, MESSAGE_KEY_CLOCK_LABEL));
    return;
  }
  if (dict_find(iter, MESSAGE_KEY_COIN)) {
    home_handle_coin(request_id, (int)prv_int(iter, MESSAGE_KEY_COIN, 1), prv_string(iter, MESSAGE_KEY_RESULT_TEXT));
    return;
  }
  if (dict_find(iter, MESSAGE_KEY_WORLD_TIME)) {
    home_handle_worldtime(request_id, prv_string(iter, MESSAGE_KEY_WORLD_TIME));
    return;
  }
  if (dict_find(iter, MESSAGE_KEY_RAMBLE)) {
    ramble_handle_result(request_id,
                         (int)prv_int(iter, MESSAGE_KEY_RESULT_OK, 0),
                         prv_string(iter, MESSAGE_KEY_RESULT_TEXT),
                         prv_string(iter, MESSAGE_KEY_REPLY));
    return;
  }
  if (dict_find(iter, MESSAGE_KEY_RESULT_OK)) {
    home_handle_result(request_id,
                       (int)prv_int(iter, MESSAGE_KEY_RESULT_OK, 0),
                       prv_string(iter, MESSAGE_KEY_RESULT_TEXT),
                       prv_string(iter, MESSAGE_KEY_RESULT_DETAIL),
                       prv_string(iter, MESSAGE_KEY_REPLY));
  }
}

static void prv_wakeup(WakeupId id, int32_t cookie) {
  ClockItem item;
  char text[CLOCK_TEXT_LEN];
  if (clock_take_wakeup(id, &item, text, sizeof(text))) ring_window_push(&item, text);
}

static void prv_init(void) {
#ifdef _PBL_API_EXISTS_app_touch_navigation_enable
  app_touch_navigation_enable(true);
#endif
  prv_load_settings();
  theme_init();
  prompts_init();
  clock_init();
  notes_init();
  wakeup_service_subscribe(prv_wakeup);
  app_message_register_inbox_received(prv_inbox);
  // The outbox carries the whole timer, alarm and reminder list for the timeline pins.
  app_message_open(1536, sizeof("PINS") + CLOCK_MAX_ITEMS * (CLOCK_TEXT_LEN + 32) + 64);
  s_comm_open = true;
  // Bring the phone's pins up to date with whatever changed while it wasn't listening.
  clock_changed();

  AppLaunchReason reason = launch_reason();
  if (reason == APP_LAUNCH_WAKEUP) {
    WakeupId id;
    int32_t cookie;
    ClockItem item;
    char text[CLOCK_TEXT_LEN];
    if (wakeup_get_launch_event(&id, &cookie) && clock_take_wakeup(id, &item, text, sizeof(text))) {
      ring_window_push(&item, text);
      return;
    }
  }
  home_window_push(reason == APP_LAUNCH_QUICK_LAUNCH && s_quick_talk);
  if (reason == APP_LAUNCH_TIMELINE_ACTION) {
    uint32_t code = launch_get_args();
    if (code == OPEN_MENU_LAUNCH_CODE) menu_window_push();
    else if (code == OPEN_TIMERS_LAUNCH_CODE) clock_list_push(ClockKindTimer);
    else if (code == OPEN_ALARMS_LAUNCH_CODE) clock_list_push(ClockKindAlarm);
    else if (code == OPEN_REMINDERS_LAUNCH_CODE) clock_list_push(ClockKindReminder);
  }
  prv_send_ready();
}

static void prv_deinit(void) {
  sprite_release();
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
