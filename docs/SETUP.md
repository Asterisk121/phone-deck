# Set up Phone Deck

Phone Deck turns an Android phone into a desk panel for your Windows PC. Setup takes about ten minutes.

![The Phone Deck app on an Android phone](screenshots/phone-home.png)

## 1. On the PC

1. Download `PhoneDeck-Setup-<version>.exe` and `SHA256SUMS.txt` from the release page. Check the file:
   `Get-FileHash .\PhoneDeck-Setup-<version>.exe` should print the same value as SHA256SUMS.txt.
2. Run the installer. It installs for your user account only and doesn't ask for administrator rights. The
   installer isn't code-signed yet, so Windows SmartScreen may warn you: choose **More info › Run anyway**.
3. Leave **Start Phone Deck when I sign in** ticked if the panel should always be there. The Phone Deck icon
   appears in the system tray.
4. Open **Phone Deck Settings** from the Start menu or the tray icon. The next steps are in its
   **Phone** section.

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

### Over home Wi-Fi

1. Connect the Android app by USB as above. Keep the cable attached for the first Wi-Fi setup.
   Connect the phone to the same home network as the PC.
2. On the PC, open **Settings → Phone → Wi-Fi**. Choose **Set up Wi-Fi** if needed, enable
   **Let phones connect over Wi-Fi**, then **Review and save → Save and apply**.
3. If offered, choose **Allow on home networks** and approve the Windows prompt for your private network.
4. Open **Set up the Phone Deck app on Wi-Fi → Show a Wi-Fi code**. On the phone, choose
   **Scan pairing code**. Scan the code labeled with the PC address on your home network.
   **Other networks** lists additional adapters. Each code works once and expires after five minutes.
5. Once the app connects over Wi-Fi, unplug the cable. The app stores its own certificate.
   Manual certificate installation under **Add a phone** is for the [browser setup](../README.md#chrome-on-android-manual-certificate-setup).

From beta.25, a phone set up both ways uses the cable while it is in and Wi-Fi while it is out.

If disconnected, open **Connection help → Use USB** to return to the cable. From beta.22,
**Use Wi-Fi** brings back the saved pairing. If the PC address changed or the phone was removed,
reconnect the cable and scan a fresh code.

## 4. Make it yours

- **Style:** tap the sliders icon at the bottom right of the panel and pick one of six styles. Each phone keeps
  its own choice. The Settings page on the PC has a Style button too.
- **Tiles and pages:** on the PC, Settings has a **Layout** page for arranging tiles and a **Widgets** page for
  what each tile shows. Weather, calendar and the other internet widgets stay off until you set them up.
- **Start with the phone:** on a desk phone, long-press the Phone Deck icon, tap **Start with the phone** and
  switch it on. The panel then opens by itself after a restart. On Android 10 and later this switch is
  "Display over other apps". Phone Deck never draws over anything; Android just requires the switch.
- **Daily phone** — The screen stays awake while the app is open by default. Under **Screen**, turn off
  **Keep the screen on** to limit this to charging.

## The six styles

| Graphite | Glazed |
|---|---|
| ![Graphite](screenshots/graphite.png) | ![Glazed](screenshots/glaze.png) |
| **Dot matrix** | **Midnight** |
| ![Dot matrix](screenshots/matrix.png) | ![Midnight](screenshots/midnight.png) |
| **Glass** | **Signal** |
| ![Glass](screenshots/glass.png) | ![Signal](screenshots/signal.png) |

## If something's wrong

- **"Waiting for the PC":** check that Phone Deck is running (the tray icon). For USB, check that the cable carries
  data and that USB debugging is on. For Wi-Fi, check that both are on the same network.
- **Remove a phone:** Settings › Phone › Your phones › Remove. Its key or certificate stops working at once.
- **Uninstall:** Windows Settings › Apps › Phone Deck. It asks whether to keep your settings, and whether to
  remove the Wi-Fi firewall rule.
