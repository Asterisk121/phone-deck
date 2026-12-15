# Phone mic, speaker and camera for the PC (asked 2026-12-15)

Status: speaker, microphone, About, screen shape and webcam guide released in beta.12; not yet tried on a phone.

## Findings
- Speaker (PC sound on the phone): no driver. Capture the default output with WASAPI loopback, stream to the phone. The PC keeps playing unless muted.
- Microphone: Windows needs a virtual capture device (a driver).
  - VirtualDrivers/Virtual-Audio-Driver (MIT, release 25.7.14 "Signed" by SignPath). README says beta, requires test signing. It is a kernel driver, so SignPath alone is probably not enough. Verify `.sys`/`.cat` signatures (needs permission to download, 49.8 KB) and how audio is fed into its mic.
  - VB-CABLE: free donationware, user installs from the vendor; do not bundle without permission.
- Camera:
  - Android 14+ phones that support it have a built-in "Webcam" USB mode. No code; try first.
  - Own virtual camera: DirectShow (softcam; Media Foundation apps won't see it) or Windows 11 MFCreateVirtualCamera (native COM DLL, admin to register). A project of its own.

## Phone side
RECORD_AUDIO not in manifest. Capture natively in Kotlin (WebView getUserMedia stops with the screen off); foreground service with mic/camera type on Android 14+. Each direction its own switch, off by default, audited, visible "in use" indicator on phone and PC.

## Order (proposed)
1. Speaker. 2. Microphone. 3. Camera.
Ships as beta.12 (tag v1.0.0-beta.11 is already pushed).

## Progress (2026-12-15), branch phone-media, uncommitted
- Beta.11 published and installed on this PC. Next release is beta.12, all of this together (bump agent/package.json and android versionCode/Name then).
- Speaker built: agent/src/sound.ts (WASAPI loopback), /api/sound/stream, controls.sound, panel/src/sound.ts, native switch. Tested end to end on a test copy (tone captured). Not tried on a phone.
- About section built: /api/about(/check|/install), panel/src/about.ts, NativeSettings.kt "About". Install from phone not run; neither settings screen viewed.
- No sound.test.ts yet.
- Next: microphone. Ask permission to download Virtual.Audio.Driver.Signed.-.25.7.14.zip (49.8 KB, github.com/VirtualDrivers/Virtual-Audio-Driver releases) to check its signatures. Then camera.
- Driver checked (2026-12-15): Virtual-Audio-Driver 25.7.14 .sys/.cat are signed by SignPath Foundation only, no Microsoft signature, so it needs test signing. Rejected. Mic goes through VB-CABLE (user installs it from vb-audio.com; never bundled).

## Overnight 2026-12-15 (branch phone-media, still uncommitted)
Built, tests 360 pass, panel and debug APK build:
- Speaker tests (sound.test.ts) and AudioContext resume.
- Mic: agent/src/mic.ts (plays into "CABLE Input"), POST /api/mic/stream, controls.mic, PhoneMic.kt, switch in the app's Sound section, Settings card. PC playback verified with a quiet tone on the default speaker; never run with VB-CABLE or a real phone.
- Virtual display takes the phone's shape: agent/src/display-fit.ts, ?fit=WxH on /api/screen/stream. Mode set checked with Windows' test-only flag on DISPLAY1; the virtual display was off on this PC, so never run for real. Driver reload over its pipe not run (only PING connect).
- Wi-Fi card shows the "Get the USB tool" button when adb is missing.
- Camera: guide card only (Windows 11 connected camera, Android USB webcam). An own virtual camera (admin-registered native DLL) was not built; needs the owner's yes.
- Screens looked at in the browser: Settings cards, phone web sheet. The app's native settings sheet was not seen (needs a phone).
- Found, not fixed (older code): DeskExtras.kt:101 Handler.hasCallbacks needs Android 10; minSdk is 26, so "Dim in a dark room" would crash on Android 8/9.
Review fixes done after that: no retry loops when a mic or capture fails; the mic helper is kept 5 s between requests; after a driver reload the fitter waits for the display and uses its new name; taps restart after a resolution change; Sound and About moved under Night in the web sheet. 360 tests pass.
To try in the morning: extend the virtual display, open the Screen page on the phone (first real driver reload). If black bars stay, restart the PC once.
Release as beta.12: bump versions, commit, merge, tag, sign (owner types passwords).
