# LiftLog

A private, offline training planner for powerlifters and bodybuilders.

- **Your data never leaves your device.** No accounts, no servers, no ads, no trackers.
  The page's security policy only allows its own files to load.
- **Plans store rules, not kilos.** Write `4x5 @75% rpe<=8` once; loads are computed from
  your current max, so updating a max updates every future week. History stays as it was.
- **Edit fast.** Each change applies to this week, the rest of the block, or the whole
  block. Fill a range of weeks with a list (`72.5, 75, 80, 70`) or a step.
- **Edits never clobber other weeks.** Applying a change to the rest of a block copies only
  the fields you changed, so a deload week keeps its lower sets.
- **Undo everything.** Every edit is undoable (with an Undo button on each change) and
  recorded in a dated change log; replaced programs are kept as snapshots.
- **Starters and an exercise library** for strength and hypertrophy; muscles pre-tagged,
  secondary muscles count as half a set.
- **Works offline and installs on Android** (Chrome → "Add to Home screen").

## Prescription shorthand

| You type | Means |
|---|---|
| `4x5 @72.5% rpe<=7` | 4 sets of 5 at 72.5% of the lift's max, RPE 7 at most |
| `3x8-10 rir2` | 3 sets of 8–10, 2 reps in reserve |
| `2x10-12/side rir3` | per side |
| `1x1 @92.5% rpe8 #opener` | a single, tagged |
| `1x1 @92.5% @8` | `@8` alone means RPE 8 |
| `3x5 @100kg` | fixed load |

Spreadsheet wording also works: `4 sets of 5 @ ≤ RPE 7`, `2 singles @ ≤ RPE 6`.

## Development

No build step. Serve the folder with any static server and open it:

```
python3 -m http.server 8000
npm test          # engine tests (Node 20+)
```

Code layout: `src/engine/` pure calculation (loads use integer maths to match Excel
`MROUND`; estimated maxes use an RPE table), `src/store/` IndexedDB + undo journal,
`src/ui/` interface.

## Scope

LiftLog plans and logs training and can chart measured health values. It does not
calculate, plan or model medication or substance doses, and never will.

## Licence

AGPL-3.0-only. See `LICENSE`.
