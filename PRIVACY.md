# Privacy

Phone Deck runs on your own PC and phone. There is no Phone Deck server, no account, no analytics and no
crash reporting. Nothing about you or your PC is sent to the Phone Deck authors.

## What stays on your PC

Everything Phone Deck keeps lives in `%USERPROFILE%\.phonebox-safe`: settings (`config.json`), the hashed
keys of paired phones, the Wi-Fi certificates, the audit log, the agent log and, with Steam games on, a play
history (`games-history.json`: which game, from when to when), which you can turn off or clear in Settings. Uninstalling asks whether to
delete it.

## What the phone gets

Only what the panel shows: the tiles you set up, such as CPU and memory use, what is playing and the
volume. The phone talks only to your PC, over the USB cable or your home Wi-Fi. The Android app opens no other
address. It keeps the PC's address, the CA fingerprint from the pairing code and its own device key.

## What leaves your PC, and only when you turn it on

- **Internet widgets** (weather, prayer times, currency, crypto, news, calendar) are off until you set them
  up. The PC fetches them; the phone never contacts the internet. The README lists each service and what it
  receives. Each one also sees your IP address, as any website does.
- **Getting the USB tool** downloads Google's platform-tools from Google (or winget), only when you press the
  button.
- **Bug reports.** Off until you answer yes. Then an error is sent with the Phone Deck version and Windows or
  Android version, after names, file paths, addresses, keys and typed text are removed. Feedback you write is sent
  when you press Send, after you see it. Both go to the maintainer's Cloudflare Worker and are filed in a private
  GitHub repository. Logs and settings are never sent.
- **Updates.** An installed copy asks GitHub for its releases once a day and downloads a newer one. Switch this off
  in Settings › About; **Check for updates** then asks only when you press it.
- **Get the FPS helper** downloads Intel's PresentMon from its GitHub releases page, only when you press the button.
  The file is checked against a fixed SHA-256 and thrown away if it doesn't match.
- **A Steam Web API key** (optional, in the Steam games widget's settings) makes the PC ask Steam's servers for
  your achievements and which friends are online. Steam receives your key and your Steam account id. Without a key,
  Steam games uses only Steam's own files on your PC.

## Permissions on the phone

- **Camera:** only to scan the pairing code, asked the first time you scan.
- **Display over other apps:** only if you turn on "Start with the phone". Phone Deck never draws over other
  apps; Android requires this switch for an app to open itself after a restart.
- **Run at startup:** to open the panel after a restart when you have turned that on.
