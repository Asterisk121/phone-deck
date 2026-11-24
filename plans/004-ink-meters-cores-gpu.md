# 004 — Ink Wash meters and CPU cores: animate on the GPU

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: MEDIUM
- **Category**: Performance
- **Estimated scope**: 1 file (`panel/src/art-ink.css`), about 10 lines

## Problem

Ink Wash animates meter `width` and core-bar `height`. Both trigger layout and paint on every stat update (every 2s) on an old phone. Durations are 1.2–1.4s.

```css
/* panel/src/art-ink.css:80-81 — current */
:root[data-theme="ink"] .meter > span, :root[data-theme="ink"] .lvl .fill { transition: width 1.2s cubic-bezier(.3, .1, .2, 1); }
:root[data-theme="ink"] .cores > span { transition: height 1.2s cubic-bezier(.3, .1, .2, 1); }
```

```css
/* panel/src/art-ink.css:126-128 — current (start of the bristle-mask rule) */
:root[data-theme="ink"] .meter > span {
  transition: width 1.4s cubic-bezier(.3, .1, .2, 1);
  -webkit-mask: repeating-linear-gradient(180deg, #000 0 1.5px, rgba(0, 0, 0, .55) 1.5px 2.5px), repeating-linear-gradient(90deg, #000 0 26px, rgba(0, 0, 0, .8) 26px 46px); -webkit-mask-composite: source-in;
```

How the data reaches CSS today:
- Meter bars: `panel/src/tiles.tsx` `Meter` sets `style={{ '--v': 0.02…1 }}` on the `span`; `panel/src/panel.css` `.meter > span` uses `width: calc(var(--v, 0) * 100%)`.
- Core bars: check how `.cores > span` heights are set (`panel/src/widgets.tsx`, `CoresTile`). If heights are inline `height: N%`, add a `--c` variable alongside on the same span (value 0–1) as the first step.

## Target

Ink keeps its slow brush feel (the owner chose a slow, damp style), so the duration stays 1.2s; only the property changes:

```css
/* target */
:root[data-theme="ink"] .meter > span { width: 100%; transform: scaleX(var(--v, 0)); transform-origin: left center; transition: transform 1.2s cubic-bezier(.3, .1, .2, 1); }
:root[data-theme="ink"] .cores > span { height: 100%; transform: scaleY(var(--c, .05)); transform-origin: 50% 100%; transition: transform 1.2s cubic-bezier(.3, .1, .2, 1); }
```

The bristle mask on `.meter > span` (line 127 onward) scales with the bar under `scaleX`, which would stretch the bristle pattern. Move that mask onto `.meter` (the track) so the pattern stays fixed while the fill scales beneath it.

## Repo conventions to follow

- Exemplar: Dot Matrix does exactly this in `panel/src/art-matrix.css` (block "motion review (2026-11-19)"): the dot mask is on `.meter`, the span is `width: 100%; transform: scaleX(var(--v, 0)); transform-origin: left center;`.
- Variables are set on the element that is transformed, never on a parent.

## Steps

1. Replace `panel/src/art-ink.css:80` with the target `.meter > span` line (drop the dead `.lvl .fill` selector).
2. If `CoresTile` sets inline `height`, add `'--c': (pct / 100).toFixed(3)` to the same inline style object (cast `as CSSProperties`, imported from `react`). Then replace `art-ink.css:81` with the target `.cores > span` line.
3. In the rule at `art-ink.css:126`, delete the `transition: width 1.4s …` line. Move its `-webkit-mask`, `mask` and `-webkit-mask-composite` declarations into a new rule `:root[data-theme="ink"] .meter { … }`.
4. Confirm no other Ink rule sets `transition: width` or `transition: height` (search `art-ink*.css`).

## Boundaries

- Do NOT change the 1.2s duration or the curve.
- Do NOT touch `ink-paint`, `ink-pull` (sparkline arrival) or `ink-stand` (cores arrival).
- Ink only. Other styles are plan 005.
- If `CoresTile` does not set heights inline, STOP and report what it does.

## Verification

- **Mechanical**: `npx tsc --noEmit`, `npx vite build` from `panel/`.
- **Feel check**: `?theme=ink`, home page:
  - meters still grow with the soft brush timing when values change;
  - the bristle texture does not stretch as a meter grows;
  - DevTools Performance: during a stat update there are no Layout events attributed to `.meter` or `.cores` spans.
- **Done when**: no `transition: width` or `transition: height` remains in `panel/src/art-ink*.css`.
