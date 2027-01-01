# Pick up here (2027-01-01)

**State:** 0.10.0 (the Space, Due soon, steps) is built and seen in both emulators, but not on the watch: the phone's Wireless debugging was off. The watch still runs 0.9.1. The bridge on the Air is already the new one.

**Next:** turn on Wireless debugging, connect, `./build.sh install`. Then on the watch: hold Select in Tasks and open The Space, say "put the essay on my space", one reminder with a time, one question with a follow-up.

**Traps:** raise `version` before installing again or the phone keeps the old build. Only Time 2 and Round 2 are built now (memory, see `AGENTS.md`). A build with the real secrets in the emulator writes to the real task list. `watch-bridge.py` is edited in the homelab repo (`air/`), then copied to the Air. Port 5555 closes when the phone restarts: turn on Wireless debugging, find its port (30000 to 49999), connect, then `adb tcpip 5555`.
