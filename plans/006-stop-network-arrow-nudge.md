# 006 — Stop the network arrows bobbing forever

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: MEDIUM
- **Category**: Purpose & frequency
- **Estimated scope**: 2 files, 4 lines

## Problem

The ↓ ↑ arrows inside the Network widget move up and down forever, in every style. They sit inside a figure the user reads, on an always-on screen. The changing speed figure already shows the widget is live.

```css
/* panel/src/ambient.css:98-100 — current */
/* network arrows keep nudging */
.lay .tile:is([data-room="some"], [data-room="lots"]) .small svg { animation: pb-nudge 2.4s ease-in-out infinite; }
.lay .tile:is([data-room="some"], [data-room="lots"]) .small svg + svg { animation-delay: -1.2s; }
```

```css
/* panel/src/ambient.css:102-104 — current */
@media (prefers-reduced-motion: reduce) {
  .amb::before, .amb::after, .liquid::before, .lay .tile .small svg { animation: none !important; }
}
```

```css
/* panel/src/art-ambient.css:246-247 — current */
/* the network arrows keep nudging (ambient.css); these styles move them in their own way */
:root:is([data-theme="matrix"], [data-theme="glaze"]) .lay .tile:is([data-room="some"], [data-room="lots"]) .small svg { animation-timing-function: steps(4, end); }
```

## Target

The arrows are still. `@keyframes pb-nudge` (`ambient.css:26`) is deleted if nothing else uses it.

## Repo conventions to follow

- Delete rather than tone down (frequency rule: always visible = no decorative loop).

## Steps

1. In `panel/src/ambient.css`, delete lines 98-100 (the comment and both `.small svg` rules).
2. In the reduced-motion block at `ambient.css:102-104`, remove `, .lay .tile .small svg` from the selector list.
3. In `panel/src/art-ambient.css`, delete lines 246-247 (comment and the `steps(4, end)` override).
4. Search `panel/src` for `pb-nudge`. If its only remaining match is the `@keyframes pb-nudge` line in `ambient.css`, delete that line too.

## Boundaries

- Do NOT touch the other ambients (`.amb-*`) or `pb-flow-*` (plan 007).
- If lines differ, STOP and report.

## Verification

- **Mechanical**: `npx vite build` from `panel/`.
- **Feel check**: in each style, give the Network widget an arranged tile two rows tall (it then has `data-room="some"`). The arrows stay perfectly still while the figures update.
- **Done when**: `grep -rn "pb-nudge" panel/src` returns nothing.
