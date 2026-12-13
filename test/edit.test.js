import { test } from "node:test";
import assert from "node:assert/strict";
import { propagate, changedFields, parseFillList, setField, deloadRx, dayInWeek } from "../src/engine/edit.js";
import { parseRx } from "../src/engine/rx.js";
import { emptyProgram, newBlock, newDay, newSlot, materialise, programStart, isoDate, checkMaxChange, setsPerMuscle, migrate } from "../src/engine/program.js";

const rx = (s) => parseRx(s).rx;

test("scope edits copy only changed fields — a deload week keeps its sets", () => {
  const w1 = rx("3x8-10 rir3"), w4 = rx("2x8-10 rir3");
  const edited = rx("3x8-10 rir2");
  assert.deepEqual(changedFields(w1, edited), ["effort"]);
  const out = propagate(w4, w1, edited);
  assert.deepEqual(out.sets, { min: 2, max: 2 });
  assert.deepEqual(out.effort, { kind: "rir", value: 2 });
});

test("switching % to kg clears the other load field", () => {
  const out = propagate(rx("4x5 @75%"), rx("4x5 @72.5%"), rx("4x5 @100kg"));
  assert.equal(out.pct, null); assert.equal(out.kg, 100);
});

test("fill list: absolute, relative, Swiss decimals, errors", () => {
  assert.deepEqual(parseFillList("72.5, 75, 80, 70").values, [72.5, 75, 80, 70]);
  assert.deepEqual(parseFillList("72,5 75").values, [72.5, 75]);
  const r = parseFillList("-1 -1 -1"); assert.equal(r.relative, true); assert.deepEqual(r.values, [-1, -1, -1]);
  assert.equal(parseFillList("70, +1").ok, false);
  assert.equal(parseFillList("70, abc").ok, false);
});

test("setField validates and supports relative changes", () => {
  assert.equal(setField(rx("3x10"), "sets", -1, true).rx.sets.min, 2);
  assert.equal(setField(rx("1x10"), "sets", -1, true).ok, false);     // would be 0 sets
  assert.equal(setField(rx("3x10"), "sets", -1).ok, false);           // absolute −1
  assert.equal(setField(rx("3x10"), "pct", 150).ok, false);
  assert.equal(setField(rx("3x10"), "sets", 2.5).ok, false);
  const rpe = setField(rx("4x5 @80% rpe<=8"), "rpe", 7).rx;
  assert.deepEqual(rpe.effort, { kind: "rpe", min: 7, max: 7, cap: true });
  assert.deepEqual(setField(rx("3x8-12"), "reps", 10).rx.reps, { min: 10, max: 14 });
});

test("deload: fewer sets, lower %, easier effort, tagged", () => {
  const d = deloadRx(rx("5x5 @80% rpe<=8"));
  assert.equal(d.sets.min, 3); assert.equal(d.pct, 72); assert.equal(d.effort.max, 7); assert.ok(d.tags.includes("deload"));
  assert.equal(deloadRx(rx("4x10 rir1")).effort.value, 3);
});

test("@8 means RPE 8; '1x1@185kg' without spaces parses", () => {
  assert.deepEqual(rx("1x1 @92.5% @8").effort, { kind: "rpe", min: 8, max: 8, cap: false });
  assert.equal(rx("1x1@185kg").kg, 185);
  assert.equal(parseRx("1x1 @185").ok, false);
});

test("meet day appears only in its week; dates count back from it", () => {
  const p = emptyProgram();
  const b = newBlock("Peak", "Peak", 3);
  const meet = newDay("Meet", 5, "meet"); meet.weeks = [2];
  const train = newDay("Squat", 0); train.slots.push(newSlot(p.exercises[0].id, 3, rx("1x1 @90%")));
  b.days.push(train, meet); p.blocks.push(b);
  p.meetDate = "2027-03-06";
  const weeks = materialise(p);
  assert.deepEqual(weeks.map((w) => w.days[1].active), [false, false, true]);
  assert.equal(isoDate(programStart(p)), "2027-02-15");
  assert.equal(isoDate(weeks[2].days[1].date), "2027-03-06");
  assert.ok(dayInWeek(train, 1));
});

test("zero or absurd max is invalid, never 'save anyway'", () => {
  assert.equal(checkMaxChange(105, 0).level, "invalid");
  assert.equal(checkMaxChange(null, -5).level, "invalid");
  assert.equal(checkMaxChange(105, 5000).level, "invalid");
});

test("empty program keeps the three lifts; secondary muscles count half", () => {
  const p = emptyProgram();
  assert.deepEqual(p.lifts.map((l) => l.name), ["Squat", "Bench press", "Deadlift"]);
  const b = newBlock("B", "Hypertrophy", 1); const d = newDay("D", 0);
  d.slots.push(newSlot(p.exercises[1].id, 1, rx("4x8 rir2"))); b.days.push(d); p.blocks.push(b);
  const t = setsPerMuscle(p, materialise(p))[0];
  assert.equal(t.Chest, 4); assert.equal(t["Front delts"], 2);
});

test("migrate renames old muscle names and pins meet days", () => {
  const p = emptyProgram(); p.exercises[0].muscles = ["Shoulders", "Quads"]; delete p.exercises[0].secondary;
  const b = newBlock("B", "Peak", 4); b.days.push(newDay("Meet", 5, "meet")); p.blocks.push(b);
  migrate(p);
  assert.deepEqual(p.exercises[0].muscles, ["Front delts", "Quads"]);
  assert.deepEqual(p.blocks[0].days[0].weeks, [3]);
});

test("scoped edits move numbers by the same amount (coach round-2 finding)", () => {
  // week 2 sets 4 → 3 must turn the 2-set deload into 1 set, not 3
  const out = propagate(rx("2x8-10 rir3"), rx("4x8-10 rir2"), rx("3x8-10 rir2"));
  assert.deepEqual(out.sets, { min: 1, max: 1 });
  // RPE cap 8 → 7.5 lowers a deload's ≤6 to ≤5.5, never raises it
  assert.equal(propagate(rx("3x3 @70% rpe<=6"), rx("5x4 @80% rpe<=8"), rx("5x4 @80% rpe<=7.5")).effort.max, 5.5);
  // % moves by the delta
  assert.equal(propagate(rx("3x3 @70%"), rx("5x5 @75%"), rx("5x5 @77.5%")).pct, 72.5);
});

test("parser rejects impossible values and mixed RPE/RIR", () => {
  assert.equal(parseRx("0x5").ok, false);
  assert.equal(parseRx("999999x999999").ok, false);
  assert.equal(parseRx("3x5 rpe<=7 rir2").ok, false);
  assert.equal(parseRx("0 sets of 5").ok, false);
});
