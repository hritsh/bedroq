# bedroq

talk to my home server from a pebble watch. it's a fork of [bucky](https://github.com/blacklava2002/Bucky), wired up to a [hermes agent](https://github.com/NousResearch/hermes-agent) running on a macbook air at home.

| home | thinking | chat | menu | ramble | limits | world time |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| ![home](docs/screenshots/home.png) | ![thinking](docs/screenshots/thinking.png) | ![chat](docs/screenshots/chat.png) | ![menu](docs/screenshots/menu.png) | ![ramble](docs/screenshots/ramble.png) | ![limits](docs/screenshots/limits.png) | ![world time](docs/screenshots/worldtime.png) |

timers, alarms, weather, music and texts stay on the watch and phone, like in bucky. anything else goes to hermes and comes back as a chat you can reply to.

## what i added

- **chat threads** with follow-ups, and a list to reopen old ones
- **notes, todos and reminders that skip the model.** waiting 10 seconds for an llm to save a grocery note was dumb, so they go straight into my obsidian vault
- **ramble:** up to 5 minutes of talking, transcribed at home and saved as a note. the watch's own dictation cuts off after a few seconds
- **limits:** how much of my claude and codex usage is left
- **world time**, worked out on the phone with no network
- **live progress**, so you can see it's checking your email and not stuck

## how it works

```mermaid
flowchart LR
  W[watch] <--> P[phone]
  P <--> T[tunnel]
  T <--> B[bridge at home]
  B --> F[shortcuts, no llm]
  B --> H[hermes]
  P -. if the tunnel is down .-> D[discord]
  D -.-> H
```

shortcuts like the lights take about 0.3 seconds. a real answer takes 3 to 5.

## building it

needs pebble sdk 4.44+ and node 18+.

```sh
npm test
./build.sh           # makes build/bedroq.pbw
./build.sh install   # installs over adb
```

it's built around my own setup, so it won't do much without a hermes server of your own. [docs/DETAILS.md](docs/DETAILS.md) has the config files, the server side, how it got here and everything that broke on the way.

## license

MIT ([LICENSE](LICENSE)), except the files from bobby, which are Apache 2.0 ([NOTICE](NOTICE), [licenses/bobby-apache-2.0.txt](licenses/bobby-apache-2.0.txt)). built on [bucky](https://github.com/blacklava2002/Bucky), inspired by [bobby](https://github.com/pebble-dev/bobby-assistant) and [billy](https://github.com/TomBolger/Billy).
