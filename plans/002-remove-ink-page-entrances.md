# 002 — Remove the Ink Wash per-page tile entrances

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: HIGH
- **Category**: Purpose & frequency, Easing & duration
- **Estimated scope**: 2 files, about 6 lines

## Problem

Ink Wash plays two overlapping tile entrances, plus a delayed title-marker dab, on every page draw (every swipe, tens of times a day). Together they last over a second and blur the content the user just swiped to.

```css
/* panel/src/art-ink.css:63-67 — current */
/* arrival: the tile soaks into the paper, then its heading rule and marker are brushed on */
:root[data-theme="ink"] .lay > .tile { animation: ink-soak 1.1s cubic-bezier(.2, .6, .2, 1) backwards; }
@keyframes ink-soak { from { opacity: 0; filter: blur(9px); transform: translateY(5px); } 60% { filter: blur(1.5px); } to { opacity: 1; filter: blur(0); transform: none; } }
:root[data-theme="ink"] .tile > h3::before { animation: ink-dab .5s cubic-bezier(.3, 0, .2, 1) .25s backwards; transform-origin: 50% 0; }
@keyframes ink-dab { from { transform: rotate(7deg) scaleY(0); } 70% { transform: rotate(7deg) scaleY(1.12); } to { transform: rotate(7deg) scaleY(1); } }
```

```css
/* panel/src/art-motion.css:28-34 — current */
/* ---- how tiles arrive when a page opens ---- */
:root[data-theme="ink"] .lay > .tile { animation: ink-in .8s ease-out backwards; }


:root[data-theme] .lay > .tile:nth-child(3n + 2) { animation-delay: .07s; }
:root[data-theme] .lay > .tile:nth-child(3n) { animation-delay: .14s; }
@keyframes ink-in { from { opacity: 0; filter: blur(7px); } to { opacity: 1; filter: blur(0); } }
```

## Target

No tile entrance and no title-marker entrance on page draw in Ink Wash. The slow breathing paper (`ink-breathe`) and the marker sway (`ink-sway`, `panel/src/art-motion.css:60`) are deliberate idle motion requested by the owner and stay. The painted title rule (`ink-paint`, `panel/src/art-ink.css:95`) is a deliberate "painted once" effect and also stays.

## Repo conventions to follow

- Dot Matrix has no tile entrance (`panel/src/art-matrix.css`); page changes rely only on the slide in `panel/src/App.tsx` (`settle`).

## Steps

1. In `panel/src/art-ink.css`, delete the line `:root[data-theme="ink"] .lay > .tile { animation: ink-soak 1.1s … }` and the `@keyframes ink-soak …` line. Change the comment above them to `/* the heading rule is brushed on (see ink-paint below) */`.
2. In `panel/src/art-ink.css`, delete the line `:root[data-theme="ink"] .tile > h3::before { animation: ink-dab … }` and the `@keyframes ink-dab …` line. The marker keeps its `ink-sway` idle motion from `art-motion.css:60`; that rule already sets `transform-origin: 50% 0`.
3. In `panel/src/art-motion.css`, delete the line `:root[data-theme="ink"] .lay > .tile { animation: ink-in .8s ease-out backwards; }`, the two `:root[data-theme] .lay > .tile:nth-child(...) { animation-delay: … }` lines, and the `@keyframes ink-in …` line. Keep the section comment, rewording it to `/* ---- tiles arrive with the page slide (App.tsx); no per-tile entrance ---- */`.
4. Search `panel/src` for `ink-soak`, `ink-dab`, `ink-in ` and `ink-in;`; there must be no remaining references.

## Boundaries

- Do NOT remove `ink-paint`, `ink-breathe`, `ink-sway`, `ink-mist`, or anything in `art-ambient.css`.
- The clock seal stamp is plan 003; do not touch it here.
- Motion properties only. If lines differ from the excerpts, STOP and report.

## Verification

- **Mechanical**: `npx tsc --noEmit` (no output), `npx vite build` (ends with `✓ built in`), from `panel/`.
- **Feel check**: open `?theme=ink`, swipe between arranged pages:
  - the new page is sharp the moment the slide ends: no blur, no fade-in afterwards;
  - the title marker sways slowly but does not pop in;
  - DevTools Animations at 10%: on page change only the slide and `ink-paint` run.
- **Done when**: the four keyframe names above are gone from `panel/src` and the build passes.
