# 009 — One set of easing tokens

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: LOW
- **Category**: Cohesion & tokens
- **Estimated scope**: 4 files, find-and-replace

## Problem

The strong ease-out curve `cubic-bezier(0.23, 1, 0.32, 1)` is typed out by hand: 5 times in `panel/src/art-matrix.css`, 2 times in `panel/src/panel.css`, and 3 times in `panel/src/App.tsx` (as strings in `slideFeel` and `settle`). A token for it already exists:

```css
/* panel/src/panel.css — motion block near the end */
:root { --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1); }
```

Ink Wash has five near-identical curves: `cubic-bezier(.3, .1, .2, 1)` ×5, `(.2, .6, .2, 1)`, `(.3, 0, .2, 1)`, `(.5, .05, .3, 1)`, and `(.5, 0, .75, 0)` ×2 (removed by plans 002/003).

## Target

- In CSS, every literal `cubic-bezier(0.23, 1, 0.32, 1)` becomes `var(--ease-out)`.
- The Ink "brush" curve becomes one token: add `--ease-brush: cubic-bezier(.3, .1, .2, 1);` to the same `:root` rule in `panel.css`, and replace the five literal uses in `art-ink.css` with `var(--ease-brush)`. Leave the one-off Ink curves (`.2, .6, .2, 1`, `.3, 0, .2, 1`, `.5, .05, .3, 1`) as they are if they still exist after plans 002-004.
- In `App.tsx`, the curve strings stay literal (inline styles set from JS can't easily read the token). Add a single `const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';` at module level and use it in the three places.

## Repo conventions to follow

- Tokens live in the `:root` rule of the `panel.css` motion block (near the end of the file).

## Steps

1. Add `--ease-brush: cubic-bezier(.3, .1, .2, 1);` to the `:root { --ease-out: …; --ease-in-out: …; }` rule in `panel/src/panel.css`.
2. Replace `cubic-bezier(0.23, 1, 0.32, 1)` with `var(--ease-out)` in `panel/src/art-matrix.css` and `panel/src/panel.css`. Do NOT replace it inside the token definition itself.
3. Replace `cubic-bezier(.3, .1, .2, 1)` with `var(--ease-brush)` in `panel/src/art-ink.css`.
4. In `panel/src/App.tsx`, add `const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';` above `function slideFeel()` and replace the three literal occurrences, using template strings where needed.

## Boundaries

- Behaviour must not change: same curves, same durations.
- Do NOT touch `@keyframes` contents.

## Verification

- **Mechanical**: `npx tsc --noEmit` (no output), `npx vite build` from `panel/`.
- **Feel check**: swipe pages in Dot Matrix and Graphite, and press keys. Motion is identical to before (compare at 10% speed if unsure).
- **Done when**: `grep -c "cubic-bezier(0.23, 1, 0.32, 1)" panel/src/*.css` shows 1 (the token) in `panel.css` and 0 elsewhere, and `App.tsx` has exactly one such literal.
