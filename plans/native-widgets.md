# All widgets native, with animations (asked 2026-12-08)

Order: Signal first, then Graphite, Glazed, Dot Matrix, Midnight, Frosted Glass.
Web references: panel/src/catalog.ts (widgets, sizes), art-*.css (effects), widgets.tsx / devices.tsx (content).

1. [x] Signal effects inside the native widgets: clock sweep, CPU/memory scan, GPU fan, network/phone flow (NativeAmbient.kt). Not yet: sound, power, shortcuts, blinking title square, clock digit print
2. [x] The nine native widgets laid out properly at every size (t s n w l f x)
3. [x] More widgets, Signal, all sizes: PC status (cores, trends, drive, disks, uptime, wifi, battery, top, ping, containers, gauge, stat). Wi-Fi, battery and containers only seen empty on this PC
4. [x] Info (weather, forecast, air, sun, moon, prayer, events, month, world, news, currency, crypto, messages, pushed, progress, countdown). Messages are read-only natively; widgets that are off on this PC only seen empty
5. [x] Tools (pomodoro, timer, stopwatch, breathing, notes, checklist, counter, stack). Notes, checklist and counter share the phone's storage with the web tiles; timers run in the app
6. [x] Devices (media, now-playing, audio devices, panic mute, push to talk, camera, steam, game widgets, cameras). Buttons that act on the PC not pressed in testing; now-playing, camera switch, current game and friends only seen empty or off; no camera set up
7. [x] Each other style's effects: the same picture per widget, drawn in the style's own material (NativeAmbient.finished); not a port of each web effect

Until a widget is native, a Home page holding it is drawn by the web panel (panel/src/nativehome.ts DRAWN).
