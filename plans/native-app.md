# A native Phone Deck app (plan, nothing built yet)

Asked 2026-12-05: "let's create phone deck as an app instead of webview app". The owner chose **plan it first**.
Why it came up: the Screen page (second monitor) stutters. The PC sends 30 frames a second with none skipped, but on the
Nord the WebView renderer sits at 99% of one core decoding 2400×1080 JPEGs in software, so only ~15 frames a second are drawn.

## What exists today
- **Android app** (`android/`, Kotlin, minSdk 26, ~780 lines): a native shell. MainActivity holds a WebView that loads the
  panel from the PC (USB `adb reverse` or Wi-Fi with a client certificate), the away (disconnected) screen as local HTML,
  pairing and Wi-Fi certificates, start with the phone, screen pinning and auto-update over USB.
- **Phone panel** (`panel/src`, React, ~5,300 lines of TS/TSX + ~3,600 lines of CSS): 58 widget kinds, owner pages
  with a layout from the PC, the game page, the Screen page, page swipes, edit mode (long-press, drag), six styles
  (Graphite, Glazed, Ink wash, Dot matrix, Midnight, Frosted Glass) with their motion, wallpapers, haptics, toasts.
- **PC Settings** (`panel/src/settings`): a web page opened on the PC. **It stays web**: it runs on the PC, not the phone.
- **Agent API**: JSON over HTTP(S) plus multipart streams. A native app talks to the same API, so the PC side barely changes.

## What "native" buys, and what it costs
- Gains: hardware video for the Screen page (smooth 30–60 fps, sharp, less data); lower battery and heat; native touch,
  gestures and haptics with no WebView lag; starts faster; no "web page" feel.
- Costs: every widget and all six styles are rebuilt in Compose (the CSS art, dot matrix, ink wash and glass effects are
  the expensive part); two UIs to keep in step while both exist; the layout editor moves too.
- Honest size: the whole app is a multi-week job. At this session's rate that is far more than one month of extra usage,
  so it should run on the normal weekly allowance, phase by phase.

## Approach: replace it page by page, never a big bang
The app gets a native shell (Jetpack Compose) that shows each page **either natively or in the WebView**, so the app
always works and every phase ships on its own. The layout JSON from the PC stays the single source of truth for both.

### Phase 1: native shell and the frame around pages
- Compose app shell: page pager with the same swipes, pager dots and overview, the away screen (port the desk clock),
  pairing, toasts, haptics. Pages not yet native show in an embedded WebView page.
- Data layer in Kotlin: one client for `/api/state` polling, the camera/screen streams, actions with confirm, the admin vs device key rules.

### Phase 2: widgets, most-used first
- Port in batches by use: system (clock, cpu, memory, gpu, network, drives, uptime), media and sound (now-playing, mixer,
  audio devices, push-to-talk, panic mute), shortcuts and power, then games (steam, game page), then the rest
  (weather, prayer, world clock, timers, notes, checklist, crypto, news…).
- Each widget: one Compose component with the sizes the layout allows, tested against the same layout JSON.

### Phase 3: the six styles
- A Compose theme per style: colours, type, shapes, tile surfaces, motion. Graphite and Midnight first (closest to plain
  Compose), then Glazed, Frosted Glass (RenderEffect blur, Android 12+; a flat fallback on older phones), Dot matrix
  (a dot-grid renderer), Ink wash (painted textures as images).

### Phase 4: edit mode
- Long-press edit, drag to arrange, add/remove widgets natively; then drop the WebView from the phone app.
  The PC Settings page and the panel served to a browser keep working for anyone not using the app.

### Phase 5: the Screen page, native (last, by the owner's choice 2026-12-05)
- PC: H.264 instead of JPEG for the screen only: ffmpeg `ddagrab` → `h264_nvenc` (low-latency, no B-frames, 30–60 fps,
  short GOP), fall back to `h264_qsv`, then `h264_mf`, then today's JPEG. New `GET /api/screen/h264` (raw Annex-B over
  the same auth); same switch `controls.screen`.
- Phone: a native `SurfaceView` + `MediaCodec` (hardware decoder) page, opened when the Screen page is chosen; native
  touch sends the same `/api/screen/input` events. The WebView keeps every other page.
- Done when: the Nord draws 30+ fps with the renderer idle, touch works, leaving the page goes back to the WebView pages.
- Size: small to medium.

### After Phase 5: retire the WebView from the phone app (the web panel stays for browsers).

## Decisions for the owner
1. DECIDED 2026-12-05: the Screen page comes last. Start Phase 1 (native shell) now on extra usage, or after the weekly reset (2026-12-07)?
2. Keep the web panel for browsers after the app is fully native (recommended: yes, it is the fallback)?
3. Which widgets matter most to you, so Phase 3 starts with them?

## Status 2026-12-05
- Owner said "Start now", then "stop the process if the limit reaches 10$" (extra usage was $8.20). Stopped before building.
- Found: the Android build has no Jetpack Compose; adding it downloads the Compose libraries from Google's Maven (~tens of MB). Ask the owner before that download (standing rule), or build the native frame with plain Android Views (no new libraries).
- Next session: decide Compose vs Views, then Phase 1.

## Status 2026-12-08
- Decided: Jetpack Compose. Compose BOM 2026.03.00 (newer ones need compileSdk 37), Kotlin compose plugin 2.2.10.
- Done: Compose is the outer frame in MainActivity (web pages sit inside an AndroidView); the disconnected screen is
  native (AwayScreen.kt) with the six styles' colours and fonts (res/font, android/FONTS.md). The old web away screen
  is saved in panel/backup/away-web-2026-12-08. Release APK 0.4 MB -> 1.8 MB.
- Styles are now Graphite, Glazed, Dot matrix, Midnight, Frosted Glass and Signal (Ink wash removed).
- Left in Phase 1: native page pager, dots and overview, toasts, haptics, pairing screen, the Kotlin data client.
- Next step done: PcClient.kt (reads /api/state over USB with the panel's key) and NativePreview.kt (a native system
  page with block meters and the widget slide), opened from the app icon's long-press menu "Native preview".
- Order changed: a native pager over web pages would lose the widget slide, so the pager, dots and overview wait until
  at least one real page is native. Next: widgets (phase 2) on this base.
- Native Home built (NativePreview.kt, still behind "Native preview"): the saved home layout on the 8x4 grid with
  clock, CPU, memory, GPU, phone battery, network, power (hold to confirm), sound (volume, mute, mic), shortcuts and
  alerts. The web view is paused while it is open. Slide on the Nord: 4% late frames, 10 ms typical (was 19%).
- Not yet native: other widgets (shown as "Not native yet"), the Mixer, notification chips, widget icons and ambient
  animations, styles other than Signal tuned. Actions not yet tried on the device.
- Native Home is now the app's real Home (NativeHome.kt; the "Native preview" entry is gone). The panel decides when it
  shows (panel/src/nativehome.ts, a page-to-app bridge that carries no key), still does every other page and sheet, and
  has a "Smoother Home page" switch. Signal style over USB only. On the Nord: three Home-System round trips 7% late
  frames, 9 ms typical. Not tested: night dimming over it, shutdown Cancel, hold-to-arrange.
- Native game page (NativeGame.kt): art, Play and All games (the library sheet is still web), performance cells,
  sound, play history, friends, achievements, quick keys, hold to quit. Library, music, session and widget side parts
  keep the page web. Checked on the Nord while idle; the playing view is untested (needs a running game).
