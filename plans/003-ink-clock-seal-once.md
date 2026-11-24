# 003 — Ink Wash clock seal: no ease-in, no replay on every page

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: HIGH
- **Category**: Easing & duration
- **Estimated scope**: 2 files, 4 lines

## Problem

The red seal on the Ink Wash clock is stamped twice by two rules, with an `ease-in` curve (`cubic-bezier(.5, 0, .75, 0)` starts slow), after a 0.9–1.2s delay, every time the page is drawn.

```css
/* panel/src/art-ink.css:68-70 — current */
/* the seal on the clock is pressed, once */
:root[data-theme="ink"] .tile.clock::after { animation: ink-press-once .6s cubic-bezier(.5, 0, .75, 0) 1.2s backwards; }
@keyframes ink-press-once { from { opacity: 0; transform: scale(1.8) rotate(5deg); } 70% { opacity: 1; transform: scale(.94) rotate(5deg); } to { opacity: 1; transform: scale(1) rotate(5deg); } }
```

```css
/* panel/src/art-motion.css:62-63 — current */
:root[data-theme="ink"] .tile.clock::after { animation: ink-stamp .55s cubic-bezier(.5, 0, .75, 0) .9s backwards; }
@keyframes ink-stamp { from { opacity: 0; transform: scale(1.9) rotate(5deg); } to { opacity: 1; transform: scale(1) rotate(5deg); } }
```

## Target

One rule, a quick press with a strong ease-out, no delay:

```css
/* panel/src/art-ink.css — target (replaces lines 68-70) */
/* the seal on the clock is pressed: quick, from slightly larger, no delay */
:root[data-theme="ink"] .tile.clock::after { animation: ink-press-once 200ms cubic-bezier(0.23, 1, 0.32, 1) backwards; }
@keyframes ink-press-once { from { opacity: 0; transform: scale(1.12) rotate(5deg); } to { opacity: 1; transform: scale(1) rotate(5deg); } }
```

## Repo conventions to follow

- The strong ease-out token is `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` in `panel/src/panel.css` (motion block near the end, `:root { --ease-out: … }`). After plan 009 the rule may use `var(--ease-out)`; until then write the literal curve.

## Steps

1. In `panel/src/art-ink.css`, replace the three lines quoted above with the three target lines.
2. In `panel/src/art-motion.css`, delete the line `:root[data-theme="ink"] .tile.clock::after { animation: ink-stamp … }` and the `@keyframes ink-stamp …` line.
3. Search `panel/src` for `ink-stamp`; nothing must remain.

## Boundaries

- Do NOT change the seal's look (`content`, size, colour, position).
- Do NOT touch other Ink Wash animations.
- If lines differ, STOP and report.

## Verification

- **Mechanical**: `npx tsc --noEmit`, `npx vite build` from `panel/`.
- **Feel check**: `?theme=ink`, open the page with the clock:
  - the seal appears within a fifth of a second, settling from just larger; no wait, no slow start;
  - DevTools Animations at 10%: one animation on `.tile.clock::after`, 200ms, curve `cubic-bezier(0.23, 1, 0.32, 1)`;
  - with reduced motion on, the seal is simply there (the Ink reduced-motion rule at `art-ink.css:83` removes animations).
- **Done when**: only one `.tile.clock::after` animation rule exists in `panel/src`, using the target values.
