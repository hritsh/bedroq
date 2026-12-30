# Pick up here (2026-12-31)

**State:** 0.9.1 is installed on the watch and starts cleanly. The bridge on the Air matches it. Not tried by hand on the watch yet.

**Next:** on the watch: one reminder with a time, one note, one question with a follow-up, tick a task. Fix what turns up.

**Traps:** raise `version` before installing again or the phone keeps the old build. Only Time 2 and Round 2 are built now (memory, see `AGENTS.md`). A build with the real secrets in the emulator writes to the real task list. `watch-bridge.py` is edited in the homelab repo (`air/`), then copied to the Air. Port 5555 closes when the phone restarts: turn on Wireless debugging, find its port (30000 to 49999), connect, then `adb tcpip 5555`.
