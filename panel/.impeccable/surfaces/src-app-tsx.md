---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/settings/SettingsApp.tsx"]
---

# Surface brief: PhoneBox Safe panel and settings

Scope: the phone panel (Home, System, Info, Tools, settings sheet) and the PC Settings page. Visitor mode: Operate.

## Audience, task, constraints
One owner glancing at an always-on spare phone from arm's length in a dim room, and administering from the PC. Tasks: read the time, what is next (prayer, calendar), PC vitals and warnings; run safe shortcuts; configure safely. Must keep every feature and the bento tile packing. The user wants several selectable styles with a switcher in settings, a default of Graphite Desk Radio, and nothing that reads as a dark blue dashboard, neon/gamer glow, hard to read from a distance, or childish.

## Direction contract

THESIS: A desk instrument with personality: warm graphite tiles and a single orange live signal, where the day itself is the signature (a Day Dial of ticks and a pointer). It refuses the generic dark-blue dashboard.
OWN-WORLD: Warm graphite ground (#151412) and warm-grey tiles, warm-white type, one grotesque (system-ui), orange (#ff7a1a) reserved for "live" (dial pointer, selected tab, primary action), rose-red and yellow for warn/crit, state shown with a lamp dot as well as colour. Rounded-square keys, hairline warm lines. Further styles share tokens: Glazed Tile (zellige glaze colour per job), Concourse Board (matte black, condensed flap numerals, amber lamp), Playful (bright colour-blocked tiles on aubergine).
STORY: The owner understands in one glance what time it is, what is next today and whether the PC needs attention, and trusts the numbers are live.
FIRST VIEWPORT: Landscape 4-column bento: a 2x2 clock tile with the Day Dial under the time (prayer and event ticks, orange pointer at now), beside four stat tiles (CPU, Memory, Drive, Uptime or Battery); row below: shortcuts and media; then weather and prayer. Portrait: tab bar at the bottom, same order in 2 columns. Primary actions sit in the thumb zone.
FORM: Assigned direction "Graphite Desk Radio" (Braun clock-radio grammar), position 3 of the grounded list; seed:003fd1e66a0ff506. Alternates built as switchable styles: Glazed Tile (pick), Concourse Board (competitive challenger signals-instruments-split-flap-concourse), Playful (user-requested).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
