# PhoneBox v0.9.29 compared with phonebox-safe

Analyzed 2026-11-23 from `ersinkoc/phonebox` at commit `b1886ea` (MIT licence).

## How this was checked

- **Android app:** `PhoneBox-0.9.29.apk`, SHA-256 matched the release checksum, inspected statically with REA.
- **Agent, panel, settings, docs:** read from the repository source.
- **Not done:** nothing from the project was run. The live demo was not opened, the 69 MB Windows agent zip was not
  inspected (its source was read instead), and REA's resource decoder was unavailable because apktool is not installed.
- "Have" means phonebox-safe has the main capability. It does not mean every option matches.

## At a glance

| | PhoneBox 0.9.29 | phonebox-safe |
|---|---|---|
| Widgets | 131 | 39, plus one per camera |
| Page templates | 30 | 0 (built-in default pages) |
| Grid | 12 x 6 | 8 x 6 |
| Phone client | Native Android app (Android 5+) around a WebView | Chrome tab |
| Desktop | Windows, Linux, macOS; .NET 10; tray icon | Node agent; Windows is what we run |
| Languages | 23 for the README, panel locale files for many | English |
| API routes | About 114 | Far fewer, deliberately small |
| Rule triggers | About 20 kinds, with effects on the phone | One: a pushed value equals X, runs a shortcut |
| Styles | 5 colour themes, plus appearance controls | 4 distinct styles |

About 34 of their 131 widgets are covered by something we have, so **about 97 are missing**. We have one they do not:
**Prayer times**.

## Missing features

### 1. Automation and page behaviour

| Feature | What it does | Needs | Size |
|---|---|---|---|
| Rich rules | When: app running or in front, mic or camera in use, media playing, calendar event, CPU high, away from keyboard, time window, value thresholds, stale value, battery low, network slow. Then: show a page, notify, push a value, run a shortcut | Agent, Settings | L |
| Calm page switching | Countdown with Stay / Go now, waits while you touch the panel, priorities, returns afterwards | Panel | M |
| Return to home page when idle | Per-page time limit | Panel | S |
| Rule limits | Days, hours, "lasts N seconds", rest time, priority, Test button, pause all for an hour | Agent, Settings | M |
| Rules widget | Which rules hold now, with pause | Panel | S |
| Page buttons, page overview | Tap or slide on the dots, named page bar, long-press overview of all pages | Panel | S |

### 2. Controls for the PC

| Feature | What it does | Needs | Size |
|---|---|---|---|
| Richer shortcuts | Key combinations, typed text, macro chains with waits, on/off keys that show state | Agent | M |
| Trackpad | Move the cursor, tap, drag, two-finger scroll and right-click | Agent, Panel | M |
| Panic mute, push-to-talk | One tap mutes outputs and mics; hold to talk | Agent | S |
| Audio devices | Switch outputs and inputs, per-device volume, balance, audio profiles, ducking | Agent (Windows audio) | M |
| Media extras | Choose the player, seek bar, shuffle/repeat, cover art, sleep timer | Agent | M |
| Monitor brightness | DDC/CI control | Agent | M |
| Windows controls | Power plans, virtual desktops, window layouts, display profiles, screen off | Agent | M |
| App launcher | List and open installed apps, project launcher, snippets | Agent | M |
| App console | Keys that change with the app in front | Agent | L |
| Dev tools | Task runner with output, dev servers, services, GitHub workflows, script pad | Agent | L |
| Soundboard, radio | Play sounds or radio streams on the PC | Agent | M |
| Listen on phone | Hear PC audio on the phone | Agent, Panel | L |
| Wake-on-LAN | Key to wake another machine; phone can wake its own PC | Agent; phone side needs the native app | M |

### 3. Integrations

| Integration | Widgets or capability | Size |
|---|---|---|
| **AI coding** | Claude / Codex / Antigravity quotas, burn rate, live sessions (Claude Code, Codex, Cursor, OpenCode), **Allow / Deny permission prompts from the phone** | L |
| GitHub | Review requests, PRs with CI, notifications | M |
| OBS Studio | Status, scenes, sources, mixer, record, replay, transitions, virtual camera (8 widgets) | L |
| Home Assistant | Lights, switches, sensors, locks, covers, scenes | M |
| Spotify | Queue, playlists, save to library | M |
| Plex | Queue, playlists | M |
| Discord | Voice channel, mute/deafen, members, read-only chat | L |
| Steam | Friends, activity, library with covers, launch | M |
| Meetings | On-air light, meeting status, controls, timer | M |
| Synced lyrics (LRCLIB) | Current line lit as the song plays | M |
| MIDI, OSC, external mixers | Controller pads | M |
| RSS feeds | News from any feed | S |
| Immich / folder photo frame | Slideshow | M |

### 4. Everyday widgets

Month calendar, next-up countdown, date countdown, forecast, sun and UV, moon phase, checklist, counter, quote, text
label, big single gauge, single-value stat with sparkline, single large shortcut key, image or webcam snapshot,
spectrum analyzer, command output, custom HTML, and **Smart Stack** (up to 12 widgets rotating in one slot).

### 5. Phone features

| Feature | Needs |
|---|---|
| OLED burn-in protection: shift the panel a few pixels every 2 minutes | Browser is enough |
| Vibration on key presses and alerts | Browser is enough on Android Chrome |
| Portrait / landscape lock | Browser, in full screen |
| Volume keys turn pages | **Native app** |
| Real screen brightness; brightness follows the room; wave to wake | **Native app** |
| Screen pinning; panel as the phone's home screen so it survives a reboot | **Native app** |
| Quick Settings tile | **Native app** |
| Dictation typed into the PC | **Native app** (or limited browser speech) |
| Pair over Wi-Fi with a code or link, no USB and no certificate file | Agent and panel |
| Several phones with their own layouts; one phone switching between PCs | Agent |
| Battery care: hold 50-80% via smart plug or switchable USB hub | Agent, plus hardware |

### 6. Settings and project

Templates gallery, live preview with unsaved changes, page and widget export/import, duplicate page or widget, widget
search, per-page and per-widget appearance, tray icon, one-line installer, self-update, translations.

## Design

**Worth taking**

1. **One colour per metric.** CPU teal, GPU green, RAM violet, network amber, on every page. You learn the panel by colour.
   In our styles this should map to each style's palette; Dot Matrix would stay mostly monochrome.
2. **The chart as the tile's floor.** A sparkline runs edge to edge along the bottom of each stat. It replaces a meter
   and shows history as well as the current value.
3. **A real hero.** Huge, thin clock digits with a one-line status above them (PC, phone battery, what needs you).
4. **Now Playing.** Large cover art, a progress bar and one big round play button. This is their best-looking tile.
5. **Bigger keys with a colour identity.** A full-tile key with a tinted surface makes a deck readable from across the desk.
6. **Appearance controls.** Font, size, corners, spacing, border and shadow at global, page and widget level, with presets.
7. **Tile detail on tap**, such as session details and process sheets, keeps the main tile simple.

**Do not copy**

- Emoji as icons (ours are one drawn set).
- Uppercase tracked labels and glowing colour-tinted cards, which we removed in the Dot Matrix pass.
- 20 page dots; named pages or an overview scale better.
- One visual language for everything. Our four distinct styles are a real advantage.

## Where phonebox-safe is already ahead

Loopback-only main port, certificate-only Wi-Fi, one-time Settings sign-in, audit log, hold-to-confirm on power actions,
webhook rules limited to shortcuts marked safe, Prayer times, four distinct styles, and tile layouts that adapt per size.

Several of their features widen what a phone can do to the PC: custom HTML, the command widget, script pad, typed
snippets, app launching, process control and AI permission approvals. **Each should be off by default, set up only on
the PC, and audited** if we add it.

## Recommended order

1. **Panel-only wins (small):** burn-in shift, return home when idle, page overview, Smart Stack, big gauge, stat with
   chart floor, metric colours, checklist, counter, month calendar, countdown, forecast, sun and moon.
2. **Better Now Playing and sound:** cover art, seek, player choice, output switching, panic mute, push-to-talk.
3. **Rules 2.0:** new triggers, page switching with countdown, Rules widget.
4. **Controls:** key combinations and macros, trackpad, app launcher, Wake-on-LAN, monitor brightness.
5. **Integrations, in the order you use them:** AI sessions and quotas, GitHub, Home Assistant, Spotify, OBS, Steam, Discord.
6. **Settings:** templates, live preview, export/import, per-widget appearance.
7. **Native Android wrapper:** volume keys, brightness, kiosk, home screen, Quick Settings tile, phone-side Wake-on-LAN.

Their licence is MIT, so ideas and code can be reused with the copyright notice kept. Writing our own versions fits this
project's security rules better.
