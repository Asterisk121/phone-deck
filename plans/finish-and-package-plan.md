# Phone Deck 1.0: finish and package

Date: 24 Nov 2026. Decisions taken: a **native Android app** on the phone, a **Windows installer** on the PC, and a release that **other people** can install without a terminal.

## Where it stands (checked 24 Nov)

| Area | State |
|---|---|
| Agent | 247 tests pass. Zero runtime dependencies. Runs `.ts` directly on Node 26. |
| Phone panel | Builds clean. Five styles. Every widget fits at the phone's 814×384 in every style (2,475 placements checked). |
| Settings page | Works end to end: layout editor, widgets, shortcuts, rules, network, keys, backups, activity. |
| Shortcuts | Fixed 24 Nov (quotes, `.lnk`, 15 s kill) and now show each program's icon. |
| Phone today | Chrome tab over USB (`adb reverse`), opened and made full screen by the agent. |
| Install today | Needs Node, `npm` commands, and scripts in `scripts\`. No version control. |

## Problems found

Fix in phase 1 unless marked.

1. **Currency never loads for you.** Frankfurter (ECB) has no AED, so all 158 fetches since 15 Nov returned 404. Switch to a source that covers AED, or reject unsupported codes when saving.
2. **The agent sometimes crashes on restart** (`EADDRINUSE` on 8765, 10 times in the log). The supervisor brings it back after 10 s. It should wait for the port instead.
3. **Stats commands fail now and then** (Top CPU 27×, network 6×, GPU 4×). They recover, but the log fills. Retry once, then log a single line.
4. **No version control.** Nothing is in git, so there is no history and no safe rollback. Do this first.
5. **Docs are out of date.** The README says 158 tests and names Surreal and Manga, which were removed. PRODUCT.md and DESIGN.md also list styles that no longer exist and do not mention Midnight Deck.
6. **Leftovers would ship.** There are unused font packages (Potta One, Reggae One, IBM Plex Mono) and 3 MB of `panel/backup` and `panel/archive`.
7. **Wi-Fi mode was never tried on a real phone**, and setting it up needs `npm.cmd run wifi -- …` commands. (Phase 2.)
8. **Housekeeping for you:** two device keys are both named "my phone", and there is a Wi-Fi certificate named "iPhone". Revoke any you no longer use.
9. **Not yet tried for real:** switching the default sound device, panic mute, push-to-talk, and the Steam and WhatsApp `.lnk` shortcuts from an actual tap.
10. **Small rough edges:** 1×1 tiles with several keys and the Now Playing seek bar are under 44 px. The Settings widget picker is cramped below about 900 px wide.

## Phase 1: make it solid (about 2 days)

- `git init`, a `.gitignore` (node_modules, dist, backups, data), and a first commit of today's state.
- Fix problems 1–3, 5 and 6, and the 44 px targets in 10.
- Try item 9 on the PC with you present. Each one changes live audio or opens the mic.
- Version everything as 1.0.0-beta.

**Done when** the tests pass, the log is quiet for a day, and the docs match the app.

**Status, 25 Nov: done**, apart from the day of quiet logs, which needs time to pass.
- **Problems 1–3, 5 and 6:** fixed. Currency now loads AED to INR, the agent waits for its port, stats errors log only on a second failure in a row, the docs are current, and the unused font is removed.
- **Item 9, tried live on the PC:**
  - **Device switch:** headphones to the BenQ monitor and back, restored.
  - **Panic mute:** muted speakers and mic, then restored 14% volume with the mic on.
  - **Push to talk:** with the mic muted, it opened while held and closed itself about 2.5 s after the hold stopped.
  - **Shortcuts:** Steam, Chrome and WhatsApp ran from real taps.
- **Item 10:** the checklist and the Now Playing seek bar now have 44 px touch areas. 1 × 1 tiles with four keys stay smaller: four 44 px keys cannot fit in a tile that size, so use 2 × 1 or larger for Power.
- **Version:** 1.0.0-beta.1.
- **Also done:** the Settings page was reworked into four pages, which covers part of phase 2.

## Phase 2: first run without a terminal (about 3 days)

**Status, 25 Nov, in progress.**
- **Done:**
  - **USB pairing:** a plugged-in phone pairs itself. The PC opens the panel with a one-time code (5 minutes, single use, sent only over the USB tunnel) that an unpaired phone swaps for its own key. Tested end to end on the Nord N10.
  - **Pairing bug fixed:** the panel went blank right after pairing (by code or by pasted key). It now reloads once when pairing succeeds.
  - **From the Settings rework:** Wi-Fi set up and phones added by button, and the USB steps with status.
  - **First-run setup:** Settings opens with four steps on a PC that has never been set up (connect the phone, choose the town, pick a style, save). It can be run again from Home.
- **Left:**
  - pairing a Wi-Fi phone by QR code (best done with the Android app in phase 4);
  - trying Wi-Fi on a real phone, which needs the owner to install the certificate.

Someone who has never seen a terminal must be able to set it up.

- **Setup wizard in Settings**, opened by the installer on first run: location and units, then how the phone connects (USB or Wi-Fi), then a test.
- **Wi-Fi setup by button:** create the certificates, then enrol a phone with a QR code and a one-time code. This replaces the `wifi init` and `wifi add` commands.
- **Pairing by QR code:** the Android app scans a code shown in Settings (PC address and a one-time pairing code). That replaces pasting a device key.
- **USB help:** a step-by-step for turning on USB debugging, and a clear status line when adb is missing or the phone hasn't allowed this PC.
- Keep the safety rules: everything off by default, set up only on the PC, and audited.

## Phase 3: Windows installer (about 3–4 days)

**Status, 25 Nov, in progress.**
- **Done:** `scripts\build-release.ps1` builds `release\PhoneDeck-Setup-<version>.exe` (26.8 MB).
  - **The package:** Node is bundled (no install needed on the target PC). There's a tray app (status lamp; Open Settings; open the panel; restart; start when I sign in; quit), built with the compiler that ships with Windows.
  - **The installer:** Inno Setup, per user, no admin rights. It adds two Start menu entries (Phone Deck, Phone Deck Settings) and an optional start at sign-in. The uninstaller asks whether to delete the settings, keys and history.
  - **Tested on this PC:** a silent install ran the agent on its own Node, the phone connected (full screen, 9 tiles), and a silent uninstall left nothing behind and kept the settings.
  - **Renamed to Phone Deck** (25 Nov). The data folder, saved keys and the existing startup shortcut keep their old names.
  - **Getting adb:** when adb is missing, Settings shows "Get the USB tool". It uses winget if the PC has it, otherwise Google's zip goes into the data folder. The USB tunnel then starts without a restart. Covered by tests; not yet run for real, because this PC already has adb.
  - **Wi-Fi firewall:** once Wi-Fi is on, Settings reads the rule (no admin needed) and offers "Allow on home networks". That adds an inbound rule for the Wi-Fi port only, private networks only, for Phone Deck's Node only, through the Windows administrator prompt. Tried for real on 25 Nov: the owner approved the prompt, and Windows added an inbound rule for TCP 8766, private networks, `C:\Program Files\nodejs\node.exe`. The check matches the program too, so an installed copy with its own `node.exe` asks again rather than wrongly showing "allowed".
  - **Updates:** Settings, About shows the version and checks the GitHub release page only when asked. It is off until `releases` in `agent/package.json` names the repository (phase 5).
- **Left:**
  - testing on a clean PC or Windows account (with you);
  - ~~removing the firewall rule on uninstall~~ done: the uninstaller checks for "Phone Deck Wi-Fi" without admin rights and, only if it's there, asks before removing it with the administrator prompt. Compiles; not yet run through a real uninstall.

- **Agent build:** compile the TypeScript to one JavaScript file at build time (esbuild, used only during the build). Ship it with the official `node.exe` (MIT licence). No runtime dependencies are added.
- **Tray app:** a small native tray icon showing connected and phone status. Its menu opens Settings and the panel, shows the pairing QR code, restarts the agent, toggles start at login, and quits. It can be compiled with the .NET compiler that ships with Windows, so no SDK install is needed.
- **Installer:** Inno Setup, installing per user with no admin rights. It adds a Start menu entry, start at login and an uninstaller. The uninstaller asks whether to keep your settings in `%USERPROFILE%\.phonebox-safe`.
- **adb:** Google's licence for platform-tools doesn't clearly allow bundling it. On first run, use winget's copy if it's there, or offer to download it from Google with the user's consent.
- **Wi-Fi port:** the firewall rule for 8766 needs admin rights, so ask for them only when Wi-Fi is turned on.
- **Updates:** Settings checks the release page and says when a new version is out. Nothing updates by itself.

**Done when** a fresh Windows user account installs it, pairs a phone, and uninstalls cleanly.

## Phase 4: Android app (about 4–5 days)

**Status, 25 Nov, about to start.** Decided:
- Gradle + Kotlin. The Android SDK goes into `C:\Users\aslam\tools\android-sdk`. Already on this PC: JDK 21 (`JAVA_HOME`) and adb.
- QR pairing is in the first version, using ZXing (Apache 2.0).
- The phone is Android 11 (API 30) with WebView 157.
- **Done, 25 Nov:**
  - **Build tools:** the SDK is installed (Android 36, build-tools 37.0.0; the owner accepted Google's licence). Gradle 9.9.2 (checksum verified) and AGP 9.5.3 are set up, and `android/` has a Gradle wrapper. The debug APK is 2.9 MB.
  - **The app** (`app.phonedeck`, minSdk 26):
    - one full-screen WebView with no JavaScript bridge, no file access and no backups;
    - only the PC's own address opens;
    - a reconnect screen with backoff; the screen kept on while charging; start on boot;
    - also for a daily phone (the owner's wish, 26 Nov): landscape still; the screen stays on only while charging (the panel's own wake lock is off in the app); in the background nothing runs (no retries, page timers paused), and it reconnects on return; start on boot stays off on Android 10+ until turned on;
    - the Wi-Fi client certificate is answered through KeyChain;
    - a ZXing scanner reads `phonedeck://pair?url=…&code=…`.
  - **Settings:** **Pair the Phone Deck app** shows a one-time QR code (5 minutes, using qrcode-generator, MIT). There are also QR codes for the Wi-Fi addresses.
  - **The phone's pairing page** is redesigned for one landscape screen. Inside the app it shows a Scan button, which goes to `phonedeck://scan`.
  - **Tested on the Nord N10:** it paired by QR over USB, and the live panel shows full screen.
- **Done, later on 25 Nov:**
  - **Plug-in:** plugging the phone in opens the app instead of Chrome when the app is installed. It passes the one-time code as an intent extra, and the restart script does the same.
  - **Signing:** `scripts\android-release.ps1` makes the owner's signing key the first time (in `%USERPROFILE%\.phonedeck-signing`, outside the repository), then builds, aligns, signs, verifies and writes a SHA-256. The owner runs it, because it asks for the password.
  - **Release build:** R8 shrinks it to 286 KB, and it ran on the phone, still paired.
- **Security review (25 Nov):**
  - **OK:**
    - there's no JavaScript bridge;
    - file and content access are off; there are no downloads and no new windows;
    - mixed content is never allowed, and only the panel's own origin opens;
    - backups and device transfer are off;
    - plain http is allowed only to 127.0.0.1 and localhost;
    - the camera is asked for only when scanning;
    - Safe Browsing is off, so no page addresses go to Google.
  - **OK, with a reason:**
    - `MainActivity` is exported, because it's the launcher. Its `pair` extra is only ever used against this phone's own USB tunnel, so another app can at most make the panel try a code that the PC refuses.
    - `BootReceiver` is exported, because the system boot broadcast needs it; it checks the action.
  - **Fixed, 25 Nov: Wi-Fi trusts only this PC's CA.**
    - The app trusts system CAs only. The Wi-Fi QR code now carries `ca=<SHA-256>` of the PC's Phone Deck CA (from `/api/settings/addresses`).
    - `Pinning.kt` accepts the PC's certificate only when all of these hold: it was signed by that one CA; the CA is installed on the phone; both certificates are in date; and the certificate names the address being opened.
    - Any other user CA is refused, and a Wi-Fi code without `ca=` is rejected.
    - The build passes and USB still works; this has not yet been tried on a real Wi-Fi connection.
- **Left:**
  - trying Wi-Fi in the app on the phone. The owner installs `phonebox-ca.crt` as a CA certificate and the phone's `.p12` as a user certificate, then scans the Wi-Fi QR code;
  - ~~start on boot on Android 10 and later~~ done as an app, not a home screen (the owner's choice). Android 10 and later let an app open itself after a restart only when "Display over other apps" is allowed for it. Long-press the icon, then "Start with the phone", opens Android's page for that switch, and the owner turns it on there; Phone Deck never draws over other apps. Below Android 10 no switch is needed. A real restart with it on is still to test;
  - making the owner's signing key and the first signed release (the owner runs the script);
  - the 24 h soak.

- **What it is:** a Kotlin app with one full-screen WebView showing the panel. It has no JavaScript bridge to begin with, and if one is ever added it stays small and reviewed.
- **Desk-panel behaviour:** immersive full screen, screen kept on, starts on boot, a reconnecting screen with backoff when the PC is away, and optional screen pinning. This also ends Chrome's full-screen pop-up and the stale-height bug.
- **Connections:** over USB it loads `127.0.0.1:8765` through `adb reverse`. Over Wi-Fi it uses `https` with the phone's client certificate, held in the Android KeyChain, and trusts only PhoneBox's own CA.
- **Security review:** the app loads only its own origin, with no file access, no mixed content and no outside links. Downloads are blocked, and the app keeps no state beyond the pairing.
- **Build tools to install, with your OK:** JDK 17, Android SDK command-line tools, and a Gradle wrapper in the repo.
- **Signing key:** release APKs are signed with a keystore that only you hold. Back it up, because losing it means users can't update.
- **Reference:** upstream `ersinkoc/phonebox` has an `android/` folder under the MIT licence. Anything reused keeps its copyright notice.

**Done when** the app runs on your Nord N10 for 24 h over USB and over Wi-Fi, survives a reboot, and passes the security review.

## Phase 5: release 1.0 (about 2 days)

**Status, 26 Nov.** Decided: MIT licence, a private repository, no Windows code signing for 1.0.
- **Done:** LICENSE (MIT, "the Phone Deck authors"), PRIVACY.md, SECURITY.md and CHANGELOG.md. The README credits PhoneBox (ersinkoc) and has a Releasing section.
- **CI:** `ci.yml` runs the agent tests, the panel build and the APK debug build on each push to main. `release.yml` runs on a `v*` tag: tests, the installer and the APK (signed only if the owner adds the keystore secrets). It ends in a draft release with SHA256SUMS.txt that the owner publishes by hand. Not run yet: there's no GitHub repository.
- **Private repository:** the update check stays off, because private releases need a token. GitHub Actions minutes are limited on private repositories, and Windows minutes count double.
- **Left:** the owner creates the repository and pushes (gh isn't installed here); then the first tag, QA, screenshots and a setup guide.

- **Repository:** on GitHub, with LICENSE, README, PRIVACY, SECURITY and CHANGELOG, plus credit to the original PhoneBox idea.
- **CI:** GitHub Actions runs the tests and builds the installer and the APK on every tag. Each release attaches `PhoneDeck-Setup-1.0.0.exe` and `PhoneDeck-1.0.0.apk` with checksums.
- **QA before tagging:** a clean Windows install, an old phone (Android 8 or later) and a newer one, USB and Wi-Fi, all five styles, and a night-dimming and 24 h soak.
- **Docs:** screenshots of each style and a one-page setup guide.

## Decisions still yours

1. **Code signing.** Without it, Windows SmartScreen warns everyone who installs it. Azure Trusted Signing costs about $10 a month; a standard certificate costs more each year.
2. **Licence.** MIT is the simplest, and it matches upstream.
3. **Public or private repository** on GitHub.
4. **Play Store.** It's optional: a release APK works for sideloading, and the Play Store needs a $25 developer account and a review.
5. **Before or after 1.0:** the remaining features from the gap report (Rules 2.0, key combos, trackpad, app launcher, Wake-on-LAN, monitor brightness, templates). I recommend after 1.0.

## Order

Phase 1, then phases 2 and 3, then 4, then 5. Phase 4 can start alongside phase 2 once pairing by QR code is agreed, because the app needs that pairing.
