# 007 — Ambient loops: move from background-position to transform

- **Status**: PARTLY DONE (2026-11-19): pb-beat, pb-tick and pb-wave now loop on transform; pb-rain and storm rain (vertical fade mask), pb-snow and pb-haze (several layers moving different ways) and pb-flow (fade mask) are unchanged because converting them would change their look without new markup
- **Commit**: none (not a git repository) — written 2026-11-19
- **Severity**: MEDIUM
- **Category**: Performance
- **Estimated scope**: 2 files (`panel/src/ambient.css`, `panel/src/art-ambient.css`), about 20 lines

## Problem

The widget ambients the owner asked for (rain, snow, network flow, haze, liquid wave, heartbeat, ticker) loop forever by animating `background-position`, `mask-position` or `-webkit-mask-position`. Those repaint the layer on every frame. On an always-on display on an old Android phone this costs battery and frame time all day. The look is wanted; only the technique is the problem.

```css
/* panel/src/ambient.css:14-25 — current keyframes */
@keyframes pb-flow-down { to { background-position-y: 22px; } }
@keyframes pb-flow-up { to { background-position-y: -22px; } }
@keyframes pb-rain { to { background-position: -40px 80px; } }
@keyframes pb-snow { to { background-position: 18px 120px, -26px 150px; } }
…
@keyframes pb-beat { to { mask-position-x: -120px; -webkit-mask-position-x: -120px; } }
@keyframes pb-tick { to { mask-position-x: -140px; -webkit-mask-position-x: -140px; } }
…
@keyframes pb-haze { to { background-position: 90px 40px, -120px 60px, 70px -50px; } }
@keyframes pb-wave { from { mask-position-x: 0; -webkit-mask-position-x: 0; } to { mask-position-x: 64px; -webkit-mask-position-x: 64px; } }
```

Users: `ambient.css:35` (wave), `:47` (rain), `:48` (snow), `:52` (storm rain), `:60` (haze), `:71` (beat), `:75-76` (flow), `:85` (tick); `art-ambient.css:222-223` (glaze flow).

## Target

Each looping pattern sits on a pseudo element larger than its box by exactly one pattern period in the direction of travel. It loops `transform: translate()` by one period, with `linear` timing (constant motion) and the same duration as today. Example for rain (period 40px × 80px):

```css
/* target pattern — rain */
.amb-wx-rain::before { inset: -80px -40px 0 0; /* one period up and right */ /* …existing background, background-size, mask… */ animation: pb-rain 1.2s linear infinite; }
@keyframes pb-rain { to { transform: translate(-40px, 80px); } }
```

Apply the same idea to each keyframe: the translate distance equals the old background or mask offset, and the box grows by the same amount on the side it moves away from. For masked layers (`pb-beat`, `pb-tick`, `pb-wave`), move the image into `background` and keep a fixed clip on the parent, or wrap the moving layer so the mask stays still. Do whichever keeps the current look. If neither is possible without new markup, leave that keyframe as is and list it in the report.

## Repo conventions to follow

- Ambients are `::before`/`::after` of `.amb` elements that are already `position: absolute` inside the tile, which clips them (`overflow: hidden` on `.tile`).
- Reduced motion already removes all ambient animation (`ambient.css:102`, `art-ambient.css:249`). Keep that.

## Steps

1. For each of `pb-rain`, `pb-snow`, `pb-haze` and `pb-flow-down`/`pb-flow-up`: enlarge the user rule's box by one period, as described, and rewrite the keyframe's `to` as a `transform: translate(…)` of the same distance.
2. For `pb-wave`, `pb-beat` and `pb-tick` (mask-based): attempt the conversion. If the result cannot keep the same look without changing markup, revert that one and note it.
3. Keep every duration and the `linear` timing exactly as they are.
4. Check Glazed Tile and Dot Matrix overrides in `art-ambient.css` that reuse these keyframes still look right; fix their box sizes the same way.

## Boundaries

- Do NOT change what any ambient looks like at rest, its colours, or its speed.
- Do NOT add markup. Do NOT touch ambients that already loop on `transform` or `opacity`.
- Dot Matrix hides all ambients (`art-matrix.css`, `.amb { display: none !important; }`); its overrides only need to keep building.

## Verification

- **Mechanical**: `npx vite build` from `panel/`.
- **Feel check**: in Graphite, show Weather with rain/snow (mock state), Network with room for ambient, and a stat with liquid:
  - the patterns move at the same speed and direction as before, with no visible seam or jump each loop;
  - DevTools Rendering → "Paint flashing": the ambient areas no longer flash green every frame.
- **Done when**: none of the listed keyframes animate `background-position` or `mask-position`, or each exception is listed with a reason.
