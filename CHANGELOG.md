# Changelog

Newest first, 150 lines at most; older entries move to `docs/archive/`.

## 2027-01-01 · The Space on your wrist (0.10.0)
The Tasks screen follows bedroq's Space: same tasks, same colours, steps tucked under their task.
- **Lists:** The Space and Due soon join Today, Inbox, Tomorrow, This week and Late. Hold Select to switch. It opens on the last one used.
- **Colours:** the box says how close a task is, as on the Mac: red is late, orange within hours, yellow today, green tomorrow, blue this week.
- **Steps:** shown under their task, and ticked off on their own.
- **Put on the Space / Take off the Space:** in the same menu, or by voice: "put the essay on my space", "what's due soon".
- **Checked:** 244 tests, and the Time 2 and Round 2 emulators against a sandboxed list. Voice for the new lists is tested in code only. Installed on the watch, where it starts without errors; the new lists are not yet tried there.

## 2026-12-31 · Easier to read (0.9.1)
The main screen is white on deep red instead of black on bright red. Replies, Chats and empty lists follow.
- **Checked:** the main screen in the Time 2 and Round 2 emulators.

## 2026-12-30 · Cards, tasks and a new look (0.9.0)
Say it and see exactly what was saved, for when, and where it went.
- **Reminders and notes:** go straight into bedroq on the Mac. Notes also go to Notes. Days and times are read on the phone, so the card is instant.
- **Undo:** press Down on the card.
- **Tasks:** the Mac's list on the watch. Tick things off, move them to tomorrow, or say "tick off..." and "move ... to Friday".
- **Kept in step:** a reminder finished or moved on the Mac stops or moves on the watch. Done on a ringing reminder ticks it off the Mac.
- **Offline:** kept on the phone and sent once, later.
- **Look:** new mascot who blinks, cheers and sulks; animated cards; live steps while the agent works; a coin that flips.
- **Fixed:** follow-ups landing in the wrong conversation, double sends after a timeout, today and tomorrow being off because of the Air's clock.
- **Removed:** the older small watches. The app had already outgrown their memory and didn't work there.
- **Checked:** 242 tests, and the main flows in the Time 2 and Round 2 emulators against a sandboxed copy of the real list. Installed on the watch 2026-12-31, where it starts without errors; speech and the flows are not yet tried there.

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
