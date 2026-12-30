# AGENTS.md — Bedroq (Pebble Voice Assistant + Hermes)

Bedroq is a Pebble watchapp + bundled PebbleKit JS plugin (`hritsh/bedroq`, forked from Bucky) that connects a Pebble to the Hermes agent on the MacBook Air through `watch.hritish.com`, with Discord `#watch` as mirror and fallback.
Read `PICKUP.md` first. `docs/HANDOFF.md` has the full architecture, but its request flow predates the tunnel.

## Quick Commands

```bash
npm test                 # Run all Node unit tests (test/*.test.js)
./build.sh               # Generate secrets + build build/bedroq.pbw for all 6 Pebble platforms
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
  - `home.c`: Clock, pixel-art mascot + thought cloud (`sprite.c`), dark-red status pill (`theme_pill_bg()` / `theme_muted()`), single shared `DictationSession` (also borrowed by `chat.c` via `home_dictate_for_chat()` — **never create a second `DictationSession`**, or both fire on follow-ups!).
  - `chat.c`: Red header with mascot head over white chat-bubble page. Select dictates follow-ups; `CHAT: 4` updates the greyed tool-progress line under the typing dots; `CHAT: 3` loads thread history.
  - `threads.c`: Down-menu **Chats** screen listing recent `#watch` Discord threads.
  - `reply.c`: Two-tone reply screen (red header, white body) for weather/battery/errors.
  - `main.c`: AppMessage dispatch (`CHAT` 1=open, 2=follow-up answer, 3=history, 4=live tool progress), settings persistence, timeline pins, app glance.
  - `theme.c` / `brand.h`: Colors (`THEME_BG` = `GColorRed` on color watches).
- **Phone JS (`src/pkjs/`):**
  - `index.js`: Local intent parsing (timers, alarms, reminders, weather, battery, music, apps, messages, coin) + agent dispatch.
  - `hermes.js`: Polls Discord `#watch` threads with the read-only bot (`POLL_MS = 1500`, `SETTLE_MS = 2000`), maps Hermes's edited-in-place progress bubbles to friendly labels via `progressStep()`, filters progress bubbles out of final replies & `openThread()` history, and summarizes approval prompts via `approvalNote()`.
- **Bundled plugin (`src/plugin/index.template.js`):** Posts `hermes ...`, `note ...`, `remind me ...` to `#watch` webhook with offline queue.
- **Mascot art (`tools/mascot.py`):** Generates pixel sprites (`resources/images/sprite_*.png`, `cloud_*.png`, `chat_head*.png`) for color (`emery`/`basalt`/`chalk`/`gabbro`) and B&W (`diorite`/`flint`).

## UI & Pebble Constraints

- **6 target platforms:** `basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro`. Every C change must compile cleanly for both `PBL_COLOR` and B&W (`!PBL_COLOR`), round (`PBL_ROUND`) and rectangular, small (`144x168`) and large (`200x228`).
- **Reflective e-paper contrast:** Never put dark grey (`GColorDarkGray`) directly on `GColorRed` — it is ~1.4:1 and unreadable indoors. Use `theme_pill_bg()` (`GColorDarkCandyAppleRed`) + `theme_muted()` (`GColorWhite`) on red, or `GColorDarkGray` on white (chat screen).
- **No emojis in watch text:** Pebble system fonts render Unicode emojis as tofu boxes; strip non-ASCII symbols in `src/pkjs/hermes.js` before sending to the watch.
- **AppMessage buffer:** Inbox is 1536 bytes (`main.c`); clip `REPLY` to 1000 chars and `RESULT_TEXT` to 60 chars.

## Companion Air Setup (`ssh air` or local on MacBook Air)

- `~/.hermes/plugins/watch-capture/__init__.py`: Intercepts `#watch` webhook posts, saves notes/todos/reminders to `~/vault/`, runs `fast_paths.json` shortcuts with zero LLM latency, and attributes webhook posts to the owner so Hermes emits live tool progress.
- `~/.hermes/plugins/watch-capture/fast_paths.json`: Auto-reloaded JSON rules (TCP/shell shortcuts like `ping`, `lights off/on/color/dim`, `t3 limits`, `t3 threads`). No Hermes restart needed on edit.
- `~/.hermes/config.yaml`: `#watch` (`1583338841987616798`) `channel_prompts`, `openai-codex` primary (`gpt-6-luna`), OpenRouter `fallback_providers`.
- `~/.agents/skills/t3-code/SKILL.md` + `~/.local/bin/t3watch`: Hermes skill & helper CLI to inspect/start/message T3 Code threads and check provider usage limits.
