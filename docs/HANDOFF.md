# Bedroq + Hermes + T3 Code — Full Architecture & Handoff

> Since 0.9.0 reminders, notes and tasks skip this flow: the phone reads them and posts to the bridge's `/capture`. See `AGENTS.md`.

This document captures the full end-to-end setup for **Bedroq** (Pebble Flip voice assistant) connected to **Hermes** and **T3 Code** on Hritish's MacBook Air.

---

## 1. End-to-End Request Flow

```
Pebble Flip (Bedroq C watchapp)
  │  AppMessage (dictation transcript / follow-up / thread open)
  ▼
Android Phone (Pebble App — Bedroq PKJS + bundled plugin)
  │  POST webhook -> Discord #watch (1583338841987616798)
  │  GET /channels/<thread>/messages (read-only bot token, every 1.5s)
  ▼
Discord #watch (auto-threads every top-level post; thread_id == message_id)
  ▼
MacBook Air — Hermes Gateway (`~/.hermes/`)
  │  pre_gateway_dispatch hook: `~/.hermes/plugins/watch-capture/__init__.py`
  │    ├─ Slash commands from webhook -> dropped (security)
  │    ├─ "note / todo / idea / link ..." -> saved to ~/vault/Inbox/*.md + ✅ + delete thread
  │    ├─ "remind me ..." -> appended to ~/vault/reminders.md (watch-ringing ones skip Hermes ping)
  │    ├─ "hermes <fast_path>" -> runs `fast_paths.json` (TCP/shell) -> replies directly in thread (~1-2s, no LLM)
  │    └─ "hermes <question>" -> rewrites prefix, sets source as owner (`is_bot = False`) -> Hermes Agent
  ▼
Hermes Agent (primary: `openai-codex` `gpt-6-luna`, fallback: OpenRouter `nvidia/nemotron-3.5-lightning`, `anthropic/claude-haiku-5.5`)
  │  Emits live edited-in-place tool-progress bubble -> Bedroq maps via `progressStep()` -> watch loading pill / chat typing line
  │  Posts final 1-2 line plain-text reply -> Bedroq opens/updates Chat screen
```

---

## 2. Repository Map (`hritsh/bedroq`)

### Watch C code (`src/c/`)
- `main.c`: AppMessage inbox/outbox, settings persistence, timeline pins, app glance, wakeup handler. Routes `MESSAGE_KEY_CHAT`:
  - `1`: Open chat screen with Home's question + Hermes answer (`home_handle_chat`)
  - `2`: Follow-up final answer or error (`chat_handle_answer`)
  - `3`: Thread history from Chats (`chat_handle_history`)
  - `4`: Live tool-progress label for an active follow-up (`chat_handle_progress`)
- `home.c`: Clock, mascot sprite + pixel thought cloud (`sprite_think_a/b`, `cloud_1/2/3`), dark-red rounded loading pill (`s_pill` + `s_main`), Up quick prompts, Down menu, Select dictation. Owns the **one** `DictationSession` (borrowed by `chat.c` via `home_dictate_for_chat()`).
- `chat.c`: Chat bubble screen (red header with mascot head, white body, red user bubbles right, grey Hermes bubbles left). While waiting on a follow-up, shows 3 animated typing dots + a single `GColorDarkGray` `GOTHIC_14` tool-progress line underneath.
- `threads.c`: **Chats** list (first row in Down menu). Lists up to 12 recent `#watch` Discord threads; selecting one loads recent messages into `chat.c` and sets `CHAT_KEY` so follow-ups go into that thread.
- `menu.c`: Down menu — Chats, Alarms, Timers, Reminders, Notes.
- `reply.c`: Two-tone reply screen (red header, white body) for non-chat answers (weather, phone battery, confirmations, errors).
- `theme.c` & `brand.h`: Default Bedroq palette (`GColorRed` bg, `GColorBlack` clock/fg, `GColorDarkCandyAppleRed` pill bg, `GColorWhite` muted pill text).
- `clock.c`, `lists.c`, `ring.c`, `notes.c`, `prompts.c`, `suggest.c`, `sprite.c`: Local timers/alarms/reminders, notes cache, quick prompts, sprite loader.

### Phone JS (`src/pkjs/` & `src/plugin/`)
- `src/pkjs/index.js`: Main router (local clock/weather/battery/music/apps/messages/notes/reminders vs agent plugins).
- `src/pkjs/hermes.js`:
  - `awaitReply()`: Polls Discord every `1500ms`, settles after `2000ms` of quiet once a non-progress Hermes message appears, streams tool steps via `stillWaiting(step)`, times out at `150s`.
  - `progressStep()` / `friendlyStep()`: Detects Hermes's emoji-prefixed progress bubble, strips emojis/markdown, maps raw tools/CLI commands to friendly watch labels (e.g. `Checking email...`, `Searching: ...`, `Checking notes...`), and returns `null` for real replies (including `⏰` cron reminders and `☀️` weather replies).
  - `approvalNote()`: Shortens Hermes command-approval prompts to `"Needs your OK in Discord to run:\n<cmd>"` and surfaces immediately.
  - `listThreads()` / `openThread()`: Lists `#watch` threads (skipping notes/todos/reminders) and loads history (skipping progress bubbles).
- `src/plugin/index.template.js`: Bundled agent/notes/reminders plugin posting to Discord `#watch` webhook with offline queue in `secureStorage`.

### Tools & Tests
- `tools/mascot.py`: Regenerates all pixel-art sprites, thought clouds, and chat head PNGs.
- `test/*.test.js`: 160 Node unit tests (`npm test`), including `test/bedroq-plugin.test.js`.
- `build.sh`: Injects `~/.config/hermes-watch/{webhook,readbot-token,hermes-bot-id,watch-channel}` into gitignored `src/plugin/index.js` and `src/pkjs/secrets.js`, runs `pebble build`, and optionally `pebble install build/*.pbw --adb`.

---

## 3. MacBook Air Configuration

- **Hermes config:** `~/.hermes/config.yaml`
  - `discord.free_response_channels`: `"1583202265639035001,1583338841987616798"` (`#hermes`, `#watch`)
  - `discord.free_response_auto_thread: true`
  - `discord.allow_bots: "all"`, `bots_require_inline_mention: false`
  - `discord.channel_prompts["1583338841987616798"]`: Watch-optimized prompt (1–2 short lines, plain text, no markdown/links, answer facts/math directly, 1 `web_search` for live info, `spark` CLI directly for mail/calendar, max ~2 tool calls, never run terminal/code for simple questions, cronjob for timed reminders).
  - `model`: `openai-codex` / `gpt-6-luna`
  - `fallback_providers`: OpenRouter `nvidia/nemotron-3.5-lightning`, then `anthropic/claude-haiku-5.5` (API key in `~/.hermes/.env`, $1/week budget cap).
- **Watch capture plugin:** `~/.hermes/plugins/watch-capture/` (git repo)
  - `__init__.py`: `pre_gateway_dispatch` hook.
  - `fast_paths.json`: Live-reloaded (by mtime) JSON rules for instant zero-LLM shortcuts (`ping`, LED lights via TCP `127.0.0.1:47321`, T3 Code `t3watch` limits/threads/projects).
- **T3 Code integration:**
  - T3 Code desktop + server runs on the Air (`~/.t3/bin/t3`, port `3773`, T3 Connect enabled, linked with the Pro).
  - `~/.local/bin/t3watch`: Fast stdlib Python CLI wrapping `t3 thread`, `statev2.sqlite`, `~/.t3/caches/*.json`, and OpenRouter key budget.
  - `~/.agents/skills/t3-code/SKILL.md` (symlinked at `~/.claude/skills/t3-code`): Teaches Hermes how to list/inspect/start/follow-up/watch T3 Code threads and check provider rate limits in 1 tool call.
- **Restarting Hermes after plugin/config edits:**
  ```bash
  ~/.local/bin/hermes gateway restart
  ```
  (Note: `fast_paths.json` reloads automatically without restarting Hermes.)

---

## 4. Hard-Won Gotchas (Don't Re-Introduce!)

1. **One `DictationSession` only:** Creating a second session in `chat.c` caused both home and chat callbacks to fire on every follow-up, spawning duplicate chats or `"Couldn't reach the phone"`. Always borrow home's session via `home_dictate_for_chat()`.
2. **`_is_watch_post` must check `raw.channel.id`:** Because `free_response_auto_thread: true` creates the thread *before* `pre_gateway_dispatch`, `event.source.chat_id` is already the new thread ID, not `WATCH_CHANNEL`. Top-level `#watch` posts have `str(raw.channel.id) == WATCH_CHANNEL`; follow-ups posted inside a thread have `raw.channel.id == thread_id`.
3. **No `PyYAML` in Hermes plugin loader:** Keep `watch-capture` strictly Python standard library (`json`, `asyncio`, `re`, etc.).
4. **Never allow webhook `/` commands:** Since `watch-capture` sets `event.source.user_id = owner` and `is_bot = False` so Hermes emits live tool progress, any webhook message starting with `/` (like `/approve`) MUST be skipped before `_as_owner()`.
5. **E-paper contrast:** `GColorDarkGray` on `GColorRed` is unreadable on Pebble's reflective screen. Always keep loading text inside `s_pill` (`GColorDarkCandyAppleRed` + `GColorWhite`).
6. **Bump `package.json` version:** Pebble's companion app skips updating cached watchapps if `"version"` didn't change.
7. **Secrets on Air vs Pro:** `~/.config/hermes-watch/` holds `webhook`, `readbot-token`, `hermes-bot-id`, and `watch-channel` (mode `600`). Copy them (never commit) when building `bedroq.pbw` on a new machine.
