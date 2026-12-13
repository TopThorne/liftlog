// App state: one program document, edited through commit() so every change is
// undoable and recorded in a dated change log. Data is never silently replaced.
import { kvGet, kvSet, addChange, addSnapshot } from "./db.js";
import { SCHEMA_VERSION, migrate } from "../engine/program.js";
import { checkRanges } from "../engine/rx.js";

const UNDO_LIMIT = 200;
let program = null;
let undo = [];
let redo = [];
let storageOk = true;
const listeners = new Set();

export const getProgram = () => program;
export const canUndo = () => undo.length > 0;
export const undoDepth = () => undo.length;
export const canRedo = () => redo.length > 0;
export const storageAvailable = () => storageOk;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (info) => listeners.forEach((fn) => fn(info));

/** Load from IndexedDB. Unknown data is kept, never overwritten. */
export async function load(makeDefault) {
  let raw;
  try { raw = await kvGet("program"); }
  catch (e) { storageOk = false; program = makeDefault(); return { error: `Storage unavailable (${e.message}). Changes won't be saved — export a backup.` }; }
  if (raw == null) { program = makeDefault(); await save(); return { fresh: true }; }
  const problem = validate(raw);
  if (problem) {
    await kvSet(`unreadable-${Date.now()}`, raw).catch(() => {});
    storageOk = false; // read-only until the user decides
    program = makeDefault();
    return { error: `Saved data couldn't be read (${problem}). It was kept, not deleted. Import a backup or start fresh from the Data tab.` };
  }
  program = migrate(raw);
  return {};
}

export function validate(p) {
  if (!p || typeof p !== "object") return "not an object";
  if (p.schema !== SCHEMA_VERSION) return `made by a different app version (schema ${p.schema})`;
  for (const k of ["lifts", "maxes", "exercises", "blocks"]) if (!Array.isArray(p[k])) return `missing ${k}`;
  if (typeof p.name !== "string" || !(p.rounding > 0 && p.rounding <= 25)) return "bad program name or rounding";
  const lifts = new Set(p.lifts.map((l) => l.id)), exs = new Set(p.exercises.map((e) => e.id));
  for (const e of p.exercises) if (typeof e.name !== "string" || (e.liftId && !lifts.has(e.liftId))) return `exercise “${e.name}” is broken`;
  for (const b of p.blocks) {
    if (!Number.isInteger(b.weeks) || b.weeks < 1 || b.weeks > 16) return `block “${b.name}” has ${b.weeks} weeks (1–16 allowed)`;
    if (!Array.isArray(b.days)) return `block “${b.name}” has no days list`;
    for (const d of b.days) {
      if (!Array.isArray(d.slots) || !(d.weekday >= 0 && d.weekday <= 6)) return `a day in “${b.name}” is broken`;
      for (const s of d.slots) {
        if (!exs.has(s.exerciseId)) return `“${b.name}” uses an exercise that doesn't exist`;
        if (!Array.isArray(s.cells) || s.cells.length !== b.weeks) return `an exercise in “${b.name}” doesn't match its week count`;
        for (const c of s.cells) {
          if (c == null) continue;
          if (typeof c !== "object" || !c.sets || !Array.isArray(c.tags)) return `a prescription in “${b.name}” is broken`;
          const bad = checkRanges(c); if (bad) return `“${b.name}”: ${bad}`;
        }
      }
    }
  }
  for (const m of p.maxes) if (!(m.kg > 0 && m.kg <= 1000) || !lifts.has(m.liftId)) return "a max is out of range (1–1000 kg) or has no lift";
  return null;
}

async function save() {
  if (!storageOk) return;
  try { await kvSet("program", program); }
  catch (e) { storageOk = false; emit({ error: `Couldn't save (${e.message}). Export a backup now.` }); }
}

/**
 * Apply an edit. mutate(draft) changes a deep copy; the old version goes on the undo stack.
 * @param {string} label  shown in the change log, e.g. "Squat W2–4: 75 → 77.5%"
 */
export async function commit(label, mutate, meta = {}) {
  const before = structuredClone(program);
  const draft = structuredClone(program);
  mutate(draft);
  if (JSON.stringify(draft) === JSON.stringify(program)) return false;
  undo.push({ label, program: before });
  if (undo.length > UNDO_LIMIT) undo.shift();
  redo = [];
  program = draft;
  await save();
  if (storageOk) await addChange({ at: new Date().toISOString(), label, group: meta.group || null }).catch(() => {});
  emit({ label });
  return true;
}

export async function undoLast() {
  const step = undo.pop(); if (!step) return null;
  redo.push({ label: step.label, program: structuredClone(program) });
  program = step.program; await save();
  if (storageOk) await addChange({ at: new Date().toISOString(), label: `Undo: ${step.label}` }).catch(() => {});
  emit({ label: `Undo: ${step.label}` });
  return step.label;
}
export async function redoLast() {
  const step = redo.pop(); if (!step) return null;
  undo.push({ label: step.label, program: structuredClone(program) });
  program = step.program; await save();
  if (storageOk) await addChange({ at: new Date().toISOString(), label: `Redo: ${step.label}` }).catch(() => {});
  emit({ label: `Redo: ${step.label}` });
  return step.label;
}

// ---------- backup ----------
export function exportJSON() {
  return JSON.stringify({ format: "liftlog-export", formatVersion: 1, schema: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(), program }, null, 2);
}

/** Read a backup file without changing anything. Throws a readable error. */
export function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error("This file isn't valid JSON."); }
  if (d?.format !== "liftlog-export") throw new Error("This isn't a LiftLog backup.");
  if (!(d.formatVersion >= 1 && d.formatVersion <= 1)) throw new Error(`Backup format ${d.formatVersion} needs a newer LiftLog.`);
  const problem = validate(d.program);
  if (problem) throw new Error(`Backup can't be used: ${problem}.`);
  return { program: migrate(structuredClone(d.program)), exportedAt: d.exportedAt };
}

/** After an unreadable-data error: explicitly allow saving a fresh program. */
export async function startFresh(makeDefault) {
  storageOk = true;
  program = makeDefault(); undo = []; redo = [];
  await save(); emit({ label: "Started fresh" });
}

export async function replaceProgram(label, next) {
  try { await addSnapshot(`Before: ${label} (was “${program.name}”)`, program); } catch {}
  await commit(label, (draft) => { Object.keys(draft).forEach((k) => delete draft[k]); Object.assign(draft, structuredClone(next)); });
}
