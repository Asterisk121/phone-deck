# Animation plans

Written 2026-11-19 from an animation audit of the phone panel (`panel/src`). The project is not a git repository, so plans are dated instead of stamped with a commit. Each plan is self-contained and can be handed to any agent.

| # | Plan | Severity | Status |
|---|---|---|---|
| 001 | [Remove the Glazed Tile page-open tile flip](001-remove-glaze-tile-flip.md) | HIGH | DONE |
| 002 | [Remove the Ink Wash per-page tile entrances](002-remove-ink-page-entrances.md) | HIGH | DONE |
| 003 | [Ink Wash clock seal: no ease-in, no replay on every page](003-ink-clock-seal-once.md) | HIGH | DONE |
| 004 | [Ink Wash meters and CPU cores on the GPU](004-ink-meters-cores-gpu.md) | MEDIUM | DONE |
| 005 | [Meters, equaliser and page dots on the GPU in Graphite and Glazed Tile](005-shared-meters-equaliser-pager-gpu.md) | MEDIUM | DONE |
| 006 | [Stop the network arrows bobbing forever](006-stop-network-arrow-nudge.md) | MEDIUM | DONE |
| 007 | [Ambient loops: from background-position to transform](007-ambient-loops-on-transform.md) | MEDIUM | PARTLY DONE: heartbeat, ticker, liquid wave converted; rain, snow, haze, flow kept (masks or multi-layer patterns would change the look) |
| 008 | [Glazed Tile stars: never from scale(0)](008-glaze-stars-no-scale-zero.md) | MEDIUM | DONE |
| 009 | [One set of easing tokens](009-consolidate-easing-tokens.md) | LOW | DONE |
| 010 | [Strong easing on the small leftover transitions](010-small-transitions-easing.md) | LOW | DONE |
| 011 | [Remove the dead `.lvl` rules](011-remove-dead-lvl-rules.md) | LOW | DONE |

## Recommended order

1. **001, 002, 003**: deletions with the biggest effect on how page swipes feel. Run 002 before 003 (both edit `art-motion.css`).
2. **006**: a small deletion.
3. **005**, then **004**: GPU moves. 004 copies the approach 005 puts in the shared rules.
4. **007**: the largest and riskiest change (ambient look must not change). Run it on its own and review it carefully.
5. **008, 010, 011**: small and independent.
6. **009** last: it rewrites curve literals that 003, 004, 005 and 010 touch or add.

## Dependencies

- 003 after 002 (shared file `art-motion.css`).
- 004 after 005 (004 imitates 005's pattern; both touch meter rules).
- 011 after 004 (004 removes one `.lvl` selector that 011 would otherwise delete).
- 009 after everything that adds or edits `cubic-bezier` literals (003, 004, 005, 010).

After running each plan, rebuild the panel (`npx vite build` in `panel/`) and restart the agent (`scripts\autostart.cmd stop`, then `start`) to see it on the phone.
