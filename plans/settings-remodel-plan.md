# Settings remodel: four pages

Date: 25 Nov 2026. Status: **plan, waiting for approval**. Nothing has been changed yet.

## The four pages

```
 PhoneBox   ● Running          [ Search ]  Style   Sign out
 ┌──────────┐
 │ Home     │   ← what's connected, what's left to set up
 │ Layout   │   ← pages, widgets, live preview
 │ Widgets  │   ← pick a widget, change its settings
 │ Settings │   ← connection, style, automation, history
 └──────────┘
 ─────────────────────────────────────── Everything is saved  [Review and save]
```

These stay as they are on every page: the bottom bar with **Review and save**, the check before anything is written, the tick for risky changes, the ten earlier versions and the activity log.

## 1. Home

This is today's Home with nothing important lost:

- **Status:** whether the phone is connected, and by USB cable or Wi-Fi.
- **Get started:** a checklist that disappears once everything is done.
- **What the phone can do,** and the last save.

Each checklist step now links to one of the three other pages. For example, "Choose your town" opens the Weather widget on the Widgets page.

## 2. Layout

```
 [Page 1] [Page 2] [Page 3] [+ Add page]      Landscape | Upright      Rename · Move · Delete
 ┌──────────────────────── live preview: the real phone screen, 814 × 384 ─────────────────────┐
 │  11:28 PM 28        [ CPU ][ RAM ][ GPU ][ 🔋 ]                                              │
 │  Monday 24          [ ⏻   ⟲   ☾   🔒        ]                                               │
 │  [ Network ] [ Sound ··········· ] [ Shortcuts ]                                            │
 └─────────────────────────────────────────────────────────────────────────────────────────────┘
 ┌──── arrange: same grid, same positions ──────────────────────────┐  ┌─ Selected: Sound ─────┐
 │ ┌Clock──────┐┌CPU┐┌RAM┐┌GPU┐┌Bat┐                                │  │ Size  Small Wide Large │
 │ │        ⚙ ✕││⚙ ✕││⚙ ✕││⚙ ✕││⚙ ✕│   drag to move,               │  │ ⚙ Widget settings      │
 │ └───────────┘└───┘└───┘└───┘└───┘   corner to resize            │  │ ✕ Remove from page     │
 │ ┌Network┐┌Sound─────────┐┌Shortcuts┐                            │  └────────────────────────┘
 │ └───────┘└──────────────┘└─────────┘          [+ Add widget]     │
 └──────────────────────────────────────────────────────────────────┘
```

**Live preview.** This is the actual phone panel, drawn inside the page at the phone's real size and scaled down to fit. It shows your unsaved layout, so every drag or resize appears right away. It updates as you edit, in your chosen style.

- **Live data** (clock, CPU, weather and so on) is shown wherever it's available.
- **Sample data** fills in when a widget's data source is still off, such as no calendar link yet. Those tiles are marked "Sample" and link to their settings.
- **Nothing can be pressed** in the preview. Shortcuts and power buttons only show what they do.

**Arrange.** The grid under the preview is today's editor:

- **Moving and sizing:** drag a tile to move it, drag its corner to resize it.
- **On every tile:** **⚙** opens that widget on the Widgets page, and **✕** removes it from the page.
- **Selecting:** clicking a tile in the preview or the grid selects it in both.

**Pages:** add, rename, reorder and delete pages, as today. **Landscape and Upright** switch the preview and the grid together.

**Add widget:** a searchable list grouped as Time, This PC, Internet, Sound & media, Controls and Tools. Each widget shows whether it's already placed and whether it needs setting up first.

## 3. Widgets

```
 Widget: [ Weather                         ▾ ]   (search inside the dropdown; grouped; shows "On page 1" / "Not placed")
 ┌ Weather ────────────────────────────────────────────┐  ┌ preview of this widget ┐
 │ The temperature and sky where you live.             │  │  ☀ 36°C  Clear         │
 │ On page 1 · [Go to it in Layout]  [Remove]          │  │  Feels like 40°C       │
 │                                                     │  └────────────────────────┘
 │ Your town   Dubai          [ Find a town … ]        │
 │ Units       °C and km/h                             │
 │ Air quality too                              ( on ) │
 │ Shared with: Forecast, Sun, Air quality, Prayer     │
 │ ▸ More options                                      │
 └─────────────────────────────────────────────────────┘
```

**The dropdown** lists all 53 widgets. You can search inside it, and each one shows where it's placed. Choosing one opens only its settings, which come in four kinds:

1. **Its data:** for example Weather's town and units, Currency's codes, the Calendar link, or which drives Disks shows.
2. **What it lets the phone do:** for example Power's on switch and which buttons, the Sound widget's volume and microphone, or Now playing.
3. **How this tile looks:** today's per-tile options, such as clock face, rows to show or the countdown date.
4. **Shared settings,** marked "Shared with …". One town is used by Weather, Forecast, Sun, Air quality and Prayer times, so changing it in one changes it everywhere.

**Some widgets have more:**
- **Shortcuts:** the shortcut list with the app picker.
- **Latency:** its list of addresses.
- **Containers:** Docker options.
- **Camera:** the camera list.

**Widgets with nothing to set** say so plainly, for example "The Stopwatch has no settings."

A small preview of the selected widget shows it on its own at its size.

## 4. Settings

One scrolling page with a short contents list at the top. There are no sub-pages.

- **Phone connection:** USB steps and status, Wi-Fi set up and phones added by button, and your phones with Remove.
- **Style:** the five styles inline, instead of in a pop-up.
- **Automation:** rules and webhook keys.
- **System:** USB tunnel options, the Wi-Fi port, the ffmpeg location, and the "show busiest programs" privacy switch.
- **History:** what happened, and earlier versions to restore.
- **Sign out.**

## Two choices (my recommendation first)

1. **Per-widget options that live on the phone today.** World clock cities, the default clock face and 24-hour time are saved on each phone, so the PC can't show them. I recommend moving them to the PC so the Widgets page can edit them, and every phone then shows the same thing. Screen behaviour stays on each phone: night dimming, keep the screen on, full screen and burn-in shift.
2. **Where you edit the layout.** I recommend the preview on top with the editable grid below it, as drawn above. Dragging directly on the live preview is possible, but harder to make reliable on an old phone's panel code.

## How it gets built (about 3–4 days)

1. **Preview mode in the phone panel.**
   - **Display only:** `/?preview=1` shows the panel without fullscreen, wake lock or any action that runs.
   - **Live data:** it reads state with the Settings sign-in, which is already allowed and stays on this PC only.
   - **Your edits:** it takes the unsaved layout and settings from the Settings page through a message between the two.
   - **Sample data:** it fills in widgets whose data is off.
2. **Widget settings map.** One table that links each widget id to its setting blocks. The blocks are today's Settings pieces, reused. It replaces the catalog's "needs: tab" links.
3. **Layout page:** the preview with the grid below, a gear and ✕ on each tile, the Add widget picker, and pages.
4. **Widgets page:** the searchable dropdown, the four kinds of settings, the per-widget preview and the "Shared with" notes.
5. **Settings page:** a single scrolling page with contents; the old sections are removed.
6. **Moving phone-side widget options to the PC** (if you approve choice 1). The first time a phone connects, its current world clocks and clock face are copied to the PC, so nothing is lost.
7. **Checks:**
   - agent tests and the panel build;
   - the preview matching the phone pixel for pixel (same layout, same size);
   - all five styles, contrast, and narrow windows;
   - search still finding every setting, and the phone itself unchanged.

## Not changing

- **Safety:** what the phone can do, and the safety rules behind it.
- **Saving:** the save, review and backup flow.
- **The agent's settings checks:** the server still checks every setting before saving it.
- **The phone panel:** it looks and works the same, apart from the preview mode it gains.
