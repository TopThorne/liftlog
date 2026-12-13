// Program model and plan materialisation.
// A program stores RULES (sets × reps, % of a max, RPE/RIR), never computed kilos.
// Loads are derived live from the lift's max, so changing a max updates every future week.

import { pctLoad, explainPct } from "./load.js";
import { dayInWeek } from "./edit.js";

export const SCHEMA_VERSION = 1;
export const uid = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/**
 * @typedef {{id:string,name:string}} Lift                     lifts that carry a max (squat, bench, …)
 * @typedef {{id:string,liftId:string,kg:number,date:string,source:string,note?:string}} MaxEntry
 * @typedef {{id:string,name:string,liftId:string|null,category:string,muscles:string[]}} Exercise
 * @typedef {{id:string,exerciseId:string,cells:(import('./rx.js').Rx|null)[]}} Slot  one cell per week of its block
 * @typedef {{id:string,title:string,kind:'training'|'rest'|'meet',weekday:number,slots:Slot[]}} Day   weekday 0=Mon…6=Sun
 * @typedef {{id:string,name:string,phase:string,weeks:number,days:Day[]}} Block
 * @typedef {{schema:number,id:string,name:string,unit:'kg',rounding:number,startDate:string|null,
 *   meetDate:string|null,lifts:Lift[],maxes:MaxEntry[],exercises:Exercise[],blocks:Block[]}} Program
 */

export const PHASES = ["Accumulation", "Hypertrophy", "Intensification", "Strength", "Peak", "Deload", "Maintenance", "Taper", "Other"];
export const MUSCLES = ["Quads", "Hamstrings", "Glutes", "Adductors", "Calves", "Chest", "Lats", "Upper back", "Traps",
  "Front delts", "Side delts", "Rear delts", "Biceps", "Triceps", "Forearms", "Core", "Lower back"];

/** Bring older saved programs up to date without losing anything. */
export function migrate(p) {
  const rename = { Shoulders: "Front delts", Back: "Upper back" };
  for (const e of p.exercises) {
    e.muscles = [...new Set((e.muscles || []).map((m) => rename[m] ?? m))];
    e.secondary = [...new Set((e.secondary || []).map((m) => rename[m] ?? m))].filter((m) => !e.muscles.includes(m));
  }
  for (const b of p.blocks) for (const d of b.days) {
    if (d.kind === "meet" && !Array.isArray(d.weeks)) d.weeks = [b.weeks - 1];
  }
  return p;
}

/** Latest max for a lift (by date, then insertion order). */
export function currentMax(program, liftId) {
  const list = program.maxes.filter((m) => m.liftId === liftId);
  if (!list.length) return null;
  return list.reduce((a, b) => ((b.date || "") >= (a.date || "") ? b : a));
}

// ---------- dates (local calendar dates, never parsed as UTC) ----------
export function parseDate(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); }
export function isoDate(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));

/** First Monday of the program: from startDate, or counted back from the meet day. */
export function programStart(program) {
  const totalWeeks = program.blocks.reduce((n, b) => n + b.weeks, 0);
  if (program.meetDate) {
    // find the meet day (last block, any week) — dates count back from it
    for (let bi = program.blocks.length - 1; bi >= 0; bi--) {
      const b = program.blocks[bi];
      const meetDay = b.days.find((d) => d.kind === "meet");
      if (meetDay) {
        const inWeek = Array.isArray(meetDay.weeks) && meetDay.weeks.length ? Math.max(...meetDay.weeks) : b.weeks - 1;
        const weeksBefore = program.blocks.slice(0, bi).reduce((n, x) => n + x.weeks, 0) + inWeek;
        return addDays(parseDate(program.meetDate), -(weeksBefore * 7 + meetDay.weekday));
      }
    }
    // no meet day marked: last week of the program contains the meet date
    return addDays(mondayOf(parseDate(program.meetDate)), -(totalWeeks - 1) * 7);
  }
  return program.startDate ? mondayOf(parseDate(program.startDate)) : null;
}

/** Every planned week with its days and computed loads. Pure function of the program. */
export function materialise(program) {
  const start = programStart(program);
  const weeks = [];
  let n = 0;
  program.blocks.forEach((block, bi) => {
    for (let w = 0; w < block.weeks; w++, n++) {
      const weekStart = start ? addDays(start, n * 7) : null;
      weeks.push({
        n: n + 1, blockIndex: bi, block, week: w,
        start: weekStart,
        days: block.days.map((day) => {
          const active = dayInWeek(day, w);
          return {
            day, active,
            date: weekStart ? addDays(weekStart, day.weekday) : null,
            items: day.slots.map((slot) => planSlot(program, slot, active ? slot.cells[w] ?? null : null)),
          };
        }),
      });
    }
  });
  return weeks;
}

export function planSlot(program, slot, rx) {
  const ex = program.exercises.find((e) => e.id === slot.exerciseId);
  const out = { slot, ex, rx, kg: null, source: "none", explain: "", warning: "" };
  if (!rx) return out;
  if (rx.kg != null) { out.kg = rx.kg; out.source = "fixed"; out.explain = `Fixed load ${rx.kg} kg`; return out; }
  if (rx.pct != null) {
    if (!ex?.liftId) { out.warning = "% needs a max: link this exercise to a lift"; return out; }
    const max = currentMax(program, ex.liftId);
    const lift = program.lifts.find((l) => l.id === ex.liftId);
    if (!max) { out.warning = `Set a ${lift?.name ?? "lift"} max to see loads`; return out; }
    out.kg = pctLoad(max.kg, rx.pct, program.rounding);
    out.source = "pct";
    out.explain = `${lift?.name ?? "Max"} ${explainPct(max.kg, rx.pct, program.rounding)}`;
  }
  return out;
}

/** Weekly hard sets per muscle (planned, minimum of the set range). Secondary muscles count half. */
export function setsPerMuscle(program, weeks) {
  return weeks.map((wk) => {
    const tally = {};
    wk.days.forEach((d) => d.items.forEach((it) => {
      if (!it.rx || !it.ex) return;
      for (const m of it.ex.muscles || []) tally[m] = (tally[m] || 0) + it.rx.sets.min;
      for (const m of it.ex.secondary || []) tally[m] = (tally[m] || 0) + it.rx.sets.min / 2;
    }));
    return tally;
  });
}

/** Highest planned % per lift per week (for the intensity chart). */
export function topPctPerLift(program, weeks) {
  return weeks.map((wk) => {
    const top = {};
    wk.days.forEach((d) => d.items.forEach((it) => {
      if (it.rx?.pct != null && it.ex?.liftId) top[it.ex.liftId] = Math.max(top[it.ex.liftId] || 0, it.rx.pct);
    }));
    return top;
  });
}

// ---------- guardrail for changing a max ----------
/** @returns {{level:'ok'|'warn'|'confirm', delta:number|null, message:string}} */
export function checkMaxChange(prevKg, nextKg) {
  if (!(nextKg > 0) || nextKg > 1000) return { level: "invalid", delta: null, message: "Enter a max between 1 and 1000 kg." };
  if (!(prevKg > 0)) return { level: "ok", delta: null, message: "" };
  const delta = nextKg / prevKg - 1;
  const pct = `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(1)}%`;
  const ratio = nextKg / prevKg;
  if (Math.abs(ratio - 2.2046) < 0.08 || Math.abs(ratio - 1 / 2.2046) < 0.02)
    return { level: "confirm", delta, message: `${pct} — looks like a lb/kg mix-up. Confirm to save anyway.` };
  if (Math.abs(delta) > 0.10) return { level: "confirm", delta, message: `${pct} vs your last max. That's a big jump — check for a typo, then confirm.` };
  if (Math.abs(delta) > 0.05) return { level: "warn", delta, message: `${pct} vs your last max.` };
  return { level: "ok", delta, message: `${pct}` };
}

// ---------- constructors ----------
export function emptyProgram(name = "My program") {
  const p = { schema: SCHEMA_VERSION, id: uid(), name, unit: "kg", rounding: 2.5, startDate: null, meetDate: null,
    lifts: [], maxes: [], exercises: [], blocks: [] };
  // the three competition lifts are almost always needed; they cost nothing if unused
  for (const [name, muscles, secondary] of [["Squat", ["Quads", "Glutes"], ["Adductors", "Lower back"]],
    ["Bench press", ["Chest", "Triceps"], ["Front delts"]], ["Deadlift", ["Hamstrings", "Glutes", "Lower back"], ["Upper back", "Traps"]]]) {
    const id = uid(); p.lifts.push({ id, name });
    p.exercises.push({ id: uid(), name, liftId: id, category: "main", muscles, secondary });
  }
  return p;
}
export function newBlock(name, phase, weeks) { return { id: uid(), name, phase, weeks, days: [] }; }
export function newDay(title, weekday, kind = "training") { return { id: uid(), title, kind, weekday, slots: [] }; }
export function newSlot(exerciseId, weeks, rx = null) { return { id: uid(), exerciseId, cells: Array.from({ length: weeks }, () => (rx ? structuredClone(rx) : null)) }; }
