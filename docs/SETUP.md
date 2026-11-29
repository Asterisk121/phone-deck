# Set up Phone Deck

Phone Deck turns an Android phone into a desk panel for your Windows PC. Setup takes about ten minutes.

![Phone Deck in the Graphite style](screenshots/graphite.png)

## 1. On the PC

1. Download `PhoneDeck-Setup-<version>.exe` and `SHA256SUMS.txt` from the release page. Check the file:
   `Get-FileHash .\PhoneDeck-Setup-<version>.exe` should print the same value as SHA256SUMS.txt.
2. Run the installer. It installs for your user account only and doesn't ask for administrator rights. The
   installer isn't code-signed yet, so Windows SmartScreen may warn you: choose **More info › Run anyway**.
3. Leave **Start Phone Deck when I sign in** ticked if the panel should always be there. The Phone Deck icon
   appears in the system tray.
4. Open **Phone Deck Settings** from the Start menu or the tray icon. The next steps happen on its
   **Settings** page, under **Phone connection**.

## 2. On the phone

1. Download `PhoneDeck-<version>.apk` from the same release page and open it. Android asks you to allow installs
   from your browser or file manager; allow it for this one install.
2. Open Phone Deck. It runs full screen in landscape.

## 3. Connect them

### With a USB cable (simplest)

1. On the phone, open **Settings › About phone** and tap **Build number** seven times. Then open
   **Developer options** and turn on **USB debugging**.
2. If Settings says the USB tool is missing, press **Get the USB tool**. It's Google's adb, about 7 MB.
3. Plug the phone into the PC and tap **Allow** on the phone. Phone Deck opens on the phone and pairs by
   itself. If it asks for a code, open **Pair the Phone Deck app** in Settings and scan the QR code with the
   app's **Scan pairing code** button.

### Over home Wi-Fi (no cable)

1. In Settings › **Over Wi-Fi**, press **Set up Wi-Fi**, turn on **Let phones connect over Wi-Fi**, then save.
2. If Windows Firewall would block it, press **Allow on home networks** and approve the Windows prompt.
3. Under **Add a phone**, type a name and press **Add phone**. If the phone is plugged in, its two files go
   straight into its Download folder. Note the password, which is shown only once.
4. On the phone, search Settings for **certificate**, then **Install a certificate**:
   - **CA certificate**: pick `phonebox-ca.crt`. Android warns you, which is expected.
   - **VPN and app user certificate**: pick the `.p12` file and type the password.
5. In Settings, open **Set up the Phone Deck app on Wi-Fi**. In the app, tap **Scan pairing code** and scan
   the QR code. The app trusts only this PC's certificate.

## 4. Make it yours

- **Style:** tap the sliders icon at the bottom right of the panel and pick one of five styles. Each phone keeps
  its own choice. The Settings page on the PC has a Style button too.
- **Tiles and pages:** on the PC, Settings has a **Layout** page for arranging tiles and a **Widgets** page for
  what each tile shows. Weather, calendar and the other internet widgets stay off until you set them up.
- **Start with the phone:** on a desk phone, long-press the Phone Deck icon, tap **Start with the phone** and
  switch it on. The panel then opens by itself after a restart. On Android 10 and later this switch is
  "Display over other apps". Phone Deck never draws over anything; Android just requires the switch.
- **Daily phone:** Phone Deck keeps the screen on only while the phone is charging, and does nothing in the
  background.

## The five styles

| Graphite Desk Radio | Glazed Tile |
|---|---|
| ![Graphite](screenshots/graphite.png) | ![Glazed Tile](screenshots/glaze.png) |
| **Ink Wash** | **Dot Matrix** |
| ![Ink Wash](screenshots/ink.png) | ![Dot Matrix](screenshots/matrix.png) |
| **Midnight Deck** | |
| ![Midnight Deck](screenshots/midnight.png) | |

## If something's wrong

- **"Waiting for the PC":** check that Phone Deck is running (the tray icon). For USB, check that the cable carries
  data and that USB debugging is on. For Wi-Fi, check that both are on the same network.
- **Remove a phone:** Settings › Your phones › Remove. Its key or certificate stops working at once.
- **Uninstall:** Windows Settings › Apps › Phone Deck. It asks whether to keep your settings, and whether to
  remove the Wi-Fi firewall rule.
