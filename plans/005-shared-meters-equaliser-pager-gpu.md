# 005 — Meters, equaliser and page dots on the GPU in Graphite and Glazed Tile

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: MEDIUM
- **Category**: Performance
- **Estimated scope**: 2 files (`panel/src/panel.css`, `panel/src/sound.css`), about 10 lines

## Problem

The shared (Graphite / Glazed Tile) rules animate layout properties on live data:

```css
/* panel/src/panel.css:92 — current */
.meter > span { display: block; height: 100%; width: calc(var(--v, 0) * 100%); border-radius: 3px; background: var(--tile-fill); transition: width .4s; }
```

```css
/* panel/src/sound.css:27-28 — current */
.mx-viz .b i { display: block; width: 100%; height: calc(var(--h, .07) * 100%); min-height: 4px; border-radius: 3px; background: linear-gradient(to top, var(--tile-fill), color-mix(in srgb, var(--tile-fill) 50%, var(--tile-fg))); transition: height .2s ease-out; }
.mx-viz .b::after { content: ""; position: absolute; left: 0; right: 0; bottom: calc(var(--pk, 0) * 100%); height: 2px; border-radius: 3px; background: var(--tile-fg); opacity: .65; transition: bottom .25s ease-out; }
```

```css
/* panel/src/panel.css:462-463 — current */
.pager i { width: 7px; height: 7px; border-radius: 50%; background: var(--line); transition: background .2s, width .2s; }
.pager i[data-on="true"] { width: 22px; border-radius: 4px; background: var(--accent-solid); }
```

`--v` is set on the meter span itself (`panel/src/tiles.tsx`, `Meter`); `--h` on each `i` and `--pk` on each `.b` (`panel/src/devices.tsx`, `Visualizer`).

## Target

```css
/* panel.css — target */
.meter > span { display: block; height: 100%; width: 100%; border-radius: 3px; background: var(--tile-fill); transform: scaleX(var(--v, 0)); transform-origin: left center; transition: transform 300ms var(--ease-out); }
.pager i { width: 7px; height: 7px; border-radius: 4px; background: var(--line); transition: background-color 200ms var(--ease-out), transform 200ms var(--ease-out); }
.pager i[data-on="true"] { transform: scaleX(3.14); background: var(--accent-solid); }
```

```css
/* sound.css — target */
.mx-viz .b i { display: block; width: 100%; height: 100%; border-radius: 3px; background: linear-gradient(to top, var(--tile-fill), color-mix(in srgb, var(--tile-fill) 50%, var(--tile-fg))); transform: scaleY(max(var(--h, .07), .07)); transform-origin: bottom; transition: transform 200ms var(--ease-out); }
.mx-viz .b::after { content: ""; position: absolute; left: 0; right: 0; top: 0; bottom: 0; border-top: 2px solid var(--tile-fg); opacity: .65; transform: translateY(calc((1 - var(--pk, 0)) * 100% - 2px)); transition: transform 250ms var(--ease-out); }
```

`--ease-out` is defined in `panel/src/panel.css` (motion block near the end: `:root { --ease-out: cubic-bezier(0.23, 1, 0.32, 1); … }`).

## Repo conventions to follow

- Exemplar: Dot Matrix already does all three in `panel/src/art-matrix.css` (block "motion review (2026-11-19)"). Copy its approach into the shared rules.
- Leave the Dot Matrix and Ink overrides in place; they are more specific and still win.

## Steps

1. Replace `panel/src/panel.css:92` with the target `.meter > span` line.
2. Replace `panel/src/panel.css:462-463` with the two target `.pager i` lines. (`scaleX(3.14)` makes the 7px dot read as the 22px active pill. A scaled radius looks slightly squashed; if that is visible at 100%, STOP and report rather than improvising.)
3. Replace `panel/src/sound.css:27-28` with the two target lines.
4. Do not edit the reduced-motion rule at `sound.css:88`; it already sets `transition: none` on these elements.

## Boundaries

- Do NOT edit `art-ink*.css` (plan 004) or the Dot Matrix block.
- Do NOT change colours or sizes other than those shown.
- If any excerpt differs, STOP and report.

## Verification

- **Mechanical**: `npx tsc --noEmit`, `npx vite build` from `panel/`.
- **Feel check**: `?theme=graphite` and `?theme=glaze`:
  - meters grow smoothly from the left on refresh, with rounded ends intact at full width;
  - the equaliser bars rise from the floor, and the peak line rides above them without jitter;
  - the page dot stretches into a pill on swipe;
  - DevTools Performance during music playback: no Layout events per frame from `.mx-viz`.
- **Done when**: `panel.css` and `sound.css` contain no `transition` on `width`, `height`, `left` or `bottom`.
