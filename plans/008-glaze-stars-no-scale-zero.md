# 008 — Glazed Tile stars: never twinkle from scale(0)

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: MEDIUM
- **Category**: Physicality & origin
- **Estimated scope**: 1 file, 1 line

## Problem

The night-sky stars in Glazed Tile grow out of nothing.

```css
/* panel/src/art-ambient.css:242 — current */
@keyframes gz-twinkle { 0%, 100% { transform: scale(0) rotate(0deg); opacity: 0; } 50% { transform: scale(1) rotate(45deg); opacity: 1; } }
```

## Target

```css
/* target */
@keyframes gz-twinkle { 0%, 100% { transform: scale(0.6) rotate(0deg); opacity: 0; } 50% { transform: scale(1) rotate(45deg); opacity: 1; } }
```

## Repo conventions to follow

- Entrances in this repo start from about 0.96 (sheets, `panel.css`). An ambient twinkle may go lower, to 0.6, but never 0.

## Steps

1. Replace `panel/src/art-ambient.css:242` with the target line.

## Boundaries

- Do NOT change the durations (5s/6s, `ease-in-out`, the existing loop rules at lines 243-244) or the star shapes.

## Verification

- **Mechanical**: `npx vite build` from `panel/`.
- **Feel check**: `?theme=glaze` with clear night weather in the mock state. The stars fade and grow from a smaller star rather than from a point; at 10% speed there is no frame where a star is a single dot.
- **Done when**: `grep -n "scale(0)" panel/src/art-ambient.css` returns nothing.
