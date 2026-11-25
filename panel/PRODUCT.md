# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

<!-- The user chose "adaptive". Today both surfaces are web (a PWA in Chrome on the phone, a web page on the PC); no native app exists yet. Confirm what "adaptive" is meant to cover before any native work. -->

## Users

One person: the owner, on their own Windows PC, with an old Android phone set up as an always-on desk panel (over a USB cable by default, or Wi-Fi). The same person administers it from the PC. Nobody else is a confirmed audience.

## Product Purpose

PhoneBox Safe turns a spare Android phone into a glanceable desk panel for a Windows PC: clock, system vitals, weather, prayer times, calendar, world clocks, one-tap shortcuts, media keys and a few tools. The PC-side Settings page lets the owner configure everything in plain language. It is a hardened rebuild of the PhoneBox idea, designed so a phone can never make the PC run anything the owner has not configured. Success is a panel that is readable from arm's length, trustworthy, and safe to leave on all day.

## Positioning

The phone only ever sends the id of a shortcut or a fixed action; the commands live on the PC, hashed keys gate every call, the agent has no runtime dependencies, and risky actions need a deliberate hold. Neighbouring "phone as dashboard" tools run what the client sends.

## Operating Context

- Phone: always on, mounted at a desk, viewed from about arm's length, landscape or portrait; dims at night; reached over USB (adb tunnel) or Wi-Fi with a per-device certificate.
- PC: a Node agent started at login by `scripts\autostart.cmd`; configuration edited through the Settings page opened by `scripts\settings.cmd` (one-time sign-in code), never by pasting an admin key.
- The panel is served by the agent from `panel/dist`; Settings is `settings.html` on the PC's loopback address only.

## Capabilities and Constraints

- Everything is local. No accounts, no cloud service of ours; online widgets (weather, prayer, currency, crypto, news, calendar) are fetched by the agent, never the phone, and are off until enabled.
- Settings changes are validated on the server, shown as a plain-language review, backed up, and audit-logged. Dangerous changes need an explicit tick.
- Panel actions: run configured shortcuts, media and volume keys, end programs from the Top lists (each opt-in; protected programs can never be ended).
- The agent has zero runtime dependencies and runs TypeScript directly on Node.
- Touch targets are at least 44 px, hold-to-confirm works from the keyboard, dialogs trap focus.
- Open: what "adaptive" platform means in practice (see Platform).

## Brand Commitments

The name is PhoneBox Safe. The owner wants a look with personality: default style Graphite Desk Radio (warm graphite, one orange live signal, a Day Dial), with Glazed Tile, Ink Wash, Dot Matrix and Midnight Deck selectable from a Style control in both surfaces (Surreal and Manga were retired). The Settings page must be usable by someone who is not technical: plain words, pick from lists instead of typing paths or coordinates, advanced options folded away. Binding: nothing that reads as a dark blue dashboard, neon or gamer glow, hard to read at a distance, or childish. Drawn SVG icons (no emoji), bento-style tiles. No other brand assets or voice rules were set.

## Evidence on Hand

No testimonials, customers or benchmarks exist; do not invent any. The code and README in the parent folder (`phonebox-safe`) document the security model and behaviour. Design critiques and snapshots live in `.impeccable/critique/`.

## Product Principles

1. Safety before convenience: nothing runs unless the owner configured it, and risky actions are deliberate.
2. Glanceable at a desk: the important number is readable from arm's length, and stale data is never mistaken for live.
3. Local and dependency-free: no cloud, no accounts, no runtime dependencies in the agent.
4. Say the consequence in plain words: Settings and errors explain what will happen, not just what is wrong.

## Accessibility & Inclusion

Touch targets of at least 44 px, keyboard operation for every control (including hold-to-confirm), visible focus, dialogs with focus management, text contrast of at least 4.5:1 for meaningful text, `prefers-reduced-motion` respected, safe-area insets honoured.
