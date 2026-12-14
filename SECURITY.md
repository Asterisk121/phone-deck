# Security

Phone Deck lets a phone press buttons on your PC, so it is built to refuse by default. The README's "Risks"
table lists what changed from PhoneBox 0.9.5 and the test that covers each item. In short:

- The agent listens on 127.0.0.1 only. Wi-Fi is off until you turn it on, and then it needs TLS and a client
  certificate issued by your PC's own CA.
- Every API request needs a key. Each phone has its own key, which you can revoke, and phones can never change
  settings. The Settings page works only on the PC itself.
- Phones send only shortcut ids, never command text. Power actions need a confirmation that can be used once.
- Every sensitive action goes into a hash-chained audit log.
- The Android app shows only your PC's address. It trusts only the CA named in its pairing code, has no
  JavaScript bridge, and has file access and backups turned off.
- Bug reports are off until you allow them. The app holds no GitHub key: reports go to a relay that does, which
  accepts only a few short fields and cannot read anything back to the sender.
- An installed copy installs new releases by itself (Settings › About switches that off). It only runs a release
  whose checksum list is signed with the release key. That key stays on the maintainer's PC, so access to the GitHub
  account alone is not enough. The phone app is only ever fetched from your own PC, and Android refuses one signed
  with a different key.

## Reporting a problem

Please report security problems privately to the repository owner, not in a public issue. Say what you found,
how to reproduce it and which version you used. You should get a reply within a week.

## Checking a download

Each release lists the SHA-256 of every file. Compare it before you install:

```powershell
Get-FileHash .\PhoneDeck-Setup-1.0.0.exe -Algorithm SHA256
```

The Windows installer is not code-signed yet, so SmartScreen warns that it comes from an unknown publisher.
Check the hash, then choose More info › Run anyway. The Android APK is signed. Every later version must carry
the same signing certificate, or Android refuses to install it over the old one.

## Virtual display driver

Settings can install the bundled Virtual Display Driver (third_party/vdd). Only the PC owner can start it (never a
phone), Windows asks for administrator permission, and the elevated step re-checks the file against a fixed SHA-256
and its SignPath Foundation signature before using it. Each attempt is in the activity log. The script that asks for
elevation lives in the per-user install folder, so a program already running as you could change what you are asked
to approve, as with any per-user installer.
