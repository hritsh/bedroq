# Pick up here (2026-12-30)

**State:** 0.9.0 is built and checked in the emulator, not installed. The watch still has 0.8.2. The bridge on the Air is already updated and works with both.

**Next:** when the phone is reachable: `adb connect 100.66.17.124:5555`, then `./build.sh install`. Then on the watch: one reminder with a time, one note, one question with a follow-up, tick a task.

**Traps:** raise `version` before installing again or the phone keeps the old build. Only Time 2 and Round 2 are built now (memory, see `AGENTS.md`). A build with the real secrets in the emulator writes to the real task list. `watch-bridge.py` is edited in the homelab repo (`air/`), then copied to the Air.
