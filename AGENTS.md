# AGENTS.md — Bedroq (Pebble Voice Assistant + Hermes)

Bedroq is a Pebble watchapp + bundled PebbleKit JS plugin (`hritsh/bedroq`, forked from Bucky) that connects a Pebble to the Hermes agent on the MacBook Air through `watch.hritish.com`, with Discord `#watch` as mirror and fallback.
Read `PICKUP.md` first. `docs/HANDOFF.md` has the full architecture, but its request flow predates the tunnel.

## Quick Commands

```bash
npm test                 # Run all Node unit tests (test/*.test.js)
./build.sh               # Generate secrets + build build/bedroq.pbw (Time 2 and Round 2)
./build.sh install       # Build and install onto connected Android phone over ADB (USB or wireless)
```

> **Always bump `"version"` in `package.json`** before reinstalling (`./build.sh install`), or the Pebble app may keep the cached `.pbw`.

## Wireless ADB Install

If the phone isn't plugged in by USB:
```bash
adb pair <phone-ip>:<pair-port> <6-digit-code>   # Once per Wi-Fi network (Wireless debugging -> Pair device)
adb connect <phone-ip>:<connect-port>            # Port shown on main Wireless debugging screen
./build.sh install
```

## Secrets (Never Commit)

`build.sh` reads `~/.config/hermes-watch/` (mode `600`) and generates two gitignored files:
- `src/plugin/index.js` (from `src/plugin/index.template.js` + `webhook`)
- `src/pkjs/secrets.js` (`readToken`, `hermesBotId`, `watchChannel`)

Never commit `src/plugin/index.js`, `src/pkjs/secrets.js`, or any token/webhook URL.

## Architecture At A Glance

- **Watch C code (`src/c/`):**
  - `home.c`: Clock, what's ahead, the mascot (`sprite.c`); while working, the heard words in a bubble and the live step along the bottom. Single shared `DictationSession` (also borrowed by `chat.c` via `home_dictate_for_chat()` — **never create a second `DictationSession`**, or both fire on follow-ups!).
  - `card.c`: The confirmation: every "saved", "set", "couldn't" goes through it. `CARD` is six lines (state 0 failed, 1 saved, 2 saving, 3 kept on the phone; kind; headline; title; when; where). Down undoes.
  - `tasks.c`: The Mac's task list, the Space included. A row's first field is its colour letter, then `s` for a step and `p` for on the Space (written in `tasks.js`). Rows are named to the phone by token + row number, so a tick on an old list can't hit the wrong task.
  - `anim.c`: One-line animations.
  - `chat.c`: Red header with mascot head over white chat-bubble page. Select dictates follow-ups; `CHAT: 4` updates the greyed tool-progress line under the typing dots; `CHAT: 3` loads thread history.
  - `threads.c`: Down-menu **Chats** screen listing recent `#watch` Discord threads.
  - `reply.c`: Two-tone reply screen (red header, white body) for weather/battery/errors.
  - `main.c`: AppMessage dispatch (`CHAT` 1=open, 2=follow-up answer, 3=history, 4=live tool progress; `CARD`, `RINGS`, `TASKS`, `STATS`), a queue for small messages (undo, ticks) that resends until they arrive, settings persistence, timeline pins, app glance.
  - `theme.c` / `brand.h`: Colors (`THEME_BG` = `GColorRed` on color watches).
- **Phone JS (`src/pkjs/`):**
  - `index.js`: Local intent parsing (timers, alarms, reminders, weather, battery, music, apps, messages, coin) + agent dispatch.
  - `when.js`: Dates and times out of what was said. `capture.js`: reminders, notes, tasks and ideas straight to the bridge's `/capture`, with an outbox, undo and the matching buzz on the watch. `tasks.js`: the task list. Only questions, repeating reminders and several-things-at-once reach the model.
  - `hermes.js`: Talks to the bridge (long poll, live steps); without it polls Discord `#watch` threads with the read-only bot (`POLL_MS = 1500`, `SETTLE_MS = 2000`), maps Hermes's edited-in-place progress bubbles to friendly labels via `progressStep()`, filters progress bubbles out of final replies & `openThread()` history, and summarizes approval prompts via `approvalNote()`.
- **Bundled plugin (`src/plugin/index.template.js`):** Posts `hermes ...`, `note ...`, `remind me ...` to `#watch` webhook with offline queue.
- **Mascot art (`tools/mascot.py`):** Generates pixel sprites (`resources/images/sprite_*.png`, `cloud_*.png`, `chat_head*.png`) for color (`emery`/`basalt`/`chalk`/`gabbro`) and B&W (`diorite`/`flint`).

## UI & Pebble Constraints

- **Targets:** `emery` and `gabbro`, big colour screens with 128 KB. `basalt`, `chalk`, `diorite`, `flint` were dropped in 0.9.0: they give an app 64 KB and 0.8.2 already ran out of it (no sprite, no microphone, or a crash at launch). The code still handles small, round and black and white screens; bringing them back means leaving features out there.
- **Reflective e-paper contrast:** Never put dark grey (`GColorDarkGray`) directly on `GColorRed` — it is ~1.4:1 and unreadable indoors. Use `theme_pill_bg()` (`GColorDarkCandyAppleRed`) + `theme_muted()` (`GColorWhite`) on red, or `GColorDarkGray` on white (chat screen).
- **No emojis in watch text:** Pebble system fonts render Unicode emojis as tofu boxes; strip non-ASCII symbols in `src/pkjs/hermes.js` before sending to the watch.
- **AppMessage buffer:** Inbox is 1536 bytes (`main.c`); clip `REPLY` to 1000 chars and `RESULT_TEXT` to 60 chars.

- **Emulator:** `pebble transcribe --emulator emery "words"` answers the next dictation. A build with the real secrets writes to the real list, so point `bridge-url` at a sandboxed bridge (`WATCH_BRIDGE_PORT`, `WATCH_BRIDGE_STATE`, `WATCH_BRIDGE_INBOX`, `TDX_DIR`). `/ask` always reaches the real Hermes.

## Companion Air Setup (`ssh air` or local on MacBook Air)

- `~/.local/bin/watch-bridge.py`: source is `air/watch-bridge.py` in the private homelab repo. Runs `tdx` in the phone's time zone (`X-Utc-Offset`), since the Air's clock is set elsewhere.
- `~/.hermes/plugins/watch-capture/__init__.py` (Discord fallback only): Intercepts `#watch` webhook posts, saves notes/todos/reminders to `~/vault/`, runs `fast_paths.json` shortcuts with zero LLM latency, and attributes webhook posts to the owner so Hermes emits live tool progress.
- `~/.hermes/plugins/watch-capture/fast_paths.json`: Auto-reloaded JSON rules (TCP/shell shortcuts like `ping`, `lights off/on/color/dim`, `t3 limits`, `t3 threads`). No Hermes restart needed on edit.
- `~/.hermes/config.yaml`: `#watch` (`1583338841987616798`) `channel_prompts`, `openai-codex` primary (`gpt-6-luna`), OpenRouter `fallback_providers`.
- `~/.agents/skills/t3-code/SKILL.md` + `~/.local/bin/t3watch`: Hermes skill & helper CLI to inspect/start/message T3 Code threads and check provider usage limits.
