# Bedroq, the long version

A fork of [Bucky](https://github.com/blacklava2002/Bucky) for Pebble, wired to a self-hosted [Hermes Agent](https://github.com/NousResearch/hermes-agent) on an always-on MacBook Air. Local commands (timers, alarms, reminders, weather, music, battery, app launcher, Beeper texts) stay on the watch and phone. Everything else goes to Hermes and comes back as a chat thread on the watch.

| Home | Thinking | Chat | Menu | Ramble | Limits | World Time |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| ![Home](screenshots/home.png) | ![Thinking](screenshots/thinking.png) | ![Chat](screenshots/chat.png) | ![Menu](screenshots/menu.png) | ![Ramble](screenshots/ramble.png) | ![Limits](screenshots/limits.png) | ![World Time](screenshots/worldtime.png) |

## How it got here

1. **Discord webhook + read-only bot (`0.1.x`).** Bucky only sent one-way messages to agent plugins and couldn't display answers. To reach the Air from anywhere without keeping Tailscale on the phone, a bundled plugin posted transcripts to a private Discord `#watch` webhook, Hermes auto-threaded and answered, and Bedroq polled that thread with a separate read-only bot token. Offline posts queued in `Pebble.secureStorage` and flushed in order on reconnect.
2. **Deterministic Obsidian capture (`0.1.5`; since `0.9.0` this is only the Discord fallback, and captures go to the bridge's `/capture`).** Waiting 10 s for an LLM to save a grocery note made no sense. A `watch-capture` hook on the Air intercepts `note`, `todo`, `idea`, `link`, and `remind me` posts, writes directly to `~/vault/Inbox/` or `~/vault/reminders.md`, reacts with a checkmark, and deletes the thread. Timed reminders also set locally on the watch so they ring on the wrist without double-pinging Discord.
3. **Chat threads, follow-ups, and pixel art (`0.2.x`).** Black text on red was unreadable, so replies switched to a red header over a white body, and Hermes answers became a chat bubble screen with Select to dictate follow-ups into the same thread. Two bugs turned up immediately: a second `DictationSession` in `chat.c` caused both Home and Chat to fire on every follow-up (fixed by borrowing Home's single session), and Hermes's bot loop guard dropped webhook follow-ups because Discord flags webhooks as bots. Replaced the hand-raising wait animation with custom pixel art (`tools/mascot.py`) — chin on fist under a pulsing pixel thought cloud.
4. **Chats list, tool progress, and fast paths (`0.3.x`).** Added a **Chats** row in the Down menu to reopen recent `#watch` threads. Had `watch-capture` attribute webhook posts to my Discord user (while dropping any `/` commands) so Hermes emits live tool-progress messages; Bedroq strips emojis/markdown into short labels (`Checking email...`, `Searching: ...`, `Checking T3 Code...`). Dark grey on red disappeared indoors on Pebble's reflective screen (~1.4:1 contrast), so waiting text moved into a dark-red pill (`GColorDarkCandyAppleRed`) with regular white text (~7.5:1). Added `fast_paths.json` on the Air for zero-LLM shortcuts (Bluetooth LED strip over local TCP, `t3watch` for T3 Code threads and quotas) and registered `bedroq` itself as a T3 Code project on the Air.
5. **Limits bars, touch scrolling, and voice confirmation (`0.4.x`).** Opted into Pebble OS touch navigation (`app_touch_navigation_enable(true)`), added a **Limits** screen modeled on my desktop SketchyBar popup (Claude orange, Codex cyan, OpenRouter green — % left, white vertical even-pace tick, reset countdown), and added a **Confirm voice** toggle to the Down menu after Pebble STT mixed Devanagari script into an English WhatsApp message. Also added a notice filter after Hermes's `"Plugins updated automatically"` banner hijacked a reply.
6. **Cutting dead wait and dynamic reasoning (`0.5.0`).** Profiling a real turn showed ~3.5 s of pure wait: Discord's 1 s text-batching sleep (`text_batch_delay_seconds`) plus Bedroq's 2 s settle timer after Hermes had already replied. Zeroed both for normal short replies, added wrap-around cycling to the Down menu, and added a **Reasoning** row (`None` / `Low` / `Medium` / `High`) that updates `agent.reasoning_effort` in `~/.hermes/config.yaml` with no restart.
7. **Permanent Cloudflare Tunnel with Discord mirroring (`0.6.0`).** Even after trimming wait timers, Discord webhook POST + auto-thread + read polling added ~2.3 s of transport overhead per turn (2.63 s for a `ping` fast path vs 0.27 s direct). Put a permanent named Cloudflare Tunnel (`watch.hritish.com`) in front of a small Python bridge on the Air (`watch-bridge.py`) talking directly to Hermes's loopback `api_server` (`127.0.0.1:8642`). Fast paths, Limits, and Reasoning now run in ~0.3 s, every LLM turn lands as a native session in the Hermes app (`state.db`), and `watch-bridge` mirrors Q&A into a `#watch` thread in parallel (handing context to `watch-capture` so any thread can still be continued in Discord). If the tunnel is unreachable, Bedroq falls back to Discord automatically.
8. **Instant World Time and hourly weather (`0.7.x`).** Added a zero-network IANA timezone screen (`"Milan time"`, `"what time is it in Chicago"`) with GMT offsets and a 24-hour day/night diff bar, plus hourly forecast, AQI, UV, and humidity lookups from Pebble's `weather/location` source.
9. **Ramble long-form voice notes via Parakeet (`0.8.0`).** Built-in Pebble `DictationSession` cuts off after a few seconds or brief pauses. Added a **Ramble** row in the Down menu that uses SDK 4.44's `mic_stream_to_phone_start()` to stream raw 16 kHz PCM to PebbleKit JS for up to 5 minutes with a live timer, uploads over `watch.hritish.com/ramble` (no Tailscale needed), transcribes on the Air with `parakeet-unified-en-0.6b-Q8_0.gguf` via a short-lived `transcribe.cpp` Metal binary (~0.45 s warm, zero idle RAM), and writes directly to `~/vault/Inbox/` with a `#watch` log mirror.
10. **High-quality compressed Discord voice notes + auto-transcript (`0.8.1`–`0.8.2`).** Added a **Voice note** row in the Down menu sharing the same 5-minute raw mic streamer. Initially compressed to 4-bit IMA-ADPCM + 24 kbps VoIP Opus, which crushed quiet watch speech (~−45 dBFS) down to ~13 dB SNR alongside start/stop vibration thumps. Switched to lossless 16 kHz PCM upload from the phone, removed the in-recording haptic pulses in `ramble.c`, and updated the Air to apply a single clean linear gain + 70 Hz high-pass into transparent **64 kbps VBR Ogg Opus (`-application audio`)** (`~7 KB/s`, ~2 MB for a full 5-min recording, well under Discord's 10 MB free limit) posted straight to Discord `#voice-notes`. A background thread on the Air then transcribes the recording via `air-transcribe --no-ctc` (Parakeet TDT 0.6B v3 + spelling-only vocab pass) and attaches the transcript directly to the Discord message (splitting overflow >1,900 chars into linked replies).

## Architecture

```mermaid
flowchart TB
    Watch["Pebble Watch (src/c/)"] <-->|"AppMessage (BLE)"| Phone["Android Pebble App (src/pkjs/ + src/plugin/)"]

    Phone -->|"Primary: HTTPS + Bearer (~0.3s fast / ~3-5s LLM)"| CF["Cloudflare Tunnel (watch.hritish.com)"]
    Phone -.->|"Fallback, Notes/Reminders, Chats history"| Discord["Discord #watch (webhook + read-only bot)"]

    subgraph Air["MacBook Air (always on)"]
        direction TB
        CF --> Bridge["watch-bridge.py (:9125)"]
        Bridge -->|"GET /limits"| Limits["t3watch limits (RAM cache)"]
        Bridge -->|"POST /reasoning"| Config["~/.hermes/config.yaml"]
        Bridge -->|"POST /ask (fast)"| Fast["fast_paths.json (LEDs, ping, t3watch)"]
        Bridge -->|"POST /ask (LLM)"| API["Hermes api_server (:8642)"]
        Bridge -->|"POST /ramble (WAV)"| Parakeet["parakeet-transcribe (Parakeet 0.6B Metal)"]
        Parakeet --> Vault
        Bridge -->|"POST /voice-note (PCM -> 64k .ogg)"| VoiceCh["Discord #voice-notes"]
        Bridge -.->|"parallel thread mirror + handoff"| Discord

        Discord <--> GW["Hermes Gateway + watch-capture"]
        GW -->|"note / todo / remind me"| Vault["Obsidian ~/vault/"]
        GW -->|"fallback fast paths"| Fast
        API --> DB[("~/.hermes/state.db (Hermes App)")]
        GW --> DB
    end
```

### Turn flow and Discord continuation

```mermaid
sequenceDiagram
    participant Watch as Bedroq (Watch + Phone)
    participant Bridge as watch-bridge.py (Air)
    participant Hermes as Hermes api_server
    participant Discord as Discord #watch

    Watch->>Bridge: POST /ask
    alt matches fast_paths.json
        Bridge-->>Watch: 200 { done: true, reply } (~0.3s, no LLM)
    else needs Hermes
        Bridge-->>Watch: 200 { done: false, run_id }
        par run Hermes & open Discord thread
            Bridge->>Hermes: POST /v1/chat/completions (X-Hermes-Session-Id)
        and
            Bridge->>Discord: webhook POST "hermes [w] <question>" (auto-threaded)
        end
        Hermes-->>Bridge: final reply (saved in state.db)
        Bridge-->>Watch: GET /run/:id -> completed + reply
        Bridge->>Discord: post reply as hermez + store Q&A for handoff
    end
    Note over Discord,Hermes: Replying in Discord later injects prior watch Q&A once via watch-capture so Hermes keeps context.
```

## Watch screens

- **Home:** big clock, pixel mascot, Up = example prompts, Select = talk, Down = menu. While waiting, a dark-red pill under the clock shows the active tool step (`Checking email...`, `Reading webpage...`, `Starting T3 thread...`).
- **Chat:** red header with her head over a white bubble page. Select dictates a follow-up in the same thread; Up/Down or touch swipes scroll.
- **World Time:** ask `"what time is it in <city/country/timezone>"` (e.g. Chicago, Milan, Germany, Munich, Tokyo) for an instant local lookup (zero network, automatic DST) showing both clocks, GMT offsets, day boundary (`-1d`/`+1d`), and a 24-hour day/night timeline graphic with the time-diff badge.
- **Down menu** (wraps top to bottom, touch-scrollable on `emery`, `flint`, `gabbro`):
  - **Chats:** last 12 `#watch` threads; Select loads history and continues the conversation.
  - **Ramble:** raw watch mic streaming (`mic_stream_to_phone_start`, up to 5 min) with a live timer. Select stops and uploads to `watch.hritish.com/ramble` → local Parakeet 0.6B on the Air → Obsidian `~/vault/Inbox/` + on-watch Notes list. Back cancels.
  - **Voice note:** same 5-minute raw mic streamer, uploaded as lossless 16 kHz PCM WAV to `watch.hritish.com/voice-note` → linear gain normalization + 70 Hz high-pass into 64 kbps VBR Ogg Opus (`-application audio`, ~7 KB/s) posted to Discord `#voice-notes`, with an auto-transcript attached to the message asynchronously via `air-transcribe --no-ctc`. Back cancels.
  - **Limits:** Claude (orange), Codex (cyan), OpenRouter (green) — % remaining bar, white vertical even-pace tick, reset countdown. Select forces a live refresh.
  - **Alarms / Timers / Reminders / Notes:** local watch lists with timeline pins and live app-glance countdowns.
  - **Reasoning:** cycles `None (fastest)` / `Low` / `Medium` / `High` live on Hermes; synced with phone settings.
  - **Confirm voice:** toggles the "Send this?" check for both Home dictations and Chat follow-ups; synced with phone settings.

Everything from Bucky still works unchanged (weather — now with hourly time queries like `"temp at 6pm"`, AQI, UV, and humidity — phone battery, music, app launcher, Find My Phone, Beeper/Messages with aliases, coin flip, Quick Launch, Quiet Time while listening, transcript log, settings backup/restore).

## Air setup

| Path on Air | What |
| --- | --- |
| `~/.local/bin/watch-bridge.py` | HTTP bridge on `127.0.0.1:9125` (`com.hritish.watch-bridge`). Serves `/limits`, `/reasoning`, `/ask`, `/run/:id`, `/ramble`, `/voice-note`, and mirrors to `#watch`. |
| `~/.local/bin/parakeet-transcribe` | Short-lived C CLI linking `transcribe.cpp` (`libtranscribe.dylib` + Metal) against `~/.t3/userdata/speech/models/parakeet-unified-en-0.6b-Q8_0.gguf` (~0.45 s warm, frees RAM on exit). |
| `~/.local/bin/run-watch-tunnel` | Permanent named Cloudflare Tunnel `air-watch` (`com.hritish.watch-tunnel`), routing `watch.hritish.com` to `127.0.0.1:9125`. |
| `~/.hermes/plugins/watch-capture/__init__.py` | `pre_gateway_dispatch` hook: Obsidian notes/reminders, Discord fallback fast paths, `/` command block, `[w]` mirror skip, Discord continuation context handoff. |
| `~/.hermes/plugins/watch-capture/fast_paths.json` | Reloaded on mtime (no restart): `ping`, LED lights (`127.0.0.1:47321` TCP), `t3 limits`, `t3 threads`, `t3 projects`, `t3 show`, `reasoning <level>`. |
| `~/.local/bin/t3watch` | CLI for T3 Code on the Air (`projects`, `threads`, `show`, `start`, `send`, `watch`, `limits`). Reads Claude cache, live Codex OAuth quota (`chatgpt.com/backend-api/wham/usage`), and OpenRouter budget. |
| `~/.local/bin/t3limits-sync` | Runs every 2 min (`com.hritish.t3limits-sync`) to patch a Discord snapshot message used as the Limits fallback if the tunnel is down. |
| `~/.agents/skills/t3-code/SKILL.md` | Gives Hermes single-call access to `t3watch` (including starting threads on `~/projects/bedroq`). |
| `~/.hermes/config.yaml` | Primary `openai-codex` (`gpt-6-luna`), OpenRouter fallbacks (`nvidia/nemotron-3.5-lightning`, `anthropic/claude-haiku-5.5`), loopback `api_server` on `8642`, `#watch` prompt (1–2 lines plain text, Romanized Hinglish, confirm before outgoing messages), `text_batch_delay_seconds: 0`, `plugins.auto_apply: false`. |

## Build and install

Needs Pebble SDK 4.44+ (`pebble-tool` 5.1+) and Node 18+. Targets `emery` and `gabbro` since 0.9.0.

```bash
npm test             # 173 unit tests
./build.sh           # inject secrets and build build/bedroq.pbw
./build.sh install   # build and install over ADB (USB or wireless)
```

Bump `"version"` in `package.json` before reinstalling, or the Pebble app may keep the cached `.pbw`.

`build.sh` reads `~/.config/hermes-watch/` (mode `600`) into gitignored `src/plugin/index.js` and `src/pkjs/secrets.js`:

| File | Purpose |
| --- | --- |
| `webhook` | Discord `#watch` webhook URL |
| `readbot-token` | Read-only Discord bot token (Chats + Discord fallback) |
| `hermes-bot-id` | Hermes Discord bot user ID |
| `watch-channel` | `#watch` channel ID (auto-detected from webhook if omitted) |
| `limits-msg-id` | Discord snapshot message ID (Limits fallback) |
| `bridge-token` | Bearer token for `https://watch.hritish.com` |
| `bridge-url` | Optional override (defaults to `https://watch.hritish.com`) |

Wireless ADB (once paired per Wi-Fi network, keeping the phone's pairing dialog open):

```bash
adb pair <phone-ip>:<pair-port> <6-digit-code>
adb devices
./build.sh install
```

Pulling upstream Bucky changes:

```bash
git fetch upstream && git merge upstream/main
```

## Layout

| Path | What |
| --- | --- |
| `src/c/main.c` | Launch, touch nav opt-in, settings persistence, AppMessage routing, wakeups, pins, glance |
| `src/c/home.c` | Clock, pixel mascot + thought cloud, dark-red loading pill, shared `DictationSession` |
| `src/c/chat.c` | Chat bubbles, follow-up dictation, typing dots + grey tool-progress line |
| `src/c/limits.c` | SketchyBar-style graphical Limits screen |
| `src/c/ramble.c` | Long-form Ramble & Voice note recorder using SDK 4.44 `mic_stream_to_phone_start()` |
| `src/c/worldtime.c` | Instant graphical World Time screen with 24h day/night diff bar |
| `src/c/threads.c` | Down → Chats list |
| `src/c/menu.c` | Wrap-around Down menu |
| `src/c/reply.c` | Two-tone reply screen and "Send this?" confirmation |
| `src/c/theme.c`, `src/c/brand.h` | Red/black palette and e-paper contrast helpers |
| `src/pkjs/ramble.js` | `audiostream` PCM buffer, PCM & IMA-ADPCM WAV encoders, `/ramble` & `/voice-note` uploader |
| `src/pkjs/worldtime.js` | Local zero-network IANA timezone lookup and formatter |
| `src/pkjs/hermes.js` | `watch.hritish.com` client, Discord fallback, friendly tool labels, notice filter, limits formatter, Chats |
| `src/pkjs/index.js` | Local intent router, settings sync, AppMessage retries |
| `src/plugin/index.template.js` | Bundled Discord plugin with offline queue |
| `tools/mascot.py` | Pixel-art generator for sprites, thought clouds, chat head, menu icons |
| `config.html` | Phone settings page |
| `AGENTS.md`, `docs/HANDOFF.md` | Agent context and operational handoff for self-development on the Air |

## Notes

- **Single `DictationSession`:** `chat.c` borrows `home.c`'s session (`home_dictate_for_chat()`). A second session fires both callbacks on follow-ups.
- **No non-Latin glyphs on Pebble:** system fonts render Devanagari and emojis as empty boxes; `hermes.js` strips progress emojis and `#watch`'s prompt enforces Romanized Hinglish.
- **No manual thread creation in `watch-bridge`:** Hermes's `free_response_auto_thread` already creates the thread on webhook posts; calling `POST /messages/{id}/threads` races it and causes a duplicate `"Thread created by Hermes"` thread.
- **Stdlib only in `watch-capture`:** Hermes's plugin loader doesn't ship PyYAML, so fast paths live in `fast_paths.json`.

## License

MIT ([LICENSE](../LICENSE)), except Bobby-derived files under Apache 2.0 ([NOTICE](../NOTICE), [licenses/bobby-apache-2.0.txt](../licenses/bobby-apache-2.0.txt)). Built on [Bucky](https://github.com/blacklava2002/Bucky), inspired by [Bobby](https://github.com/pebble-dev/bobby-assistant) and [Billy](https://github.com/TomBolger/Billy).
