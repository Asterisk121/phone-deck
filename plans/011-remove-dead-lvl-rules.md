# 011 — Remove the dead `.lvl` level-bar rules

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: LOW
- **Category**: Cohesion & tokens (cleanup)
- **Estimated scope**: 5 files, delete about 8 rules

## Problem

No component renders an element with class `lvl`. (`grep -rn '"lvl\|className="lvl' panel/src --include=*.tsx` finds only a local variable named `lvl` in `extras.tsx`, not a class.) The rules and their transitions are dead:

```css
/* panel/src/panel.css:417-420 — current */
.lvls { display: grid; gap: 4px; }
.lvl { position: relative; height: 10px; border-radius: 3px; background: var(--tile-track); overflow: hidden; }
.lvl .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; background: var(--tile-fill); transition: width .2s linear; }
.lvl .peak { position: absolute; top: 0; bottom: 0; width: 3px; margin-left: -3px; background: var(--tile-fg); opacity: .85; transition: left .25s linear; }
```

Style-specific copies:
- `panel/src/art-glaze.css:27`: `:root[data-theme="glaze"] .tile .lvl, :root[data-theme="glaze"] .tile .lvl .fill { border-radius: 0; }`
- `panel/src/art-widgets.css:10` (the `.lvl` and `.lvl .fill` rules) and `:46-47` (`.tile .lvl` and `.tile .lvl .fill`)
- `panel/src/art-ink-paper.css:17`: the selector `:root[data-theme="ink"] .tile .lvl .fill` inside a longer selector list
- `panel/src/art-ink.css:80`: `, :root[data-theme="ink"] .lvl .fill` (already removed if plan 004 ran)

## Target

No `.lvl` or `.lvls` selectors remain in `panel/src`.

## Steps

1. Before deleting, re-run `grep -rn "lvl" panel/src --include=*.tsx` and confirm no `className` uses `lvl` or `lvls`. If one does, STOP and report.
2. Delete `panel/src/panel.css` lines 417-420.
3. Delete `panel/src/art-glaze.css:27`.
4. In `panel/src/art-widgets.css`, delete the `.lvl` rules on line 10 and lines 46-47. If line 10 also holds other rules, delete only the `.lvl` parts.
5. In `panel/src/art-ink-paper.css:17`, remove `:root[data-theme="ink"] .tile .lvl .fill, ` from the selector list and keep the rest.
6. In `panel/src/art-ink.css`, remove any remaining `.lvl` selector from selector lists.

## Boundaries

- Delete only `.lvl` / `.lvls` selectors. Keep every other selector in shared selector lists.

## Verification

- **Mechanical**: `npx tsc --noEmit`, `npx vite build` from `panel/`.
- **Feel check**: in all four styles, open the Sound and Device batteries widgets and confirm nothing changed visually.
- **Done when**: `grep -rn "\.lvl" panel/src` returns nothing.
