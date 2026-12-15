# Changelog

## 1.0.0-beta.21

- Your phone's camera as a webcam on the PC (Windows 11): add Phone Deck Camera in Settings, Phone, Webcam, switch it on in the phone's settings, then pick it in any app. It works over the cable and over Wi-Fi, and you can switch between the front and back camera while it runs
- Two new one-button widgets: Phone camera and Switch camera
- While no phone is sending, the camera shows a "Waiting for your phone" picture

## 1.0.0-beta.17

- New one-button widgets: Phone speaker and Phone microphone. The Sound widget can move this phone's volume while the speaker is on (a PC / Phone switch beside the slider)

## 1.0.0-beta.16

- The phone keeps its screen on while Phone Deck is open, also over Wi-Fi when it is not charging; a Screen setting turns that off

## 1.0.0-beta.15

- Settings are regrouped: on the PC, Connect and Use the phone as; on the phone, Look, Screen, Sound, Games and This phone

## 1.0.0-beta.14

- Phone as a webcam is now one button in Settings that opens the Windows page for it

## 1.0.0-beta.13

- Settings has an Install VB-CABLE button for the phone microphone
- A volume slider for the PC's sound on the phone, in the app's settings under Sound

## 1.0.0-beta.12

- The phone can play the PC's sound (turn it on in Settings on the PC)
- The phone can be the PC's microphone, through the free VB-CABLE
- The phone's settings have an About section with versions and updates
- The second screen takes the phone's shape, so there are no black bars
- Settings > Wi-Fi can install the USB tool (adb) too
- Settings explains how to use the phone as a webcam with Windows or Android

## 1.0.0-beta.11

- Settings has an Install ffmpeg button when the PC has none, so nobody needs PowerShell
- Fixed: "Check for updates" could name an older version as the newest one

## 1.0.0-beta.10

- Phone as a monitor: when there is no picture, the phone now says why instead of "Connecting" forever
- Settings says when ffmpeg is missing, and Phone Deck finds it right after you install it

## 1.0.0-beta.9

- Fixed: choosing a shortcut button look made Settings unable to save anything
- Phone as a monitor: a display on a second graphics card (where a virtual display can end up) can now be shown

## 1.0.0 (not released yet)

First release of Phone Deck: a desk panel for your Windows PC, shown on an Android phone.

- **Phone as a monitor:** Settings can add a virtual display (the free Virtual Display Driver, with Windows'
  permission) and choose which display the phone shows.
- **Feedback:** send a bug or an idea from Settings, and allow automatic bug reports (off until you say yes).
- **Updates:** an installed copy installs new signed releases by itself (Settings › About switches this off), and
  a phone on Wi-Fi is offered the newer app.
- **Layout:** put a widget in any grid cell; it stays there instead of sliding to the top left. The phone app
  now gives each widget the same size as the Settings preview.
- **PC:** a Windows installer for your user account only, with no administrator rights needed. It adds a tray
  icon, an optional start at sign-in and a Settings page (Home, Layout, Widgets, Settings). An uninstaller keeps
  your settings unless you ask it to delete them.
- **Phone connection:** over a USB cable (adb) or home Wi-Fi (TLS with this PC's own certificates). Each phone
  gets its own key, and pairing works by QR code. Settings can fetch the USB tool and add the Wi-Fi firewall
  rule.
- **Android app (`app.phonedeck`):** a full-screen panel. It opens when you plug the phone in, pairs by QR code,
  pins Wi-Fi to your PC's CA, and can start with the phone (opt in). It keeps the screen on only while charging,
  so it also suits a daily phone.
- **Panel:** five styles (Graphite Desk Radio, Glazed Tile, Ink Wash, Dot Matrix, Midnight Deck), widgets, pages
  and night dimming.
- **Security:** see SECURITY.md.
