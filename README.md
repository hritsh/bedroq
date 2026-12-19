<p align="center">
  <img src="store/icon-144.png" width="72" height="72" alt="bedroq icon" />
</p>

<h1 align="center">bedroq</h1>

<p align="center">
  a personal fork of <a href="https://github.com/blacklava2002/Bucky">bucky</a> for my pebble, wired up to a self-hosted <a href="https://github.com/NousResearch/hermes-agent">hermes</a> agent running on an always-on macbook air.
</p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="home screen" width="135" />
  <img src="docs/screenshots/thinking.png" alt="thinking animation" width="135" />
  <img src="docs/screenshots/chat.png" alt="chat bubbles" width="135" />
  <img src="docs/screenshots/menu.png" alt="down menu" width="135" />
  <img src="docs/screenshots/limits.png" alt="graphical limits" width="135" />
</p>

---

## what is this?

i wear a pebble and already run a hermes agent on my old macbook air (which also controls my room's bluetooth led strip, watches my obsidian vault, checks spark mail/calendar, and runs t3 code).

[bucky](https://github.com/blacklava2002/Bucky) is already great for local watch stuff — timers, alarms, reminders, weather, music, phone battery, finding my phone — but for actual ai agents it could only fire off a one-way message and say "Sent". you couldn't read replies, ask follow-ups, see what the agent was doing, or do anything custom.

so i forked it and turned it into **bedroq**: press select, talk to hermes, watch what tools it's running, read the reply in a chat thread, ask follow-ups, check my claude/codex usage bars, flip reasoning effort on the fly, or trigger instant shortcuts without waiting on an llm.

---

## how it got here

this didn't start out with a cloudflare tunnel or a chat screen — it evolved one annoyance at a time:

1. **v0.1 — discord `#watch` webhook + read-only bot.**
   the simplest way to reach the air from anywhere (without keeping tailscale on my phone 24/7) was discord. a bundled plugin posts dictated text to a private `#watch` webhook, hermes auto-threads it and replies, and bedroq polls that thread with a separate read-only bot token. notes and reminders went to the same channel, and if my phone was offline it queued them in `secureStorage` and flushed them later.
2. **v0.1.5 — bypassing the llm for notes & reminders.**
   waiting 10 seconds for an llm just to save a grocery note was silly. i wrote a `watch-capture` plugin on the air that intercepts `note`, `todo`, `idea`, `link`, and `remind me` posts deterministically, drops them straight into `~/vault/Inbox/` or `~/vault/reminders.md`, reacts with ✅, and deletes the thread. timed reminders also get set locally on the watch so they actually ring on my wrist instead of double-pinging discord.
3. **v0.2 — chat bubbles, follow-ups, and pixel art.**
   reading black text on a red screen was awful, so replies went two-tone (red header, white body) and hermes answers became a proper chat screen with red/grey bubbles and select-to-follow-up in the same discord thread. along the way i hit two fun bugs: having a second `DictationSession` in the chat screen made *both* home and chat fire on every follow-up (opening duplicate chats), and hermes's bot loop guard was silently dropping webhook follow-ups because discord treats webhooks as bots. i also ditched the janky hand-raising loading loop for custom pixel art (`tools/mascot.py`) — she rests her chin on her fist with a little pixel thought cloud.
4. **v0.3 — chats history, live tool progress, and e-paper contrast.**
   added a **Chats** list to the down menu so i can jump back into past `#watch` threads. then i made `watch-capture` attribute webhook posts to my discord user (while blocking any `/` commands for safety) so hermes emits live tool-progress updates. bedroq parses those into friendly single-line labels (`Checking email...`, `Searching: ...`, `Checking T3 Code...`). dark grey on red turned out completely unreadable on pebble's reflective screen indoors, so the waiting line moved into a darker red pill with regular white text. also wired up `fast_paths.json` on the air for zero-llm shortcuts (bluetooth led lights, `t3watch` threads/limits) and registered `bedroq` itself as a t3 code project on the air.
5. **v0.4 — touch scrolling, sketchybar-style limits, and voice confirm.**
   enabled pebble os touch navigation (`app_touch_navigation_enable(true)`), added a **Limits** screen modeled after my desktop sketchybar popup (orange claude bars, cyan codex bars, green openrouter bar, % left + white vertical even-pace tick + reset countdown), and added a **Confirm voice** toggle right in the watch menu after pebble stt mixed devanagari hindi script into an english whatsapp message. also filtered out hermes's `"Plugins updated automatically"` banners after one hijacked a reply.
6. **v0.5 — cutting dead wait & dynamic reasoning effort.**
   profiled a real turn and found ~3.5s of pure wasted wait (discord's 1s text-batching debounce + bedroq's 2s settle timer after hermes had already answered). zeroed both out for normal short replies, added menu wrap-around cycling, and put a live **Reasoning** cycle (`None` / `Low` / `Medium` / `High`) right in the down menu that updates hermes's `config.yaml` with no restart.
7. **v0.6 — permanent cloudflare tunnel + keeping discord thread continuity.**
   even after trimming wait timers, discord's webhook post + auto-thread + polling still added ~2.3s of transport tax on every turn (2.6s for a simple `ping` fast path vs 0.27s direct). so i spun up a permanent named cloudflare tunnel (`watch.hritish.com`) in front of a tiny python bridge on the air (`watch-bridge.py`) that talks directly to hermes's local `api_server` on `127.0.0.1:8642`. fast paths, limits, and reasoning switches now take ~0.3s, everything stays logged as native sessions in the hermes app, *and* `watch-bridge` mirrors Q&A into `#watch` threads in parallel (seeding context into `watch-capture` so i can still open any watch thread in discord and keep talking). if the tunnel ever goes down, bedroq falls back to discord automatically.

---

## architecture

```mermaid
flowchart TB
    W["Pebble Watch (Bedroq C app)"] <-->|"AppMessage (BLE)"| P["Android Pebble App (PKJS + bundled plugin)"]

    P -->|"Primary: HTTPS + Bearer (~0.3s fast / ~3-5s LLM)"| CF["Cloudflare Tunnel (watch.hritish.com)"]
    P -.->|"Fallback + Notes/Reminders + Chats list"| DC["Discord #watch (webhook + read-only bot)"]

    subgraph AIR["MacBook Air (always on)"]
        direction TB
        CF --> WB["watch-bridge.py (:9125)"]
        WB -->|"GET /limits"| LIM["t3watch limits (RAM cache)"]
        WB -->|"POST /reasoning"| CFG["~/.hermes/config.yaml"]
        WB -->|"POST /ask (fast path)"| FP["fast_paths.json (LEDs, ping, t3watch)"]
        WB -->|"POST /ask (LLM)"| API["Hermes api_server (:8642)"]
        WB -.->|"parallel mirror + history handoff"| DC

        DC <--> GW["Hermes Gateway + watch-capture"]
        GW -->|"note / todo / remind me"| OBS["Obsidian ~/vault/"]
        GW -->|"fast_paths.json"| FP
        API --> DB[("~/.hermes/state.db (Hermes App)")]
        GW --> DB
    end
```

### how a turn + discord continuation works

```mermaid
sequenceDiagram
    participant Watch as Bedroq (Watch + Phone)
    participant Bridge as watch-bridge.py (Air)
    participant Hermes as Hermes api_server
    participant Discord as Discord #watch

    Watch->>Bridge: POST /ask (via watch.hritish.com)
    alt matches fast_paths.json (lights, ping, t3 limits)
        Bridge-->>Watch: 200 { done: true, reply } (~0.3s, no LLM)
    else needs Hermes
        Bridge-->>Watch: 200 { done: false, run_id }
        par run Hermes & open Discord thread
            Bridge->>Hermes: POST /v1/chat/completions (X-Hermes-Session-Id)
        and
            Bridge->>Discord: webhook post "hermes [w] <question>" (auto-threaded)
        end
        Hermes-->>Bridge: final reply (saved in state.db / Hermes app)
        Bridge-->>Watch: GET /run/:id -> completed + reply
        Bridge->>Discord: post reply as hermez + save Q&A for handoff
    end
    Note over Discord,Hermes: Later, replying in Discord injects prior watch Q&A once via watch-capture so Hermes keeps full context.
```

---

## what's on the watch

- **home:** clock on top, pixel mascot below, up for example prompts, select to talk, down for the menu. while waiting, a dark-red pill under the clock shows friendly tool labels (`Checking email...`, `Reading webpage...`, `Starting T3 thread...`).
- **chat:** red header + white chat page. select asks a follow-up in the same thread, up/down (or touch swipe) scrolls, back closes.
- **down menu** (wraps top ↔ bottom, touch-scrollable on `emery`/`flint`/`gabbro`):
  - **Chats** — last 12 `#watch` conversations; select opens the thread with history and lets you keep talking
  - **Limits** — sketchybar-style graphical bars for claude (orange), codex (cyan), and openrouter (green), showing % left, reset countdown, and a white vertical pace tick; select forces a live refresh
  - **Alarms / Timers / Reminders / Notes** — local watch lists + timeline pins + live countdown glance
  - **Reasoning** — cycles hermes's `reasoning_effort` live (`None (fastest)` / `Low` / `Medium` / `High`)
  - **Confirm voice** — toggles the "Send this?" confirmation screen for both home dictations and chat follow-ups
- **still does all the bucky stuff:** timers, alarms, weather, phone battery, music controls, app launcher, find my phone, coin flip, beeper/messages, quick launch, quiet time while listening, settings backup/restore.

---

## the macbook air side

everything runs as lightweight `LaunchAgent`s on the air (`ssh air`):

| what | where on air | what it does |
| --- | --- | --- |
| **watch bridge** | `~/.local/bin/watch-bridge.py` (`com.hritish.watch-bridge`) | listens on `127.0.0.1:9125` behind cloudflare; serves `/limits`, `/reasoning`, `/ask`, `/run/:id`, mirrors to discord |
| **cloudflare tunnel** | `~/.local/bin/run-watch-tunnel` (`com.hritish.watch-tunnel`) | permanent named tunnel (`air-watch`) routing `watch.hritish.com` → `127.0.0.1:9125` |
| **watch-capture** | `~/.hermes/plugins/watch-capture/__init__.py` | hermes hook for obsidian notes/reminders, discord fallback fast paths, `[w]` mirror skip, discord thread handoff |
| **fast paths** | `~/.hermes/plugins/watch-capture/fast_paths.json` | live-reloaded json regex rules (lights over tcp `127.0.0.1:47321`, `ping`, `t3watch` shortcuts, `reasoning <level>`) |
| **t3watch cli** | `~/.local/bin/t3watch` + `~/.agents/skills/t3-code/SKILL.md` | lists/starts/watches t3 code threads on the air and pulls live claude, codex (`chatgpt.com/backend-api/wham/usage`), and openrouter limits |
| **limits fallback** | `~/.local/bin/t3limits-sync` (`com.hritish.t3limits-sync`) | patches one discord snapshot message every 2 min as fallback if the tunnel is down |
| **hermes config** | `~/.hermes/config.yaml` | `gpt-6-luna` on `openai-codex` primary, openrouter fallbacks (`nemotron-3.5-lightning`, `claude-haiku-5.5`), local `api_server` on `8642`, `#watch` prompt (plain text, romanized hinglish, confirm before sending messages) |

---

## build & install

needs pebble sdk 4.44+ (`pebble-tool` 5.1+) and node 18+. builds for all 6 mic pebbles (`basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro`).

```sh
npm test             # 162 phone/plugin unit tests
./build.sh           # injects secrets from ~/.config/hermes-watch/ and builds build/bedroq.pbw
./build.sh install   # builds and installs onto phone over adb (usb or wireless)
```

always bump `"version"` in `package.json` before reinstalling, otherwise the pebble app can hang onto the cached `.pbw`.

### secrets (`~/.config/hermes-watch/`, chmod 600)

`build.sh` writes these into gitignored `src/plugin/index.js` and `src/pkjs/secrets.js`:

- `webhook` — discord `#watch` webhook url
- `readbot-token` — read-only discord bot token (chats + fallback)
- `hermes-bot-id` — hermes bot user id
- `watch-channel` — `#watch` channel id
- `limits-msg-id` — discord snapshot message id (fallback)
- `bridge-token` — bearer token for `https://watch.hritish.com`

### wireless adb

```sh
adb pair <phone-ip>:<pair-port> <6-digit-code>   # once per wifi network (keep the pairing popup open)
adb devices                                      # auto-connects over mdns
./build.sh install
```

### pulling bucky updates

```sh
git fetch upstream && git merge upstream/main
```

---

## repo layout

| path | what |
| --- | --- |
| `src/c/main.c` | startup, touch nav opt-in, settings persistence, appmessage router, wakeups, pins, glance |
| `src/c/home.c` | clock, mascot + thought cloud, dark-red loading pill, single shared `DictationSession` |
| `src/c/chat.c` | chat bubbles, follow-ups, typing dots + grey tool-progress line |
| `src/c/limits.c` | sketchybar-style graphical usage limits screen |
| `src/c/threads.c` | down → chats list |
| `src/c/menu.c` | wrap-around down menu |
| `src/c/reply.c` | two-tone reply screen & "Send this?" confirmation (home, follow-ups, messages) |
| `src/c/theme.c`, `src/c/brand.h` | red/black colors and e-paper contrast helpers |
| `src/pkjs/hermes.js` | `watch.hritish.com` client, discord fallback, friendly tool labels, notice filter, limits formatter, chats |
| `src/pkjs/index.js` | bucky intent router, settings sync, appmessage retry queue |
| `src/plugin/index.template.js` | bundled discord plugin + offline queue |
| `tools/mascot.py` | generates all pixel sprites, clouds, and menu icons |
| `config.html` | phone settings page |
| `AGENTS.md`, `docs/HANDOFF.md` | context + handoff notes so t3 code on the air can work on bedroq itself |

---

## stuff that bit me (so i don't break it again)

- **only one `DictationSession`:** `chat.c` borrows `home.c`'s session (`home_dictate_for_chat()`). adding a second one made both fire on every follow-up.
- **e-paper contrast:** `GColorDarkGray` on `GColorRed` looks fine in a mockup and completely disappears indoors on a real pebble. keep waiting text white inside the `GColorDarkCandyAppleRed` pill.
- **no emojis or devanagari on watch:** pebble's system fonts render them as empty boxes. `hermes.js` strips progress emojis and `#watch`'s prompt forces romanized hinglish.
- **don't create the discord thread manually in `watch-bridge`:** hermes's `free_response_auto_thread` already creates one on webhook posts; creating it twice makes discord spawn a second `"🧵 Thread created by Hermes"` thread.
- **no PyYAML in hermes's plugin loader:** keep `watch-capture` pure python stdlib (`fast_paths.json`, not yaml).

---

## license & credits

MIT ([LICENSE](LICENSE)), with bobby-derived parts under Apache 2.0 ([NOTICE](NOTICE), [licenses/bobby-apache-2.0.txt](licenses/bobby-apache-2.0.txt)). built on [Bucky](https://github.com/blacklava2002/Bucky), inspired by [Bobby](https://github.com/pebble-dev/bobby-assistant) and [Billy](https://github.com/TomBolger/Billy).
