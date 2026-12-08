# Phone Deck: features after 1.0

Date: 27 Nov 2026. The owner picked all of these. Nothing is built yet.

Every new power that lets the phone act on the PC follows the project's rules: it's off by default, it's turned on in Settings on the PC, and every use goes into the audit log. Anything that needs administrator rights or a third-party helper says so in Settings and comes last in its phase.

## Phase A: the app on the phone (Android only, no PC changes)

**Status, 30 Nov: built and tested on the Nord N10.** The agent tests (275) and the panel and app builds pass.
- **What was tested on the phone:**
  - Presses tick: an 8 ms vibration was logged, and switches tick too.
  - The app picks up **Dim in a dark room**, and the light sensor listener is running. Actually dimming in a dark room wasn't checked.
  - The wake address arrived from the PC (its Ethernet card).
  - With the agent stopped, the panel hands over to the clock screen after about 3 failed checks. **Wake the PC** sent its packet; whether it powers on a sleeping PC wasn't tested.
  - With the agent back, the panel returns by itself.
  - Ink Wash's "Whatsapp" label fits.
- **Changed while testing:**
  - The wake switch was moved into the Power widget's settings; the "What else the phone can do" card turned out to be unused code.
  - The panel now marks `data-pc-away` on the page, so the app shows the clock screen even when the page stays open.
  - The panel checks the wake address again every 2 minutes.
- **Seen while testing:** after `scripts\stop.cmd`, adb commands on the PC can hang until the adb server is restarted. This is likely because the agent's adb child process is killed with it. Not fixed yet.
- **Haptics:** the panel's sheet has a new switch, **Vibrate on touch** (on by default where the phone can vibrate). Every press gives a light tick, and a held action that goes through gives a double pulse. The app has the VIBRATE permission.
- **Dark room:** the sheet has a new switch, **Dim in a dark room**, shown only in the app. The app reads it from the panel's own storage every 30 seconds; it's read-only, with still no bridge. Dimming waits for 6 seconds of steady darkness.
- **Clock screen:** the away screen is now a large clock with the date and the phone's battery, with the reconnect message beneath it.
- **Wake the PC:** Settings has a new switch, **Let phones wake this PC** (`wifi.wake`, off by default). When it's on, `GET /api/wake` gives a paired phone this PC's network card addresses. The panel saves them on the phone, and the app sends the magic packet itself (3 times, to the subnet broadcast and 255.255.255.255, port 9).
- **The Ink Wash label fix is done:** shortcut labels shrink to the button's width. This was checked in the Settings live preview.
- **Found while doing this:** Phase B's audio output switch and per-app mixer already exist (Settings › What else the phone can do › Music and sound).

- **Haptics:** a short buzz on each tile press, and a distinct one when a power action is confirmed. The panel asks for it through a `phonedeck://` link or a minimal message channel, still with no general JavaScript bridge. Off on phones without a vibrator.
- **Auto-dim by room light:** the light sensor dims the panel in a dark room. A setting picks the threshold, and it works alongside the night-dimming schedule.
- **Clock-only screen when the PC is away:** instead of "Waiting for the PC", show a large clock, the date and the phone's battery, with a quiet reconnect line.
- **Wake-the-PC button on that screen:** Wake-on-LAN sent by the phone itself (UDP magic packet, 6 × 0xFF and the MAC 16 times, to the broadcast address on port 9), so it works on home Wi-Fi without a relay. The MAC comes from the PC when pairing. Waking from outside the home is left for later (see the WoL memory: it needs a relay or Tailscale).

## Phase B: everyday PC controls (agent and panel)

- **Audio output switch:** speakers, headphones or headset in one tap (the Windows Core Audio default endpoint).
- **Per-app volume mixer:** a slider for each app playing sound (audio sessions).
- **Mic mute** with a big status light, plus **Discord mute and deafen** through Discord's own keybinds.
- **Monitor brightness:** DDC/CI for external monitors, WMI for laptops.

## Phase C: games (the Steam Deck ideas)

**Status, 30 Nov: partly done.**
- **Steam games:** done and tested on the Nord.
  - The `Steam` class (`agent/src/steam.ts`) reads only Steam's local files and the registry. It finds this PC's 5 games, newest first, skips Steam's own tools, and treats `c:/games` and `C:\Games` as one library.
  - Covers come from `library_600x900.jpg` or newer Steam's `<hash>/library_capsule.jpg`.
  - The **Steam games** widget is under Buttons and controls (`controls.steam`, off by default). Turning it on asks for the owner's "Check this" confirmation, because the phone can then start programs.
  - Tapping a cover starts the game through `steam://rungameid/<id>`. Only installed games can be started, and each start is audited. The running game is outlined and marked "Playing"; downloads show a progress bar.
  - Starting a game from the phone hasn't been tried yet, to avoid launching one unasked.
- **Game mode:** done, not yet tried with a real game. `/api/state` now includes `game` while a Steam game runs. The phone's sheet has **During a game: Stay here / Show page N**. The panel goes to that page while a game runs and back afterwards (unless the owner moved away meanwhile).
- **Game page (30 Nov, the owner's design):** a built-in last page whenever Steam games are on. Its page dot is the running game's own Steam icon, or a controller icon when idle.
  - **While playing:** the game's hero art and logo, "Playing for N min" (counted from when the agent first saw the game), and its size on disk. Below that, a performance strip (CPU, GPU, Temp, VRAM, RAM). On the right, Sound, Audio devices and the Steam library.
  - **When idle:** the last-played game's art with a **Play** button.
  - **Opens by itself:** `During a game` defaults to **Show the game page**, and it opens however the game was started, from the phone or straight from Steam on the PC (it reads Steam's RunningAppID). Games outside Steam (Battle.net, Epic and so on) aren't detected.
  - Art comes from `/api/steam/art?kind=hero|logo|icon|cover`.
  - **Tested on the Nord:** the idle page, the dot and the fit. With a game started from Steam on the PC, the owner confirmed it works: the page opens by itself, shows the game and goes back afterwards.
- **Game page, round 2 (30 Nov, "do everything"):**
  - **Done:**
    - Total playtime from `userdata/<account>/config/localconfig.vdf` (most recently used account), shown on both cards.
    - Session highlights: peak temp and average GPU and CPU, plus small CPU, GPU and temp graphs. They're kept on the phone at one sample every 10 s, for up to 2 hours.
    - A game-coloured accent, taken from the most colourful pixels of the art.
    - Quick buttons (`controls.gameKeys`, off by default, audited, 10 a minute at most): Steam screenshot F12, Game Bar clip Win+Alt+G and record Win+Alt+R, Steam overlay Shift+Tab, Discord mute Ctrl+Shift+M and deafen Ctrl+Shift+D. They're sent with `keybd_event` from a fixed table, with the script passed as `-EncodedCommand`.
    - **Quit game:** hold to confirm with a single-use token. It closes the game's windows, then ends whatever is still running from the game's own install folder after 8 s. The folder is passed in an environment variable, and quits are audited.
    - **Break reminder:** off, or after 1 h, 1.5 h, 2 h or 3 h, in the phone's sheet. It buzzes once and shows a quiet note.
  - **Tested:** the agent unit tests (284), the key script compiling, the folder matching (it only lists), and on the Nord the idle card with playtime and the tint.
  - **Not tested yet:** the quick buttons and Quit game with a game running. The quick buttons need the owner to turn them on in Settings.
  - **FPS (added the same day):** `controls.fps`, off by default.
    - It uses Intel PresentMon v2.6.0, the console exe, 980 KB. It was downloaded with the owner's OK into `%USERPROFILE%\.phonebox-safe\presentmon`. The Authenticode signature (Intel Corporation) is valid, and the file is pinned by SHA-256 for **Get the FPS helper** on other PCs.
    - It runs only while a Steam game runs, on that game's main window process. It reports FPS, the 1% low over 10 s and frame time (`agent/src/fps.ts`). FPS also gets a graph and an average in the highlights.
    - Windows lets only administrators and the **Performance Log Users** group read frame timing. **Allow FPS readings** adds the account to that group behind Windows' own prompt, and then the owner signs out and in again.
    - Steam's own FPS counter can't be used: it only draws on the game screen.
  - **Achievements and friends (same day):** done.
    - The owner's optional Steam Web API key goes in `feeds.steam.key`: checked as 32 hex characters, hidden in the change list, entered in the Steam games widget's settings.
    - The account id comes from `config/loginusers.vdf`. Requests go only to api.steampowered.com through the feeds gate, with achievements cached 5 minutes and friends 1 minute.
    - The game page shows "Achievements N / M" and a **Friends online** card (playing ones first). Pictures aren't fetched. PRIVACY.md says what leaves the PC.
  - **Not tested with real data yet:** FPS (needs the group step and sign-in), the key's online data (no key set), the quick buttons and Quit game.
- **Game page, round 3 (30 Nov, "do everything"): built, mostly not tried in a real game.** 298 agent tests pass.
  - **Anti-cheat:** research settled nothing, and detection misses games (Marvel Rivals ships no recognisable files), so button presses and FPS are off in EVERY game until ticked (`games.per.<id>.input` / `.fps`, marked dangerous). The agent enforces it. Presses also need the game to be the window in front.
  - **Quit / Force quit:** Quit only asks the game's windows to close. Force quit is a separate hold, offered 8 s later if the game is still there.
  - **Running check:** Steam's RunningAppID can be stale (seen 30 Nov, after a test of ours wrote it back). One of the game's own .exe files must really be running.
  - **Also:** session time survives agent restarts; play history (`games-history.json`, this PC only, can be turned off and cleared); the owner's own shortcuts (no Windows key) and per-game button sets; alerts for GPU temperature and FPS; music strip; screenshot thumbnail after pressing Screenshot; All games sheet with search, favourites and downloads; games from outside Steam added by .exe; separate, reorderable right sides for playing and idle; upright CSS.
  - **Not built:** real Discord mute state (needs Discord's own registered app), automatic Epic / GOG / Battle.net / Xbox detection (none installed to test against), upright in the Android app (locked to landscape by the owner's choice).
- **Game page, round 4 (30 Nov):** the Settings preview gets unsaved game settings and recovers after a refusal; the sound tile's slider always shows on the game page, with a Mixer; games are added with Windows' file picker or a folder scan (`agent/src/game-scan.ts`); any widget can sit on the game page, plus four new ones (Volume mixer, Current game, Play history, Friends online); the Game page settings are folded into three sections. 299 agent tests. The owner tried it and said it works. Known gap: Call of Duty, once added, isn't labelled as having anti-cheat.
- **Stats page:** not started as its own feature. The game page can already hold the CPU, GPU, memory and network tiles. FPS needs a helper (PresentMon or RivaTuner) that isn't installed and needs the owner's OK.
- **Now playing / downloads:** covered by the Steam tile (Playing mark, download bar).
- **Controller battery:** not started.
- **Fixed on the way:**
  - The Settings page's live preview kept polling the sound meter after its sign-in expired. That tripped the agent's lockout and locked the real phone out for a minute after each restart; the preview now stops at the first refusal.
  - `scripts\stop.cmd` now closes the phone's USB tunnel, so adb no longer hangs while the agent is stopped.

- **Recent Steam games:** cover art from the local Steam library files (no Steam login or token). Tapping one launches it with `steam://rungameid/<id>`.
- **Now playing:** the running game and its session time.
- **Steam downloads:** progress, from Steam's local files.
- **Game mode:** when a game starts, the panel switches to a game page (stats, mixer and capture). It goes back when the game closes. This builds on Rules 2.0.
- **Game stats page:** FPS and frame time (via PresentMon, Microsoft, free; or RivaTuner if installed), plus CPU, GPU, temperatures, VRAM and power. It says so plainly when no helper is installed.
- **Controller battery:** Xbox and PlayStation controllers connected to the PC.

## Phase D: capture

- **Screenshot and clip buttons:** a screenshot, and saving the last 30 seconds, through Xbox Game Bar, NVIDIA ShadowPlay or Steam (sent as their hotkeys), plus a start/stop recording toggle.
- **Capture gallery:** the latest screenshots as thumbnails, read only from the capture folders the owner picks.

## Phase E: performance and display (admin rights or helpers)

- **Performance profiles:** Quiet, Balanced or Max switch the Windows power plan (`powercfg`, no admin). An optional GPU power limit (`nvidia-smi -pl`) needs admin and is asked for separately.
- **Frame limiter:** 30, 60, 90 or 120 FPS through RivaTuner, or the NVIDIA and AMD tools where they allow it.
- **Display switches:** refresh rate, resolution and HDR on or off (Windows display settings APIs).

## Phase F: reach

- **Home-screen widget** on the phone: a few PC controls (volume, play/pause, lock) without opening the app. It needs a small native API client that uses the phone's device key, which gets a security review of its own.
- **Several PCs:** pair more than one PC and switch between them in the app. Each PC keeps its own address, CA pin and key.
- **Quick Settings tile and app shortcuts** (Lock PC, Mute PC), alongside "Start with the phone".

## Also from earlier lists

- **Key combos:** a tile that sends a key chord.
- **Trackpad and keyboard:** the phone as a mouse.
- **App launcher** for the PC's own apps.
- **Templates:** ready-made layouts (Gaming, Work, Media).
- **Rules 2.0:** rules by time and by app ("at 11 pm, clock only"; "when the game starts, game page").
- **Kiosk lock** (screen pinning) and a **charging-care** reminder on the desk phone.

## Suggested order

A (small, phone only), then B (the most everyday value), then C and D together (the game page needs both), then E, then F. The fixes already found go first: the cut-off "Whatsa…" label in Ink Wash, and the last Wi-Fi step on the Settings page that still says to open the address in Chrome.
