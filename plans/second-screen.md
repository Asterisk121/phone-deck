# Second screen (spacedesk-style) for Phone Deck

Decided 2026-12-05 with the owner: build **Mirror**, **Touch to control** and **Extend**, in this session ("do it here").
Work runs on paid **extra usage** (weekly allowance at 100%, resets 2026-12-07 01:00 UTC; extra-usage limit $20/month,
$0 spent at the start). Check `get_usage` between phases and stop before the $20 limit. PC sound on the phone was not chosen.

Reference: spacedesk (datronicsoft) = Windows driver + viewer app; extend or mirror the desktop, touch and pen input,
USB or LAN. We build our own; nothing of theirs is copied.

## Constraints (standing)
- Every phone power is **off by default**, turned on in PC Settings, shown as dangerous in the save review, and audited.
- Phone Deck never triggers a UAC prompt itself. **Ask before any download.** The owner installs the driver themselves.
- Ship to this PC with `scripts\update-this-pc.ps1` run in the **foreground** with `timeout` < 600 s; then check 8765 = 200,
  one tray, `adb reverse` up. Don't commit unless asked. Normalise line endings to HEAD before commit (`/tmp/eol.py`).
- Friends' PCs need ffmpeg for Mirror (Settings already has "Where ffmpeg is"), and their own admin install for Extend.

## Phase 1: Mirror (agent + panel only, no APK)
- [x] Read how the phone receives camera frames (`agent/src/cameras.ts`, server camera route, panel `CameraView`); reuse it.
- [x] Verify capture on this PC: `ffmpeg -h filter=ddagrab`; one JPEG from `-f lavfi -i ddagrab=output_idx=0:framerate=15,hwdownload,format=bgra`. Fallback `gdigrab`.
- [x] Screen source with a `monitor` parameter; ~1280 wide, 10-15 fps, runs only while someone views (camera hub already does start/stop).
- [x] `controls.screen` switch: off by default, `config.ts` validation, `describeChanges` dangerous, audit start/stop. Settings toggle (find where controls toggles live; old `Controls` component is dead).
- [x] Panel: full-screen viewer; exclude it from page swipes (next to `.cam`).
- [x] Tests: ffmpeg args builder, config validation, device refused while off.
- [ ] Measure on the Nord over USB: fps, delay, PC CPU. Report; check usage.

Phase 1 status (2026-12-05): built and installed on this PC (`controls.screen`, `/api/screen/stream`, `screen` widget + full-screen ScreenSheet). Test agent: first picture 371 ms, 12 fps, ~1 MB/s, 401 without a key, ffmpeg stops when nobody watches. NOT yet seen on the Nord: owner must turn on Settings › Widgets › PC screen and add the widget.

## Decision 2026-12-05 (owner): Extend first, as a PAGE
- Owner does NOT want mirroring; wants a real **second monitor** Windows can project/extend to (Win+P Extend, drag windows).
- Shown as a full-screen built-in **page** (like the game page, id `screen`), NOT a widget; fills the phone like a monitor.
- So: Phase 3 (Extend) comes next, before Touch. Mirror code stays as the capture pipeline (capture the virtual monitor's
  output_idx instead of 0). Remove the `screen` widget from the catalog; add the `screen` page (pager icon: monitor) shown
  when `controls.screen` is on; move the Settings toggle out of widget settings into its own card (Settings tab, near Style).
- Virtual display resolution = phone's own (Nord 2400x1080), so it fills edge to edge.

## Phase 2: Touch to control
- [ ] Own switch (`controls.screenInput`), separate from viewing; audited.
- [ ] Persistent input helper (long-lived PowerShell + SendInput over stdin), like `controls.ts` patterns.
- [ ] Absolute SendInput with MOUSEEVENTF_VIRTUALDESK over the virtual desktop; DPI-aware; negative monitor coords.
- [ ] Gestures: tap = click, long-press = right-click, two-finger drag = scroll. Values 0..1 only; rate-limit; coalesce moves.
- [ ] PC indicator (tray) while viewing/controlling.

## Phase 3: Extend
- [ ] Research the current open-source signed IDD virtual display driver (licence, signing, resolution config, uninstall). Ask the owner before downloading.
- [ ] Owner runs the installer themselves; Settings guides.
- [ ] Map monitors by bounds (DXGI output_idx order may differ from Windows numbering); test on the real PC.
- [ ] Resolution to the phone's aspect (e.g. 2400x1080 or 1600x720).

## Extend driver research (2026-12-05)
- Driver: **Virtual Display Driver** by VirtualDrivers (github.com/VirtualDrivers/Virtual-Display-Driver), an IddCx Indirect
  Display Driver, Windows 10 1903+/11. Install: `winget install --id=VirtualDrivers.Virtual-Display-Driver -e` or the
  release installer (Virtual Driver Control app). Settings in `C:\VirtualDisplayDriver\vdd_settings.xml` (resolutions,
  refresh); driver restart/reboot to apply. Signing/licence: confirm on the Releases page (not verified yet).
- Needs administrator rights: the OWNER runs the install themselves (Phone Deck never triggers UAC). Asked owner 2026-12-05.
- After install: find the virtual monitor's DXGI output_idx by matching bounds; set 2400x1080 in VDC; Screen page captures it.
- Verified 2026-12-05: MIT licence; signed via SignPath.io (certificate by SignPath Foundation); latest GitHub release 26.12.3 (IddCx 1.11); winget carries the older 25.7.23. Resolution via Virtual Driver Control 2.0 or vdd_settings.xml. Owner said they will install it themselves.
- 2026-12-05: winget 25.7.26 only EXTRACTED the portable package to %LOCALAPPDATA%\Microsoft\WinGet\Packages\VirtualDrivers.Virtual-Display-Driver_...\ (VDD Control.exe, devcon.exe, SignedDrivers\, vdd_settings.xml). Driver NOT loaded: no virtual adapter, no C:\VirtualDisplayDriver, ddagrab output_idx 1 fails. Owner must open "VDD Control.exe" and install the driver (admin). Note: spacedesk driver is also installed on this PC (spacedesk virtual Bus).
- 2026-12-05: driver INSTALLED (VDD Control). Virtual monitor = \.\DISPLAY25 at X=1920 (800x600 initially); ddagrab output_idx=1 captures it. Added 2400x1080@60 to C:\VirtualDisplayDriverdd_settings.xml (Authenticated Users can modify; backup in scratchpad). Needs driver restart (VDD Control) or reboot, then set DISPLAY25 to 2400x1080 in Windows Display settings. Next: build the screen PAGE capturing output_idx matched by bounds.
- 2026-12-05: Screen PAGE built + installed (ScreenPage in devices.tsx, page id screen after the owner pages, monitor pager icon; agent captures DXGI output 1 at the 2nd display width, 15 fps; Settings card "Phone as a second monitor" toggles controls.screen). Widget removed from catalog. Waiting for owner to turn it on + restart, then check on the Nord. Then Touch.
- 2026-12-05: owner confirmed the Screen page WORKS on the Nord. Next: Phase 2 Touch (on the Screen page: tap=click, long-press=right-click, drag=drag, two-finger=scroll; coords map into the 2nd display bounds X=1920..4320,Y=0..1080 via SendInput absolute VIRTUALDESK).
- Touch progress: wrote agent/src/screen-input.ts (cleanEvents, toLine, ScreenInput helper). TODO: config controls.screenInput (+danger, info), server POST /api/screen/input (need device/admin, require screen+screenInput, audit once per 2 min), main.ts wiring, panel ScreenPage pointer gestures + swipe exclusion, tests, deploy.
- 2026-12-05: Touch BUILT + installed. Agent: controls.screenInput (needs controls.screen; dangerous in save review), POST /api/screen/input (device/admin, 60 req/s, audit `screen.input` once per 2 min), ScreenInput helper (per-monitor DPI aware: sees 2400x1080 at 1920,0). Capture width now also read DPI-aware (was 1371 at 175% scaling). Panel: tap/hold/drag/two-finger scroll on ScreenPage, swipes off on that page while touch is on, back button top-left. Settings card has the second switch. 314 tests pass. NOT yet tried on the Nord: owner turns on the switch, saves with restart.
- 2026-12-05: Touch CONFIRMED working on the Nord (after fixing the SendInput INPUT struct: 40 bytes on x64, the extra padding made Windows reject every event). Left open: PC indicator while controlling, Settings-not-opening report (Start menu + script work; tray untested).
