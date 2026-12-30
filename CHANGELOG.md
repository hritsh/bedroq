# Changelog

Newest first, 150 lines at most; older entries move to `docs/archive/`.

## 2026-12-30 · Smaller voice notes (`c99c73f`, server side only)
Voice notes are posted as 64k Opus instead of FLAC, so long ones fit Discord's free limit. No new watch build needed.
- **Checked:** a 2 second test recording went through and was posted.

## 2026-12-24 · Voice notes you can hear (`8a1fe8e`, 0.8.2)
The phone sends full-quality sound and the watch no longer buzzes while recording.
- **Added in 0.8.1:** a Voice note item in the menu (`dfa0cd9`).

## 2026-12-20 · Ramble, world time and hourly weather (`1077745`, 0.7.0 to 0.8.0)
Talk for as long as you like and it is written down. Time in other places and hourly weather answer at once, without the agent.

## 2026-12-19 · Straight to the Air (`fd37367`)
The watch talks to the Air over a permanent tunnel. Discord is only the mirror, and the fallback if the tunnel is down.
- **Reasoning effort:** can be chosen from the menu (`1959614`, 0.5.0).
- **Speed:** short replies show at once (`e7a448b`, 0.4.3).

## 2026-12-18 · Limits screen, touch, and what the agent is doing (`62b7a28`, 0.3.5 to 0.4.1)
See how much AI use is left, scroll by touch, and read plain labels while the agent works.
