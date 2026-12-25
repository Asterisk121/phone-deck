# Phone Deck

A hardened re-design of the [PhoneBox](https://github.com/ersinkoc/phonebox) idea by ersinkoc (an old Android
phone as a desk panel for your PC), based on a static analysis of PhoneBox v0.9.5. See the risk table for what
changed and why. MIT licence (LICENSE); see also PRIVACY.md, SECURITY.md and CHANGELOG.md.

**New here?** [docs/SETUP.md](docs/SETUP.md) is the one-page setup guide, with screenshots of the six styles.

![The Phone Deck app on an Android phone: clock, CPU, GPU, memory, power buttons, network, sound and shortcuts](docs/screenshots/phone-home.png)

- `agent/` — Node 24+ / TypeScript, **zero runtime dependencies**. `npm test` runs the agent suite.
- `panel/` — React + Vite: the Settings page on this PC, and a web version of the phone screen. The agent serves its production build, so one process is enough.
- `android/` — the native Android app (`app.phonedeck`, Kotlin). It shows the phone screens and talks to the agent.


## Local checks

Run these from the repository root with Node 24 or newer, JDK 21 and Android SDK 36.
The test runners report the current counts. Android needs a configured SDK path in
`android/local.properties` or `ANDROID_HOME`.

```powershell
npm.cmd --prefix agent test
npm.cmd --prefix panel ci
npm.cmd --prefix panel test
npm.cmd --prefix panel run build
.\android\gradlew.bat -p android :app:testDebugUnitTest :app:assembleDebug
```

The panel tests cover network grouping and editing settings. The Android tests cover
saved Wi-Fi details and address selection. Also try USB → Wi-Fi → USB → Wi-Fi on a real phone,
then revoke it from Settings and check that the app can no longer connect over Wi-Fi.

## Run (production: one process)

```powershell
cd panel
npm.cmd install            # first time only
npm.cmd run build          # writes panel/dist
cd ..\agent
npm.cmd start              # serves the API and the panel on 127.0.0.1:8765 only
```

Then open `http://127.0.0.1:8765/` (on the phone: `adb reverse tcp:8765 tcp:8765`, same URL).
In Chrome, menu → "Add to Home screen" / "Install app" gives a full-screen launcher
(`display: fullscreen` in the manifest). The panel also has **Screen on** (Screen Wake Lock API,
re-acquired whenever the page becomes visible) and **Full screen** buttons.

The agent serves the panel files (GET/HEAD, not under `/api`) without a key, because they are
public code with no secrets. They are limited to the `panel/dist` folder, to an allowlist of file
types, with no dotfiles and no path escapes, and carry a strict CSP. Every `/api` route still
needs a key.

## Start at login (Windows)

```powershell
scripts\autostart.cmd install    # adds a shortcut to your Startup folder (no admin needed)
scripts\autostart.cmd start      # start it now, hidden
scripts\autostart.cmd status
scripts\autostart.cmd stop       # stop it (scripts\stop.cmd does the same)
scripts\autostart.cmd remove     # delete the shortcut and stop the background agent
```

It runs hidden, restarts the agent 10 s after a crash, and logs to
`%USERPROFILE%\.phonebox-safe\agent.log` (rolled over at 1 MB). The wrapper uses a one-run
PowerShell policy bypass so it works where `.ps1` files are blocked; it does not change your
system policy. Everything is plain text in `scripts/`, so read it before installing. Stop any
agent you started by hand first (both would want port 8765). Build the panel before installing,
otherwise the agent starts but has nothing to serve. After changing `config.json`, run `stop` then `start`.

## Settings page (on this PC)

Everything in `config.json` can be edited in a browser instead of by hand:

```powershell
scripts\settings.cmd
```

It opens `http://127.0.0.1:8765/settings.html` already signed in. The sections are written for anyone, not
just the owner of the code:

- **Home**: whether a phone is connected (and how), the next step to set up, shortcuts to common jobs and a tip.
- **Phone**: USB steps and status, Wi-Fi set up, every phone that can connect (with Remove), the phone as a second monitor, and USB and Wi-Fi port options. One choice is shown at a time.
- **Layout**: drag widgets into place, per page.
- **Widgets**: what each widget shows, grouped by kind (Games, PC performance, Data, Time, Sound and media, Tools, Buttons, Devices). Weather has a town search, so nobody types coordinates. Shortcuts are added from a list of the PC's Start-menu apps (Store apps included).
- **Look**: the style, the wallpaper and the pill row.
- **Automation**: rules, webhook keys and security cameras.
- **History**: what happened, in plain words, and earlier versions to restore.

The `npm.cmd run wifi -- …` commands still work, but Settings now does the same.
Problems appear next to the field they are about (and as a count on the section), and **Show problems** lists
them with a jump to each. Nothing is saved until you press **Review and save** (or Ctrl+S), which lists every
change in plain language. Changes that affect what this PC runs or allows (shortcut commands, rules,
enabling media/kill/Wi-Fi, widening the kill list) are marked **Dangerous** and need an explicit tick. The agent
keeps the last 10 versions (restoring one is reviewed the same way), writes the file atomically, and records
each change in the audit log (the calendar link is never printed). **Save and apply** restarts the agent
to apply changes (it comes back in about a second and the page stays signed in); this works when the agent was
started by the login script (`scripts\autostart.cmd`). **Save only** applies them at its next restart. If you
run the agent by hand, save and restart it yourself. **Discard changes** can be undone for a few seconds. **Search settings** (press `/` or Ctrl+K) finds any setting by its name or a plain word such as "wifi", "kill" or "prayer", opens its section and highlights the card. On a
narrow window the sections become a scrolling strip above the form; times are shown in your PC's time zone.

How it is kept safe: the page can change what this PC runs, so it is reachable only on this PC (the
loopback address, never over Wi-Fi) and only by the admin. You never paste the admin key: the command asks
the running agent for a **one-time code** (random, valid 60 seconds, single use, kept only as a hash) and puts it in
the address after a `#`, which browsers never send to a server; the page swaps it for a session token (30 minutes
idle, 8 hours at most, in memory only) and removes the code from the address bar. Phone keys, webhook keys and
Wi-Fi phones cannot reach any settings endpoint. The whole configuration is validated on the server before
anything is written: unknown settings, bad values, a rule pointing at a missing shortcut and malformed
commands are all rejected. If you sign out or close the tab, run `scripts\settings.cmd` again.

## Widgets

The panel has no tab bar: swipe left or right to move between pages (a small dot row shows where you are), and use the gear in the corner for settings. Pages:
**Home** (clock, weather, next calendar events, CPU, memory, uptime, battery, pushed values, shortcuts),
**System** (per-core CPU, GPU, network, disks, top programs by memory and by CPU, latency, containers),
**Info** (weather details, air quality, currency, crypto, Hacker News, calendar) and **Tools**
(pomodoro, timer, stopwatch, breathing, notes). The gear opens settings: 24-hour clock and night
dimming (the screen goes almost black with a dim clock between the hours you choose; a tap wakes it
for 30 seconds and is swallowed, so it cannot press a button underneath).

Power buttons (off by default): under Settings > PC actions, "Power buttons" adds a Power widget (Devices page) with Shut down, Restart, Sleep and Lock, each of which you can switch on or off. Shut down, restart and sleep need a 1.5 s hold on the phone plus a separate single-use confirmation; a shutdown or restart waits 30 seconds and shows a Cancel button, which runs `shutdown /a`. Lock is one tap. Every program and argument is fixed in the agent, requests are rate limited (4 a minute), and each one is written to the audit log. Windows only.

Styles: the panel and the Settings page come in six looks, picked from the Style control (the phone's settings sheet, and the Style button at the top of the Settings page): Graphite Desk Radio (default, with a Day Dial under the clock showing prayer times, events and now), Glazed Tile, Dot Matrix, Midnight Deck, Glass and Signal (Ink Wash, Surreal and Manga are archived in panel/archive). Every style draws the widgets in its own way, not just in its own colours: its own bars, charts, clock face and animated effects. Each style has its own colours, background, font, and motion (how tiles arrive, the idle background layer, the stat liquid and the page-swipe feel), all switched off for reduced motion. Fonts (Archivo, Bricolage Grotesque, Zen Old Mincho, Potta One, Reggae One, Gloock, Zen Kaku Gothic New, Dela Gothic One, Onest, Doto; open-licence) are bundled into the panel and served by the agent, so nothing loads from the internet. Each device remembers its own choice.

Glanceable by design: a banner says when the PC is unreachable (and since when) and the numbers dim so stale
data is never mistaken for live; CPU, memory and battery have meters, and a chip row flags a full disk, low
battery, high memory, a ping with no reply, a hot GPU or a weak Wi-Fi signal. On a phone lying on its side, every page (Home, System, Info and Tools) fits one screen with no scrolling; Home shows (clock with its Day Dial, the vitals, weather and prayer times, shortcuts and media keys; events, world clocks and pushed values move to Info), in portrait, Home scrolls. Shortcuts and media keys sit right under the clock and vitals on Home, and the clock tile says how old the PC's data is. Tiles are packed so a 2- or 4-column grid never has an empty cell, whatever widgets are on.
Touch targets are at least 44 px, hold-to-confirm also works from the keyboard, and dialogs trap focus and
close with Escape.

**Everything is read-only.** No widget can change anything on the PC. The agent samples in the
background and caches the results, so any number of panels costs the same, using only fixed system
tools with fixed arguments (never a shell, never anything a client sent). The tools, pomodoro, timer,
stopwatch, breathing and notes run entirely on the phone; notes live in that browser's storage (USB and
Wi-Fi are different addresses, so each keeps its own notes).

### Local widgets (no network)

| Widget | How | Config (`config.json` > `stats`) |
|---|---|---|
| CPU, memory, uptime, per-core load | Node `os` | always on |
| Network speed | `netstat -e` / `/proc/net/dev` (not macOS) | `"network": false` |
| Disks | `statfs` per drive | `"disks": false`, `"diskPaths": ["C:\\"]` |
| Top by memory, top by CPU | `tasklist`, PowerShell `Get-Process` / `ps`: names and numbers only | `"processes": false` hides both |
| GPU | `nvidia-smi` if present (NVIDIA only); hidden otherwise | `"gpu": false` |
| Battery | WMI / `/sys/class/power_supply`; hidden on desktops | `"battery": false` |
| Wi-Fi signal | `netsh wlan show interfaces` / `/proc/net/wireless`; this PC's own link, hidden on a wired PC; never reads the BSSID | `"wifi": false`, `"wifiName": false` |
| Latency | `ping`, only hosts you list (max 6) | `"ping": [{ "name": "Router", "host": "192.168.1.1" }]` |
| Containers | `docker ps`, off unless enabled | `"docker": { "enabled": true }` |

### Internet widgets (off until you configure them)

The **agent** fetches these; the phone never contacts the internet. Every request goes through one
gate that allows only https, a fixed list of hosts, no redirects, no cookies or credentials, a time limit
and a size limit. Responses are validated strictly and shown as plain text. Data that has not refreshed
for four intervals is hidden rather than shown stale. Put them under `"feeds"` in `config.json`:

```json
{
  "feeds": {
    "weather": { "latitude": 51.5, "longitude": -0.12, "name": "London", "units": "metric", "airQuality": true },
    "prayer": { "method": 16 },
    "currency": { "base": "USD", "symbols": ["EUR", "GBP"] },
    "crypto": { "ids": ["bitcoin", "ethereum"], "vs": "usd" },
    "news": { "count": 5 },
    "calendar": { "url": "https://.../basic.ics", "days": 7, "maxEvents": 5 }
  }
}
```

| Feed | Service | What leaves your PC |
|---|---|---|
| weather, air quality | Open-Meteo (no key) | the coordinates you typed |
| prayer times | Aladhan (no key) | the same coordinates (or its own), and a calculation method |
| currency | ExchangeRate-API open rates (open.er-api.com, daily, about 160 currencies) | the base currency code |
| crypto (display only) | CoinGecko (no key) | the coin ids |
| news | Hacker News via Algolia | nothing beyond the request itself |
| calendar | your own `.ics` link | the link (it is a secret: kept in `config.json`, never logged, public hosts only) |

Each service also sees your IP address, as any website does. The calendar reader keeps only titles and
times (no locations, notes, attendees or links). It handles all-day events, time zones, and daily,
weekly, monthly and yearly repeats with COUNT/UNTIL/EXDATE; edited single instances of a series and
unusual repeat rules are not supported. Invalid settings turn that feed off and say so in the log.
GitHub pull requests are not included: they need a token, which this design avoids.

Prayer times: `method` is Aladhan's calculation method (16 = Dubai, 4 = Umm Al-Qura, 2 = ISNA, 3 = MWL).
Without its own coordinates it borrows the weather ones. The panel shows the next prayer and a countdown
in the place's own time zone, and hides the times if they are not for today. Currency uses European
Central Bank rates, which do not include the UAE dirham: use USD (the dirham is pegged to it) or another
listed currency.

### World clocks

Chosen on the phone (gear > World clocks): up to six cities, stored on that phone only. Nothing is fetched.

### Actions on the PC (off unless you enable them)

These are the only widgets that *do* something, so they are narrow and off by default. In `config.json`:

```json
{ "controls": { "media": true, "kill": { "enabled": true, "allow": ["chrome", "Code"] } } }
```

- **Media and volume** (previous, play/pause, next, volume down/up, mute): the agent sends the same
  keys a keyboard's media buttons send, from a fixed list of six actions, at most 30 per 10 seconds.
  Windows only for now.
- **Ending a program**: a ✕ appears on the Top lists. Only a program *currently shown in those lists*
  can be ended, never one on the protected list (system programs, the shell, security software, and the
  agent and its launcher: `node`, `cmd`, `wscript`, `powershell`), and only after a separate 1.5-second hold
  on the phone plus a single-use confirmation from the agent. **Close** asks the program to quit (it may
  ask to save, and only works for programs with a window); **Force quit** ends it at once and can lose
  unsaved work. At most six per minute. `allow` (optional) narrows it further to the names you list.
- Clients only ever send an action or a program name; the command line is built by the agent. A webhook
  key cannot use either. Over Wi-Fi a phone with an enrolled certificate can, like it can run your shortcuts,
  so revoke a lost phone at once. Every use, and every refusal, is in the audit log.

### Arranging the widgets (layout)

Settings > **Layout** is a homescreen editor. The phone has **pages** you swipe between: a fresh one starts with five (Page 1 to Page 5), and you can add pages (up to eight), name them, put them in any order or delete one (its widgets are kept, hidden, so none is lost). Pick a page, **drag a tile to any cell**
(it stays there, gaps and all; it goes into empty cells or swaps with a tile its size, so nothing is pushed off the screen; the arrow keys do the same), **drag the corner of a tile** to size it (the grid is 8 columns by 4 rows on a landscape screen, 4 columns wide when the phone is upright; a tile can be from 1 by 1 cell, "Tiny", up to the whole screen and beyond; Shift and the arrow keys do the same from the keyboard; the preview marks where the screen ends), hide a tile, move it to another page, or add one from the list. Open a tile
to change its own options (clock face, how many rows a list shows) or jump to the settings that feed it; the
Shortcuts tile edits your shortcuts right there. Widgets with nothing to show yet are marked "Not set up" and stay
off the phone. The result is stored as `layout` in `config.json`, and phones follow it as soon as it is saved.

Widgets adapt to the size you give them: the panel measures each tile and each widget picks a layout to match (a clock gains its Day Dial beside the time when wide, a stat puts its number beside its meter when wide and short, trend charts stack in narrow tiles, lists show as many lines as fit, and small tiles drop secondary details; a one-cell tile shows just the one thing that matters). Where a tile has empty space it gets motion that belongs to it: a liquid level that rises with CPU, memory, battery or drive use; a sweeping second hand behind the clock; rain, snow, sun, fog or drifting cloud behind the weather; a crescent and stars behind prayer times; signal rings for Wi-Fi, latency and Bluetooth; a heartbeat for uptime; flowing dots for network traffic; a scan line over trends; a scrolling chart line for prices; a spinning fan for the GPU; a turning globe for world clocks; and pulsing rings while a timer runs; tiles that are full stay still, and reduced-motion phones get none. Layouts saved on the earlier, coarser grid are converted automatically. Every tile has a symbol next to its name (and in a one-cell tile the symbol replaces the name), and rows, pills and buttons carry symbols too. Text never drops below 13px at any size; bigger tiles get bigger text.

On the phone, press and hold a page (or gear > **Arrange widgets**) to move, resize, hide or add tiles with big
buttons; changes are saved to the PC a moment later. A phone can change only the layout, never anything else in
`config.json`, such a save is range-checked, limited to 30 a minute, and written to the audit log. Until you
arrange anything, the phone keeps its built-in pages exactly as before; **Reset to default** returns to them.

### Devices page: sound, camera switch, containers, batteries, live cameras (all off unless set up)

A **Devices** tab appears on the phone when any of these is configured:

```json
{
  "controls": { "audio": true, "cameraAccess": true, "docker": { "enabled": true, "allow": ["web"] } },
  "stats": { "deviceBatteries": true, "docker": { "enabled": true } },
  "cameras": { "items": [ { "id": "door", "name": "Front door", "url": "rtsp://user:password@192.168.1.20:554/stream1" } ] }
}
```

- **Sound** (`controls.audio`): a small mixer: a volume ring that is also the mute key, the volume as a number, a microphone key, a live loudness display, a slider and a slider per app that is making sound right now. The meter is a number from Windows, never audio: nothing is
  recorded and no sound reaches the phone. Windows only; the agent talks to Windows through one fixed helper
  program, and every value is range-checked first. At most 80 changes per 10 seconds.
- **Camera on/off** (`controls.cameraAccess`): flips the per-user Windows privacy switch (Settings > Privacy >
  Camera). It stops apps from using *any* camera; it does not unplug it, and an app that already has the
  camera open may need a restart. Blocking is one tap; allowing again needs the same 1.5 s hold and
  single-use confirmation as the other risky actions. It needs no administrator rights.
- **Containers** (`controls.docker`, plus `stats.docker`): a power button next to each listed container offers
  start, stop or restart, after a hold and a confirmation. Only names shown in the list can be controlled;
  `allow` narrows it further. At most six per minute.
- **Device batteries** (`stats.deviceBatteries`): the battery level Windows already knows for connected
  Bluetooth devices (names and a percentage).
- **Live cameras** (`cameras.items`, up to four): the agent pulls each camera's RTSP stream with **ffmpeg**
  (install it, or set `cameras.path`) and hands the phone plain pictures, about six a second. Only addresses on
  your own network are accepted (private, loopback or link-local, or a `.local` name). The phone never sees the
  address or password: the camera list it gets holds names only. A camera runs only while someone is watching,
  at most two at once, and a viewing session ends after ten minutes. Note that the address (with its password)
  is visible to other programs on this PC as ffmpeg's command line while a camera is open, and is stored in
  `config.json`; use a camera account that can only view.
- All of these need a device or admin key (or an enrolled phone over Wi-Fi), never a webhook key, and each
  change or refusal is in the audit log.

Left out on purpose because they read other tools' credentials: the Claude/Codex quota and approval
features. Also not included: OBS/MIDI, and GitHub (needs a token).

## Automatic phone connection

With the agent running (e.g. started at login), plugging the phone in is all you do. The agent
watches for authorized phones every 3 s, runs `adb reverse tcp:8765 tcp:8765` for each one
(and again if the tunnel is lost, e.g. after an adb restart), and opens the panel in Chrome on
the phone when it is plugged in. It finds `adb` on PATH, in the winget platform-tools folder, or
under `ANDROID_HOME`. Nothing else is automated: pairing a new phone still needs a device key.

Optional, in `~/.phonebox-safe/config.json` (read at startup):

```json
{ "adb": { "enabled": true, "serial": null, "openOnConnect": true, "fullscreen": true, "path": null, "browser": "com.android.chrome" } }
```

- `serial`: manage only that phone (`adb devices` shows it). Recommended if other Android devices
  ever get plugged in.
- `openOnConnect: false`: set up the tunnel but never open the browser. Note the panel is also
  opened when the agent restarts with the phone still plugged in.
- `fullscreen: false`: open the panel as a normal browser page. By default it opens with `?fs=1`, and a few seconds later the agent touches the middle of the phone screen once, which the panel turns into full screen (browsers only allow full screen on a touch; if the touch misses, the panel shows a "Touch the screen for full screen" cover you can tap yourself).
- `enabled: false`: turn the whole thing off.

It only ever runs these adb command shapes (`devices`, `reverse --list`, `reverse` for the agent's
own port, one `am start` to open the panel and, for full screen, `wm size` and one `input tap`), with fixed arguments and no shell. Tests cover this.
Be aware that while the tunnel is up, any app on the phone can reach the agent on `127.0.0.1:8765`;
the panel files are public, and everything else still needs a device key.

## Wi-Fi mode (optional; off by default)

Lets the phone reach the agent over your Wi-Fi or Tailscale instead of the USB cable. USB keeps
working alongside it.

**How it is protected.** A second HTTPS listener (default port 8766) accepts only phones that
present a client certificate issued by a private CA that lives in `~/.phonebox-safe/wifi/`. A
connection without one is refused during the TLS handshake, before any request is read, so a stranger
on your network cannot even load the panel or try keys. Each phone has its own certificate; revoking it
takes effect immediately. A Wi-Fi phone only ever gets the limited `device` role: the admin key and
webhook keys are ignored on that listener. The CA is name-constrained to private address ranges
(10/8, 172.16/12, 192.168/16, Tailscale 100.64/10, loopback), so even a stolen CA key could not
impersonate real websites to a phone that trusts it. Host and cross-site checks still apply.

### Android app

Follow [the USB and Wi-Fi setup steps](docs/SETUP.md#3-connect-them). Keep the USB cable connected for
the first Wi-Fi scan. The app exchanges the single-use code through the cable and stores its own
certificate. To switch back, choose **Connection help → Use USB**. **Use Wi-Fi** restores the saved pairing.

### Chrome on Android (manual certificate setup)

Use the following commands in the agent folder if you want the web panel in Chrome.
The native app handles its certificate during QR pairing.

```powershell
npm.cmd run wifi -- init                       # creates the CA and the server certificate
```

Add to `~/.phonebox-safe/config.json`:

```json
{ "wifi": { "enabled": true } }
```

Optional: `"port": 8766`, and `"bind": "192.168.1.20"` to listen on one interface only instead of all.
Then enrol the phone (USB connected; `--push` copies the two files to its Download folder):

```powershell
npm.cmd run wifi -- add "my phone" --push      # prints a one-time password; type it on the phone
```

**On the phone** (menu names vary by brand; searching Settings for "certificate" helps). A screen lock is required.
Settings > Security > Encryption & credentials > Install a certificate:
1. **CA certificate**: `phonebox-ca.crt` (Android shows a warning; expected).
2. **VPN & app user certificate**: the `.p12` file, with the password. Name it anything.

Delete the exported files afterwards: `npm.cmd run wifi -- clean`. Restart the agent
(`scripts\autostart.cmd stop`, then `start`), run `npm.cmd run wifi -- status` to see the address, and
open `https://<PC address>:8766/` in Chrome on the phone. Choose the certificate when asked. There is
no key to paste: the certificate is the pairing.

**Windows Firewall.** The first Wi-Fi listen may trigger a prompt; allow it on **Private** networks
only. `wifi -- status` prints the exact rule to add instead. Give the PC a fixed address (a DHCP
reservation) if you can; if the address changes, the server certificate renews itself at the next
agent start and the phone needs nothing new.

**Other commands:** `status`, `list`, `revoke <id>`. Client certificates last a year; enrol again before
they expire. The CA lasts five years. The server certificate renews automatically.

**Know the limits.** The CA key and every phone's `.p12` are as sensitive as the admin key: keep the
folder user-only and delete the exported files. Anyone who obtains a phone's `.p12` and its password
can act as that phone, so revoke it if a phone is lost. The certificates and `.p12` are produced by
code in `agent/src/x509.ts` and `agent/src/pkcs12.ts` (Node cannot create certificates); the tests
check them with real OpenSSL handshakes, but they have had no independent review.

## Run (development: hot reload)

```powershell
cd agent
$env:PHONEBOX_ALLOWED_ORIGINS = "http://127.0.0.1:5173"
npm.cmd start
# second window:
cd panel
npm.cmd run dev            # fails if 5173 is taken (strictPort), so the allowed origin stays valid
```

First start creates `~/.phonebox-safe/admin.key` (keep that directory user-only). Settings live in
`~/.phonebox-safe/config.json`, read at startup. **The easy way to edit it is the Settings page
(`scripts\settings.cmd`, see "Settings page" above).** You can still edit the file by hand; an invalid
file never stops the agent (the valid parts are used and the problems are logged). Example:

```json
{
  "shortcuts": [
    { "id": "calc", "label": "Calculator", "file": "calc.exe", "danger": "safe", "webhookSafe": true },
    { "id": "lock", "label": "Lock", "file": "rundll32.exe", "args": ["user32.dll,LockWorkStation"], "danger": "confirm" }
  ],
  "rules": [{ "when": { "key": "build", "equals": "done" }, "run": "calc" }]
}
```

Pair a phone: `POST /api/pair` with `Authorization: Bearer <admin.key>` and `{"name":"my phone"}`.
Create a webhook key: `POST /api/webhooks`. Secrets are shown once; only SHA-256 hashes are stored.

## Risks found in PhoneBox 0.9.5 and how this design handles them

| PhoneBox 0.9.5 | Here | Test |
|---|---|---|
| Loopback requests need no key | Every request needs a Bearer key | refuses unauthenticated requests |
| Webhook key accepted as `?token=` | Header only; query strings ignored | ignores credentials in the query string |
| Webhook → rule → any shortcut | Rules fire only `webhookSafe` shortcuts; `confirm` ones can never be `webhookSafe` | webhook-driven rules only fire webhookSafe |
| Settings API can change shortcuts | The Settings page exists, but only on this PC, only for the admin (a one-time code), never over Wi-Fi or for a phone/webhook key; everything is validated, reviewed in plain language, confirmed if dangerous, backed up and audited. Nothing else can edit config | is closed to everyone but an admin; needs an explicit confirmation for dangerous changes |
| Auto-update with no signature check | An installed copy only runs a release whose checksum list is signed with the release key, which is not on GitHub | refuses a wrong signature, a swapped file… |
| One pairing key for all phones | Per-device keys, individually revocable | revoked device keys stop working |
| Phone could hold a powerful key | Device role cannot administer; webhook role cannot read or run | device cannot administer / webhook keys… |
| Power actions | Single-use, 5 s confirmation challenge (panel: hold 1.5 s) | dangerous shortcuts need a single-use confirmation |
| Command text | Clients send only an id; argv is fixed; `execFile`, no shell | clients cannot inject arguments |
| DNS rebinding / CSRF | Host must be loopback with the real port; cross-site/unknown origins refused | rejects a foreign Host / cross-site |
| Brute force | 8 failures/min → 1-minute lockout | failure lockout |
| No audit trail | Hash-chained JSONL log, tamper-evident | audit log is hash-chained |
| Plaintext secrets | Credentials stored hashed (admin key is a user-only file) | secrets not on disk in plaintext |

## Bug reports and feedback

Settings › Feedback sends a bug or an idea, after showing exactly what will go. Errors can also be sent by
themselves; each copy asks once, and nothing goes until the answer is yes. Reports go to a small Cloudflare Worker
(`relay/`) that files them in a private repository. To set up your own: `relay\setup.ps1` (it says what you need).

## Releasing

Use the existing Android and update keystores. For the first release of a new project only,
set up the update key before building. Keep both private keys outside the repository.

1. Set matching versions in the agent package and Android Gradle configuration. Increment the Android version code.
2. Run the checks above, then run `scripts\android-release.ps1` and `scripts\build-release.ps1` in order.
3. Run `scripts\sign-release.ps1` in a local PowerShell console. Enter the update password at the hidden
   Java prompt. It verifies the signature and both files using the updater's public key. A pending file is
   unfinished work. After an interrupted run, sign again and verify the result before sharing anything.
4. Run `node scripts/verify-release.mjs`. Only use the matching installer, APK, `SHA256SUMS.txt` and
   `SHA256SUMS.txt.sig` from this build. Keep older releases in their own version folders.

Pushing a tag such as `v1.0.0` (it must match `agent/package.json`) runs `.github/workflows/release.yml`:
the agent tests, the Windows installer and, if the signing secrets are set, the signed APK. It ends in a
**draft** GitHub release with `SHA256SUMS.txt`; publish it by hand after a look. Without the secrets, build
the APK with `scripts\android-release.ps1` and attach it to the draft. `ci.yml` runs the tests and both builds
on every push to main.

## Updates

An installed copy looks at this repository's releases once a day and installs a newer one by itself. Switch that
off, or install by hand, in Settings › About. A phone on USB gets the newer app with it. A phone on Wi-Fi is
offered it, and Android asks before installing. The first copy with the updater has to be installed by hand.

## Not done yet

- **Wi-Fi mode on more phones.** Pairing and the second-monitor page over Wi-Fi work on one phone (a OnePlus Nord N10); other phones and Android versions have not been tried. See "Wi-Fi mode" for what to check.
- **Windows file ACLs.** `chmod 600` is best effort on Windows; put the data directory under a user-only ACL.
- **More widgets.** Only CPU/memory/shortcuts/pushed values so far. Do not add anything that reads other tools' credentials (e.g. Claude's OAuth token).
- **Android app.** Built (`android/`, `app.phonedeck`) and tested on a Nord N10 over USB; a restart with "Start with the phone" on is still to test.
- **Wake lock and full screen** work in code and the build passes, but the embedded browser I tested with denies both. Verify them on a real phone.
- The device key lives in the phone browser's `localStorage`; a non-extractable WebCrypto key would be stronger.
