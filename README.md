# Bedroq

A Pebble voice assistant wired to a self-hosted [Hermes Agent](https://github.com/NousResearch/hermes-agent) on a home MacBook Air, forked from [Bucky](https://github.com/blacklava2002/Bucky). Press Select and talk: timers, alarms, reminders, weather, music, battery and texts stay on the watch/phone like Bucky, and everything else goes to Hermes and comes back as a chat thread on the watch.

<p align="center">
  <img src="docs/screenshots/home.png" alt="Home screen" width="140">
  <img src="docs/screenshots/thinking.png" alt="Thinking pose with pixel cloud" width="140">
  <img src="docs/screenshots/chat.png" alt="Hermes chat screen" width="140">
  <img src="docs/screenshots/menu.png" alt="Down menu" width="140">
  <img src="docs/screenshots/limits.png" alt="Graphical AI usage limits" width="140">
</p>

## Architecture

Everything routes through a permanent Cloudflare Tunnel (`watch.hritish.com`) straight to the Air for low latency, with Discord `#watch` acting as the archive, Chats list, offline fallback and continuation surface.

```
Pebble Flip (src/c/)
  │  AppMessage (dictation, follow-ups, Chats, Limits, settings)
  ▼
Android Pebble App (src/pkjs/ + bundled src/plugin/)
  │
  ├── Primary (~0.3s fast paths, ~3–5s LLM turns)
  │     HTTPS + Bearer token → Cloudflare Tunnel (watch.hritish.com)
  │     ▼
  │   MacBook Air: watch-bridge.py (127.0.0.1:9125)
  │     ├── GET  /limits      → RAM-cached t3watch limits (Claude, Codex, OpenRouter)
  │     ├── POST /reasoning   → live edit of agent.reasoning_effort in config.yaml
  │     ├── POST /ask (fast)  → fast_paths.json (TCP lights, ping, t3watch) — no LLM
  │     └── POST /ask (LLM)   → local Hermes api_server (127.0.0.1:8642, state.db)
  │                               └── in parallel: mirrors Q&A into a Discord #watch thread
  │
  └── Fallback, notes, reminders & Chats history
        Discord #watch webhook + read-only bot
        ▼
      MacBook Air: Hermes Gateway + watch-capture plugin
        ├── "note / todo / idea / link …" → ~/vault/Inbox/<title>.md (no LLM)
        ├── "remind me …"                 → ~/vault/reminders.md (+ watch alarm if timed)
        ├── fast_paths.json               → instant reply in thread (no LLM)
        ├── Discord thread follow-ups     → seeds watch-bridge history once, continues in Hermes
        └── Offline queue                 → held in secureStorage, flushed in order on reconnect
```

Every LLM turn runs inside Hermes (`~/.hermes/state.db`), so it shows up in both the Hermes app and Discord `#watch`. If you open that thread in Discord later and reply there, `watch-capture` hands over the prior watch turns automatically so Hermes keeps the context. If the Cloudflare tunnel is ever unreachable, Bedroq falls back to posting and polling through Discord.

## Watch screens

- **Home screen:** black clock on a red background, pixel mascot (`tools/mascot.py`), and an action bar (Up = quick prompts, Select = talk, Down = menu). While waiting for Hermes, she rests her chin on her fist under an animated thought cloud and a dark-red pill shows the current tool step (`Checking email...`, `Searching: ...`, `Checking T3 Code...`).
- **Chat screen:** red header with her head over a white bubble page (your words right in red, Hermes left in grey). Press Select to ask a follow-up in the same conversation; pulsing dots and a greyed single-line status show while Hermes works. Markdown link citations and Hermes system banners are stripped before rendering.
- **Reply screen:** two-tone red header + white body for local answers (weather, phone battery) and confirmation prompts.
- **Down menu** (wraps from top to bottom and supports Pebble OS touch scrolling on `emery`/`flint`/`gabbro`):
  - **Chats:** last 12 Hermes conversations from `#watch`. Select loads the thread history into the chat screen so you can scroll back or ask a follow-up.
  - **Limits:** graphical quota bars modeled after the desktop SketchyBar popup — Claude in orange, Codex in cyan, OpenRouter in green, filled by **% left** with a white vertical **even-pace tick** and reset countdown. Select forces a live pull; no LLM involved.
  - **Alarms / Timers / Reminders / Notes:** local watch lists (timed reminders also ring on the watch and get saved to Obsidian `reminders.md` without double-pinging Discord).
  - **Reasoning:** cycles Hermes's `reasoning_effort` live (`None (fastest)` → `Low` → `Medium` → `High`) without restarting the gateway; synced with phone settings.
  - **Confirm voice:** toggles the "Send this?" confirmation check for both Home dictations and Chat follow-ups, synced with phone settings.

## Companion Air setup

These live on the always-on MacBook Air (`ssh air`) and back the watchapp:

| Path (Air) | Role |
| --- | --- |
| `~/.local/bin/watch-bridge.py` | HTTP bridge on `127.0.0.1:9125` (`com.hritish.watch-bridge`). Handles `/limits`, `/reasoning`, fast paths, `/ask` → Hermes `api_server` (`127.0.0.1:8642`), and parallel Discord thread mirroring. |
| `~/.local/bin/run-watch-tunnel` | Permanent named Cloudflare Tunnel (`air-watch`, `com.hritish.watch-tunnel`) exposing `watch.hritish.com` → `127.0.0.1:9125`. |
| `~/.hermes/plugins/watch-capture/__init__.py` | Hermes `pre_gateway_dispatch` hook: files notes/todos/reminders into `~/vault/`, drops `/` commands from the webhook, runs `fast_paths.json` on Discord fallback, skips `[w]` mirrored posts, and hands bridged history to Discord thread continuations. |
| `~/.hermes/plugins/watch-capture/fast_paths.json` | Live-reloaded JSON regex rules (no restart needed) for zero-LLM commands: `ping`, LED lights (`127.0.0.1:47321` TCP), `t3 limits`, `t3 threads`, `t3 projects`, `t3 show`, `reasoning <level>`. |
| `~/.local/bin/t3watch` | Stdlib Python CLI for T3 Code on the Air (`projects`, `threads`, `show`, `start`, `send`, `watch`, `limits`). Pulls live Claude cache, live Codex OAuth quota (`chatgpt.com/backend-api/wham/usage`), and OpenRouter weekly budget. |
| `~/.local/bin/t3limits-sync` | LaunchAgent (`com.hritish.t3limits-sync`, every 2 min) keeping a single Discord snapshot message updated as the offline-from-tunnel fallback for Limits. |
| `~/.agents/skills/t3-code/SKILL.md` | Teaches Hermes to drive T3 Code threads (including self-developing `~/projects/bedroq`) in one `t3watch` call. |
| `~/.hermes/config.yaml` | Primary model `openai-codex` (`gpt-6-luna`), OpenRouter fallbacks (`nvidia/nemotron-3.5-lightning`, `anthropic/claude-haiku-5.5`), `#watch` channel prompt (1–2 lines plain text, Romanized Hinglish transliteration, mandatory confirmation before outgoing messages/emails), `text_batch_delay_seconds: 0`, `plugins.auto_apply: false`. |

## Build and install

Needs Pebble SDK 4.44+ / `pebble-tool` 5.1+ and Node 18+. Targets all 6 microphone Pebbles: `basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro`.

```sh
npm test             # phone-side and plugin tests (162 tests)
./build.sh           # inject secrets and build build/bedroq.pbw
./build.sh install   # build and install to the phone over ADB (USB or wireless)
```

Bump `"version"` in `package.json` before reinstalling, or the Pebble app may keep the cached `.pbw`.

### Secrets (`~/.config/hermes-watch/`, mode `600`)

`build.sh` reads these into gitignored `src/plugin/index.js` and `src/pkjs/secrets.js`; nothing private is committed.

| File | Used for |
| --- | --- |
| `webhook` | Discord `#watch` webhook URL |
| `readbot-token` | Read-only Discord bot token (Chats + Discord fallback) |
| `hermes-bot-id` | Hermes's Discord user ID |
| `watch-channel` | `#watch` channel ID (auto-detected from webhook if omitted) |
| `limits-msg-id` | Discord snapshot message ID (fallback for Limits) |
| `bridge-token` | Bearer token for `https://watch.hritish.com` |
| `bridge-url` | Optional override (defaults to `https://watch.hritish.com`) |

### Wireless ADB

```sh
adb pair <phone-ip>:<pair-port> <6-digit-code>   # once per Wi-Fi network (keep dialog open)
adb devices                                      # auto-connects via mDNS
./build.sh install
```

### Upstream Bucky

Bedroq keeps everything from [Bucky](https://github.com/blacklava2002/Bucky) (local timers, alarms, timeline pins, app glance, weather, phone battery, music, app launcher, Beeper/Messages, coin flip, Quick Launch, Quiet Time while listening, transcript log, settings backup/restore). Pull upstream changes with:

```sh
git fetch upstream && git merge upstream/main
```

## Layout

| Path | What |
| --- | --- |
| `src/c/main.c` | Launch, touch navigation opt-in, settings persistence, AppMessage routing, wakeups, pins, app glance |
| `src/c/home.c` | Clock, pixel mascot + thought cloud, dark-red loading pill, shared `DictationSession` (borrowed by `chat.c`) |
| `src/c/chat.c` | Hermes chat bubbles, follow-up dictation, animated typing dots + live tool-progress line |
| `src/c/threads.c` | Down → Chats list of recent `#watch` threads |
| `src/c/limits.c` | Down → Limits graphical bars (% left, even-pace tick, reset countdown) |
| `src/c/menu.c` | Wrap-around Down menu (Chats, Limits, Alarms, Timers, Reminders, Notes, Reasoning, Confirm voice) |
| `src/c/reply.c` | Two-tone reply screen and "Send this?" confirmation screen (Home + Chat follow-ups + messages) |
| `src/c/theme.c`, `src/c/brand.h` | Red/black theme, e-paper contrast helpers (`theme_pill_bg`, `theme_muted`) |
| `src/c/clock.c`, `lists.c`, `ring.c`, `notes.c`, `prompts.c`, `suggest.c`, `sprite.c` | Local timers/alarms/reminders, saved notes, Up prompts, "Did you mean...", sprite loader |
| `src/pkjs/hermes.js` | `watch.hritish.com` bridge client + Discord fallback, `progressStep` friendly labels, `isNotice` filter, `cleanReply`, `formatLimits`, Chats loader |
| `src/pkjs/index.js` | Intent router, local Bucky features, settings sync, AppMessage retry queue |
| `src/plugin/index.template.js` | Bundled Hermes/notes/reminders plugin with `secureStorage` offline queue |
| `tools/mascot.py` | Pixel-art generator for sprites, thought clouds, chat head and menu icons |
| `config.html` | Phone settings page (agent, confirm voice, reasoning effort, prompts, aliases, colors, log, backup) |
| `AGENTS.md`, `docs/HANDOFF.md` | Agent context and full operational handoff for self-development on the Air |

## Notes and gotchas

- **One dictation session only:** `home.c` owns the single `DictationSession` and `chat.c` borrows it via `home_dictate_for_chat()`. Creating a second session causes both callbacks to fire on follow-ups.
- **No non-Latin text on Pebble:** system fonts render Devanagari and emojis as tofu boxes; `hermes.js` strips progress emojis/markdown and Hermes's `#watch` prompt transliterates Hinglish to Latin script.
- **E-paper contrast:** dark grey directly on red disappears indoors without the backlight, so home loading text sits inside a `GColorDarkCandyAppleRed` pill with regular white text.
- **Pebble app permissions:** `package.json` requests Internet access for `discord.com` and `watch.hritish.com`; approve both once in the Pebble app if prompted.

## License and credits

MIT License ([LICENSE](LICENSE)), except the Bobby-derived parts under Apache 2.0 ([NOTICE](NOTICE), [licenses/bobby-apache-2.0.txt](licenses/bobby-apache-2.0.txt)). Built on [Bucky](https://github.com/blacklava2002/Bucky), inspired by [Bobby](https://github.com/pebble-dev/bobby-assistant) and [Billy](https://github.com/TomBolger/Billy).
