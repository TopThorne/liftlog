// A small, generic starter program (no one's personal numbers).
// 4-week strength block, 3 training days, squat / bench / deadlift + common accessories.

import { emptyProgram, newBlock, newDay, newSlot, uid } from "./program.js";
import { parseRx } from "./rx.js";
import { addFromLibrary } from "./library.js";

const rx = (s) => parseRx(s).rx;

export function starterProgram() {
  const p = emptyProgram("Starter: 4-week strength block");
  const lift = (name) => { const found = p.lifts.find((l) => l.name === name); if (found) return found.id; const l = { id: uid(), name }; p.lifts.push(l); return l.id; };
  const squat = lift("Squat"), bench = lift("Bench press"), dead = lift("Deadlift");
  const ex = (name, liftId, category, muscles, secondary = []) => {
    const found = p.exercises.find((e) => e.name === name);
    if (found) { Object.assign(found, { liftId, category, muscles, secondary }); return found.id; }
    const e = { id: uid(), name, liftId, category, muscles, secondary }; p.exercises.push(e); return e.id;
  };
  const E = {
    squat: ex("Squat", squat, "main", ["Quads", "Glutes"], ["Adductors", "Lower back"]),
    bench: ex("Bench press", bench, "main", ["Chest", "Triceps"], ["Front delts"]),
    dead: ex("Deadlift", dead, "main", ["Hamstrings", "Glutes", "Lower back"], ["Upper back", "Traps"]),
    paused: ex("Paused squat", squat, "variation", ["Quads", "Glutes"]),
    cg: ex("Close-grip bench", bench, "variation", ["Triceps", "Chest"], ["Front delts"]),
    row: ex("Barbell row", null, "compound", ["Upper back", "Lats"], ["Biceps", "Rear delts"]),
    rdl: ex("Romanian deadlift", dead, "compound", ["Hamstrings", "Glutes"]),
    pulldown: ex("Lat pulldown", null, "compound", ["Lats"], ["Biceps"]),
    legpress: ex("Leg press", null, "compound", ["Quads"], ["Glutes"]),
    lateral: ex("Lateral raise", null, "isolation", ["Side delts"]),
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

/** Generic hypertrophy starter: 6 weeks, upper/lower ×2, RIR-based, week 6 deload. */
export function hypertrophyStarter() {
  const p = emptyProgram("Starter: 6-week hypertrophy (upper/lower)");
  const b = newBlock("Hypertrophy 1", "Hypertrophy", 6);
  const ramp = (sets, reps) => [0, 1, 1, 2, 2].map((add, i) => rx(`${sets + add}x${reps} rir${[3, 2, 2, 1, 1][i]}`)).concat([rx(`${Math.max(1, sets - 1)}x${reps} rir4`)]);
  const add = (day, name, sets, reps) => { const s = newSlot(addFromLibrary(p, name, uid), 6); s.cells = ramp(sets, reps); day.slots.push(s); };
  const u1 = newDay("Upper A", 0), l1 = newDay("Lower A", 1), u2 = newDay("Upper B", 3), l2 = newDay("Lower B", 4);
  add(u1, "Incline dumbbell press", 3, "8-12"); add(u1, "Chest-supported row", 3, "8-12"); add(u1, "Machine chest press", 2, "10-15");
  add(u1, "Lat pulldown", 3, "10-15"); add(u1, "Lateral raise", 3, "12-20"); add(u1, "Dumbbell curl", 2, "10-15");
  add(l1, "Hack squat", 3, "8-12"); add(l1, "Romanian deadlift", 3, "8-12"); add(l1, "Leg extension", 2, "12-15");
  add(l1, "Seated leg curl", 3, "10-15"); add(l1, "Standing calf raise", 3, "10-15");
  add(u2, "Weighted pull-up", 3, "6-10"); add(u2, "Dumbbell bench press", 3, "8-12"); add(u2, "Seated cable row", 3, "10-12");
  add(u2, "Cable lateral raise", 3, "12-20"); add(u2, "Reverse pec deck", 2, "15-20"); add(u2, "Triceps pressdown", 3, "10-15");
  add(l2, "Leg press", 3, "10-15"); add(l2, "Lying leg curl", 3, "10-15"); add(l2, "Bulgarian split squat", 2, "10-12/side");
  add(l2, "Hip thrust", 2, "8-12"); add(l2, "Seated calf raise", 3, "12-15"); add(l2, "Cable crunch", 3, "12-15");
  b.days.push(u1, l1, u2, l2);
  p.blocks.push(b);
  return p;
}
