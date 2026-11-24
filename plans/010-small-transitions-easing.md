# 010 — Strong easing on the small leftover transitions

- **Status**: DONE (2026-11-19)
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: LOW
- **Category**: Easing & duration
- **Estimated scope**: 2 files, 4 lines

## Problem

Four small transitions use the weak default `ease`, and one runs 300ms:

```css
/* panel/src/panel.css:37 — current */
.live { transition: opacity .3s; }
/* panel/src/panel.css:198-199 — current (end of each line) */
input.switch[type="checkbox"] { … transition: background .2s; }
.switch::after { … transition: transform .2s; }
/* panel/src/responsive.css:284 — current */
.gear { background: transparent; box-shadow: none; opacity: .55; transition: opacity .2s; }
```

## Target

```css
.live { transition: opacity 200ms var(--ease-out); }
input.switch[type="checkbox"] { … transition: background-color 200ms var(--ease-out); }
.switch::after { … transition: transform 200ms var(--ease-out); }
.gear { background: transparent; box-shadow: none; opacity: .55; transition: opacity 200ms var(--ease-out); }
```

`--ease-out` is defined in the `panel.css` motion block (`:root { --ease-out: cubic-bezier(0.23, 1, 0.32, 1); … }`).

## Repo conventions to follow

- Exemplar: the key press rule in the `panel.css` motion block (`transition: transform 160ms var(--ease-out), background-color 160ms var(--ease-out);`).

## Steps

1. `panel/src/panel.css:37`: change to the target `.live` line.
2. `panel/src/panel.css:198`: change only the trailing `transition: background .2s;` to `transition: background-color 200ms var(--ease-out);`.
3. `panel/src/panel.css:199`: change only `transition: transform .2s;` to `transition: transform 200ms var(--ease-out);`.
4. `panel/src/responsive.css:284`: change only `transition: opacity .2s;` to `transition: opacity 200ms var(--ease-out);`.

## Boundaries

- Change only the `transition` declarations. If the lines differ, STOP and report.

## Verification

- **Mechanical**: `npx vite build` from `panel/`.
- **Feel check**: toggle a switch in the phone Settings sheet. The knob starts moving at once and settles softly. Tap the gear: it brightens immediately. Disconnect the PC (mock `stale`): widgets dim promptly.
- **Done when**: none of the four declarations use a bare duration without a curve.
