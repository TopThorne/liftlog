// A small, generic starter program (no one's personal numbers).
// 4-week strength block, 3 training days, squat / bench / deadlift + common accessories.

import { emptyProgram, newBlock, newDay, newSlot, uid } from "./program.js";
import { parseRx } from "./rx.js";

const rx = (s) => parseRx(s).rx;

export function starterProgram() {
  const p = emptyProgram("Starter: 4-week strength block");
  const lift = (name) => { const l = { id: uid(), name }; p.lifts.push(l); return l.id; };
  const squat = lift("Squat"), bench = lift("Bench press"), dead = lift("Deadlift");
  const ex = (name, liftId, category, muscles) => { const e = { id: uid(), name, liftId, category, muscles }; p.exercises.push(e); return e.id; };
  const E = {
    squat: ex("Squat", squat, "main", ["Quads", "Glutes"]),
    bench: ex("Bench press", bench, "main", ["Chest", "Triceps", "Shoulders"]),
    dead: ex("Deadlift", dead, "main", ["Hamstrings", "Glutes", "Lower back"]),
    paused: ex("Paused squat", squat, "variation", ["Quads", "Glutes"]),
    cg: ex("Close-grip bench", bench, "variation", ["Triceps", "Chest"]),
    row: ex("Barbell row", null, "compound", ["Back", "Lats"]),
    rdl: ex("Romanian deadlift", dead, "compound", ["Hamstrings", "Glutes"]),
    pulldown: ex("Lat pulldown", null, "compound", ["Lats", "Biceps"]),
    legpress: ex("Leg press", null, "compound", ["Quads", "Glutes"]),
    lateral: ex("Lateral raise", null, "isolation", ["Shoulders"]),
    curl: ex("Dumbbell curl", null, "isolation", ["Biceps"]),
    legraise: ex("Hanging leg raise", null, "isolation", ["Core"]),
  };
  const b = newBlock("Block 1", "Accumulation", 4);
  const progression = (cells) => cells.map(rx);
  const slot = (id, cells) => { const s = newSlot(id, 4); s.cells = progression(cells); return s; };

  const d1 = newDay("Squat & upper back", 0);
  d1.slots.push(
    slot(E.squat, ["4x5 @72.5% rpe<=7", "5x5 @75% rpe<=7", "5x4 @80% rpe<=8", "3x3 @70% rpe<=6"]),
    slot(E.row, ["3x8-10 rir3", "4x8-10 rir2", "4x8-10 rir2", "2x8-10 rir3"]),
    slot(E.legpress, ["3x10-12 rir3", "3x10-12 rir2", "4x10-12 rir2", "2x10-12 rir3"]),
    slot(E.legraise, ["3x10-15 rir3", "3x10-15 rir2", "3x10-15 rir2", "2x10-15 rir3"]));
  const d2 = newDay("Bench & arms", 2);
  d2.slots.push(
    slot(E.bench, ["4x5 @72.5% rpe<=7", "5x5 @75% rpe<=7", "5x4 @80% rpe<=8", "3x3 @70% rpe<=6"]),
    slot(E.cg, ["3x6 @67.5% rpe<=7", "3x6 @70% rpe<=7", "4x5 @72.5% rpe<=7", "2x5 @65% rpe<=6"]),
    slot(E.pulldown, ["3x10-12 rir3", "3x10-12 rir2", "4x10-12 rir2", "2x10-12 rir3"]),
    slot(E.lateral, ["3x15-20 rir3", "3x15-20 rir1", "4x15-20 rir1", "2x15-20 rir3"]),
    slot(E.curl, ["3x10-12 rir3", "3x10-12 rir1", "3x10-12 rir1", "2x10-12 rir3"]));
  const d3 = newDay("Deadlift & legs", 4);
  d3.slots.push(
    slot(E.dead, ["4x5 @72.5% rpe<=7", "5x5 @75% rpe<=7", "5x4 @80% rpe<=8", "3x3 @70% rpe<=6"]),
    slot(E.paused, ["3x4 @65% rpe<=7", "3x4 @67.5% rpe<=7", "4x3 @72.5% rpe<=7", "2x3 @60% rpe<=6"]),
    slot(E.rdl, ["3x6-8 @57% rir3", "3x6-8 @57% rir2", "4x6-8 @60% rir2", "2x6-8 @55% rir3"]));
  b.days.push(d1, d2, d3);
  p.blocks.push(b);
  return p;
}
