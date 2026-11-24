# 001 — Remove the Glazed Tile page-open tile flip

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: HIGH
- **Category**: Purpose & frequency
- **Estimated scope**: 1 file, 2 lines removed, 1 line edited

## Problem

In the Glazed Tile style every tile of an arranged page flips in from a 3D rotation for 700ms each time the page is drawn. Pages are drawn on every swipe, so this runs tens of times a day and makes every page change feel slow. It serves no purpose the page slide does not already serve.

```css
/* panel/src/art-glaze.css:14-15 — current */
:root[data-theme="glaze"] .lay > .tile { animation: gz-flip .7s cubic-bezier(.2, .8, .2, 1) backwards; }
@keyframes gz-flip { from { opacity: 0; transform: perspective(700px) rotateY(-80deg); } to { opacity: 1; transform: none; } }
```

It is also listed in the style's reduced-motion rule:

```css
/* panel/src/art-glaze.css:29 — current */
@media (prefers-reduced-motion: reduce) { :root[data-theme="glaze"] .tile::after, :root[data-theme="glaze"] .lay > .tile, :root[data-theme="glaze"] .tile > h3::before { animation: none !important; } }
```

## Target

No tile entrance animation in Glazed Tile. The page slide in `panel/src/App.tsx` (function `settle`) remains the only page-change motion.

```css
/* panel/src/art-glaze.css:29 — target */
@media (prefers-reduced-motion: reduce) { :root[data-theme="glaze"] .tile::after, :root[data-theme="glaze"] .tile > h3::before { animation: none !important; } }
```

## Repo conventions to follow

- Dot Matrix already removed its equivalent tile entrance (`mx-boot`) — `panel/src/art-matrix.css` has no `.lay > .tile { animation: … }` rule any more. Do the same here.

## Steps

1. In `panel/src/art-glaze.css`, delete line 14 (`:root[data-theme="glaze"] .lay > .tile { animation: gz-flip … }`) and line 15 (`@keyframes gz-flip …`).
2. In the same file, edit the reduced-motion rule (was line 29) to remove `:root[data-theme="glaze"] .lay > .tile, ` from its selector list, giving exactly the target line above.
3. Search the whole `panel/src` folder for `gz-flip`; there must be no remaining references.

## Boundaries

- Do NOT touch any other style file, the page slide in `App.tsx`, or the Glazed Tile ambients (`.amb-*`).
- Do NOT change any non-motion property.
- `panel/src/art-motion.css` lines 32-33 set `animation-delay` on `:root[data-theme] .lay > .tile:nth-child(...)`; leave them for plan 002.
- If the lines above do not match the file, STOP and report.

## Verification

- **Mechanical**: from `panel/`, run `npx tsc --noEmit` (no output) and `npx vite build` (ends with `✓ built in`).
- **Feel check**: open the panel with `?theme=glaze`, use an arranged layout, swipe between pages:
  - tiles appear together with the page slide; nothing rotates or fades after the slide ends;
  - in DevTools Animations panel at 10% speed, no animation is listed for `.tile` elements on page change.
- **Done when**: `grep -rn "gz-flip" panel/src` returns nothing and the build passes.
