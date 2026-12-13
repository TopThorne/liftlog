import { test } from "node:test";
import assert from "node:assert/strict";
import { mround, pctLoad } from "../src/engine/load.js";
import { estimate1RM, pctOfMax } from "../src/engine/e1rm.js";
import { parseRx, formatRx } from "../src/engine/rx.js";
import { emptyProgram, materialise, checkMaxChange, programStart, isoDate, newBlock, newDay, newSlot, uid } from "../src/engine/program.js";
import { starterProgram } from "../src/engine/starter.js";

test("mround rounds halves away from zero like Excel MROUND", () => {
  assert.equal(mround(5, 2), 6);
  assert.equal(mround(-5, 2), -6);
  assert.equal(mround(4, 2), 4);
});

test("pctLoad matches MROUND at float midpoints", () => {
  assert.equal(pctLoad(162.5, 70, 2.5), 115);   // naive float gives 112.5
  assert.equal(pctLoad(210, 72.5, 2.5), 152.5);
  assert.equal(pctLoad(210, 75, 2.5), 157.5);
  assert.equal(pctLoad(140, 72.5, 2.5), 102.5);
  assert.equal(pctLoad(220, 57, 2.5), 125);
  assert.equal(pctLoad(225, 75, 5), 170);        // lb-style rounding
  assert.equal(pctLoad(0, 75, 2.5), null);
});

test("RPE table reproduces single ÷ 0.92 / 0.94 / 0.955", () => {
  assert.equal(pctOfMax(3), 0.922);
  assert.equal(pctOfMax(2.5), 0.939);
  assert.equal(pctOfMax(2), 0.955);
  assert.equal(Math.round(estimate1RM(190, 1, { rpe: 8 }).value), Math.round(190 / 0.922));
  const e = estimate1RM(190, 1, { rpe: 8 });
  assert.ok(e.low < e.value && e.value < e.high);
  assert.equal(e.validity, "high");
});

test("Epley is only a labelled lower bound when no effort is logged", () => {
  const e = estimate1RM(152.5, 5, {});
  assert.equal(Math.round(e.value), 178);
  assert.equal(e.validity, "low");
  assert.ok(Math.round(estimate1RM(152.5, 5, { rpe: 7 }).value) > 190);
});

test("parses shorthand and spreadsheet wording to the same structure", () => {
  const a = parseRx("4x5 @72.5% rpe<=7").rx;
  const b = parseRx("4 sets of 5 @ ≤ RPE 7").rx;
  assert.deepEqual([a.sets, a.reps, a.effort], [b.sets, b.reps, b.effort]);
  assert.equal(a.pct, 72.5);
  assert.deepEqual(parseRx("3 sets of 8-10 @ 3 RIR").rx.effort, { kind: "rir", value: 3 });
  assert.equal(parseRx("2 sets of 10-12 each @ 3 RIR").rx.perSide, true);
  const s = parseRx("1 single @ RPE 9 (2nd attempt)").rx;
  assert.deepEqual(s.reps, { min: 1, max: 1 });
  assert.deepEqual(s.tags, ["second"]);
  assert.deepEqual(parseRx("2 singles @ ≤ RPE 6").rx.sets, { min: 2, max: 2 });
  assert.equal(parseRx("3x8-10/side rir2").rx.perSide, true);
  assert.equal(parseRx("4×5 @ 72,5 %").rx.pct, 72.5);
});

test("formatRx output parses back to the same prescription", () => {
  for (const s of ["4x5 @72.5% rpe<=7", "3x8-10 rir2", "2x10-12/side rir3", "1x1 @92.5% rpe8-9 #opener", "3x5 @100kg"]) {
    const rx = parseRx(s).rx;
    assert.deepEqual(parseRx(formatRx(rx)).rx, rx, s);
  }
});

test("rejects unclear input with a reason instead of guessing", () => {
  assert.equal(parseRx("heavy-ish").ok, false);
  assert.equal(parseRx("4x5 @72.5% @100kg").ok, false);
  assert.match(parseRx("4x5 blah").error, /blah/);
});

test("starter program materialises with loads once maxes exist", () => {
  const p = starterProgram();
  let weeks = materialise(p);
  assert.equal(weeks.length, 4);
  assert.match(weeks[0].days[0].items[0].warning, /max/);
  const squat = p.lifts.find((l) => l.name === "Squat");
  p.maxes.push({ id: uid(), liftId: squat.id, kg: 200, date: "2026-12-01", source: "manual" });
  weeks = materialise(p);
  assert.equal(weeks[0].days[0].items[0].kg, 145);   // 72.5% of 200
  assert.equal(weeks[1].days[0].items[0].kg, 150);
});

test("dates count back from the meet day", () => {
  const p = emptyProgram();
  const b = newBlock("Peak", "Peak", 2);
  b.days.push(newDay("Openers", 0), newDay("Meet", 5, "meet"));
  p.blocks.push(b);
  p.meetDate = "2027-03-06"; // a Saturday
  assert.equal(isoDate(programStart(p)), "2027-02-22"); // Monday, 1 week + 5 days before
  const weeks = materialise(p);
  assert.equal(isoDate(weeks[1].days[1].date), "2027-03-06");
});

test("max-change guardrail", () => {
  assert.equal(checkMaxChange(220, 225).level, "ok");
  assert.equal(checkMaxChange(220, 235).level, "warn");
  assert.equal(checkMaxChange(220, 270).level, "confirm");
  assert.match(checkMaxChange(100, 220.5).message, /lb\/kg/);
});

test("a max change only moves loads, never the stored rules", () => {
  const p = starterProgram();
  const before = JSON.stringify(p.blocks);
  p.maxes.push({ id: uid(), liftId: p.lifts[0].id, kg: 180, date: "2026-12-01", source: "manual" });
  materialise(p);
  assert.equal(JSON.stringify(p.blocks), before);
});

test("newSlot clones the prescription per week", () => {
  const s = newSlot("x", 3, parseRx("3x5").rx);
  s.cells[0].sets.min = 9;
  assert.equal(s.cells[1].sets.min, 3);
});
