// Shared declarations between the watch modules.
#pragma once
#include <pebble.h>
#include "clock.h"
#include "brand.h"

#define AGENT_NAME_LEN 24

// Settings the phone pushes; kept on the watch so a cold launch shows them.
const char *settings_agent_name(void);
bool settings_confirm(void);
bool settings_toggle_confirm(void);
// Hermes reasoning effort: 0 none, 1 low, 2 medium, 3 high.
int settings_reasoning(void);
const char *settings_reasoning_name(void);
int settings_cycle_reasoning(void);
bool settings_quick_talk(void);
// Turn Quiet Time on while listening (the phone does the switching).
bool settings_quiet_listen(void);
// Seconds the check screens (transcript, message) wait before sending by themselves; 0 is never.
int settings_auto_send(void);
// How alarms and timers buzz: the same numbers the phone's settings use.
typedef enum { VibeStrong = 0, VibeGentle = 1, VibeNudge = 2, VibeOff = 3 } Vibe;
Vibe settings_vibe(ClockKind kind);

// Colours from settings (theme.c): the background, text that stays readable on it, the
// clock and the reply headline. Each falls back to the app's own look.
void theme_init(void);
// Values are GColor8 argb bytes, 0 for the app's own. True when something changed.
bool theme_set(int32_t bg, int32_t clock);
GColor theme_bg(void);
GColor theme_text(void);
GColor theme_muted(void);
GColor theme_pill_bg(void);
GColor theme_clock(void);
GColor theme_accent(void);

// Phone link (main.c).
bool comm_send_transcript(const char *text, int32_t request_id, bool done_listening);
bool comm_confirm_send(int32_t request_id);
// A follow-up said on the chat screen: the phone posts it in the conversation's thread.
// 0 sent, 1 link busy (nothing went out: try again), 2 failed after starting (it may have gone).
int comm_send_followup(const char *text, int32_t request_id);
// Asks the phone to turn Quiet Time on (true) or put it back (false).
bool comm_listen(bool listening);

// Small messages that wait their turn for the link and are sent again if they don't arrive.
void comm_undo(int32_t request_id);
void comm_tasks(const char *view);
void comm_task_do(const char *text);
// Done on a ringing reminder; kept over a restart until the phone has it.
void comm_ring_done(int32_t when, const char *text);

// Home screen (home.c).
// A confirmation or a task list from the phone, for a request or late for an older one.
void home_handle_card(int32_t request_id, const char *fields, const char *trouble);
void home_handle_tasks(int32_t request_id, const char *text);
// "today<tab>late<tab>inbox" for the line under the time.
void home_set_stats(const char *text);
void home_window_push(bool start_talking);
// ok: 0 failed, 1 done, 2 still working, 3 asks first (a message shown with "Select sends"),
// 4 "Did you mean..." (reply holds the choices, see suggest.c).
void home_handle_result(int32_t request_id, int ok, const char *text, const char *detail,
                        const char *reply);
void home_handle_clock(int32_t request_id, int kind, int32_t value, const char *label);
// A coin flip: side 1 heads, 2 tails. The coin takes the sprite's place, with the word big over it.
void home_handle_coin(int32_t request_id, int side, const char *text);
// Instant world-clock lookup: open the graphical time-diff screen.
void home_handle_worldtime(int32_t request_id, const char *payload);
void worldtime_window_push(const char *payload);
void home_refresh_settings(void);
// Select on the "Send?" screen.
void home_confirm_send(int32_t request_id);
// Sends words as if they'd been said, or listens again ("Did you mean..." screen).
void home_send_text(const char *text);
// Back on the transcript check screen: nothing is sent.
void home_transcript_dropped(void);
void home_talk(void);
// The phone has turned Quiet Time on: start listening.
void home_quiet_ready(void);
// Hermes answered the question home is waiting on: open the chat screen with it.
void home_handle_chat(int32_t request_id, const char *question, const char *answer);

// Bedroq: the Hermes chat screen (chat.c).
void chat_window_open(const char *question, const char *answer);
// ok 0: a failure to show in place of the answer.
void chat_handle_answer(int32_t request_id, int ok, const char *text);
// Live tool/thinking step while waiting for a follow-up answer.
void chat_handle_progress(int32_t request_id, const char *text);
// What was said for a follow-up (home owns the one dictation session).
void chat_window_open_thread(int index, const char *title);
void chat_handle_history(int32_t request_id, const char *text);
bool comm_open_thread(int index, int32_t request_id);
bool comm_request_threads(void);
bool comm_request_limits(bool refresh);
// Ramble long-form voice notes & raw Discord voice notes (ramble.c):
// action 0 cancel/discard, 1 save Ramble (Parakeet -> Obsidian), 2 save Voice note (ADPCM -> #voice-notes).
bool comm_ramble_action(int action, int32_t request_id);
void ramble_window_push(void);
void voice_note_window_push(void);
void ramble_handle_result(int32_t request_id, int ok, const char *headline, const char *body);
// Chats (threads.c).
void threads_list_push(void);
void threads_refresh(void);
void threads_set(const char *text);
// Limits (limits.c).
void limits_window_push(void);
void limits_set(const char *text);
void chat_dictation_done(DictationSessionStatus status, char *transcription);
void chat_send_followup(const char *text);
bool home_dictate_for_chat(void);

// Bedroq: notes saved from the watch, kept on it (notes.c).
void notes_init(void);
int notes_count(void);
void notes_add(const char *text);
void notes_list_push(void);

// The Down menu: Alarms, Timers, Reminders and Notes (menu.c).
void menu_window_push(void);
// One list: timers, alarms or reminders (lists.c).
void clock_list_push(ClockKind kind);

// Example prompts on the Up button (prompts.c).
#define PROMPTS_MAX 10
#define PROMPTS_MAX_TEXT 700
void prompts_init(void);
void prompts_set(const char *text);
int prompts_count(void);
const char *prompts_get(int index);

// Reply screen: a headline and an answer to read (reply.c).
void reply_window_push(const char *headline, const char *body);
// The same screen asking first: Select calls home_confirm_send(request_id), Back cancels.
void reply_window_push_confirm(const char *headline, const char *body, int32_t request_id);
// The same again for what you just said: Select calls home_send_text, Back home_transcript_dropped.
// Both check screens send by themselves after settings_auto_send() seconds unless a button is pressed.
void reply_window_push_transcript(const char *text);
void reply_window_push_followup(const char *text);

// "Did you mean..." (suggest.c): Up the alarm, Down the reminder, Select listens again.
void suggest_window_push(const char *headline, const char *label, const char *choices);

// Ringing screen (ring.c).
// text: the item's whole label (a reminder's words).
void ring_window_push(const ClockItem *item, const char *text);

// The sprite (sprite.c). The art is made by tools/mascot.py into resources/images/sprite_*.png.
typedef enum {
  SpriteIdle = 0,
  SpriteBlink,
  SpriteTalk,
  SpriteWave,
  SpriteListen,
  SpriteThinkA,  // hand on chin, eyes up-right
  SpriteThinkB,  // eyes up-left
  SpriteCheer,
  SpriteSad,
  SpriteFrameCount,
} SpriteFrame;
#if PBL_DISPLAY_WIDTH >= 200
#define SPRITE_PX 4
#else
#define SPRITE_PX 3
#define SMALL_RAM
#endif
#define SPRITE_W (24 * SPRITE_PX)
#define SPRITE_H (30 * SPRITE_PX)
Layer *sprite_layer_create(GPoint at, SpriteFrame frame);
void sprite_layer_set(Layer *layer, SpriteFrame frame);
void sprite_release(void);

// Animations (anim.c): a step called with 0 to 1000. It may come after its window has gone.
typedef void (*AnimStep)(int t);
void anim_start(uint32_t ms, uint32_t delay, AnimStep step);
int ease_back(int t);
int ease_out(int t);

// The confirmation card (card.c). `fields` comes from the phone, see capture.js: six lines, state,
// kind, headline, title, when, where. trouble replaces the last one. quick: leave the app after it.
void card_show(int32_t request_id, const char *fields, const char *trouble, bool quick);
bool card_showing(int32_t request_id);
void card_say(bool ok, const char *kind, const char *headline, const char *title, const char *where, bool quick);
void card_clock(ClockKind kind, time_t when, const char *label, bool quick);

// The task list (tasks.c).
void tasks_window_push(void);
void tasks_set(const char *text, bool open);
