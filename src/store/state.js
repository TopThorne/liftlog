// App state: one program document, edited through commit() so every change is
// undoable and recorded in a dated change log. Data is never silently replaced.
import { kvGet, kvSet, addChange, addSnapshot } from "./db.js";
import { SCHEMA_VERSION } from "../engine/program.js";

const UNDO_LIMIT = 200;
let program = null;
let undo = [];
let redo = [];
let storageOk = true;
const listeners = new Set();

export const getProgram = () => program;
export const canUndo = () => undo.length > 0;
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
  program = raw;
  return {};
}

export function validate(p) {
  if (!p || typeof p !== "object") return "not an object";
  if (p.schema !== SCHEMA_VERSION) return `unknown schema ${p.schema}`;
  for (const k of ["lifts", "maxes", "exercises", "blocks"]) if (!Array.isArray(p[k])) return `missing ${k}`;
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
  emit({ label });
  await save();
  if (storageOk) addChange({ at: new Date().toISOString(), label, group: meta.group || null }).catch(() => {});
  return true;
}

export async function undoLast() {
  const step = undo.pop(); if (!step) return null;
  redo.push({ label: step.label, program: structuredClone(program) });
  program = step.program; emit({ label: `Undo: ${step.label}` }); await save();
  if (storageOk) addChange({ at: new Date().toISOString(), label: `Undo: ${step.label}` }).catch(() => {});
  return step.label;
}
export async function redoLast() {
  const step = redo.pop(); if (!step) return null;
  undo.push({ label: step.label, program: structuredClone(program) });
  program = step.program; emit({ label: `Redo: ${step.label}` }); await save();
  if (storageOk) addChange({ at: new Date().toISOString(), label: `Redo: ${step.label}` }).catch(() => {});
  return step.label;
}

// ---------- backup ----------
export function exportJSON() {
  return JSON.stringify({ format: "liftlog-export", formatVersion: 1, schema: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(), program }, null, 2);
}

/** Replace the program from a backup. A snapshot of the current data is taken first. */
export async function importJSON(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error("Not a valid JSON file."); }
  if (d?.format !== "liftlog-export") throw new Error("Not a LiftLog backup.");
  const problem = validate(d.program);
  if (problem) throw new Error(`Backup can't be used: ${problem}.`);
  try { await addSnapshot("Before import", program); } catch { /* storage down: still allow */ }
  await commit(`Imported backup from ${d.exportedAt?.slice(0, 10) ?? "file"}`, (draft) => {
    Object.keys(draft).forEach((k) => delete draft[k]);
    Object.assign(draft, structuredClone(d.program));
  });
}

/** After an unreadable-data error: explicitly allow saving a fresh program. */
export async function startFresh(makeDefault) {
  storageOk = true;
  program = makeDefault(); undo = []; redo = [];
  await save(); emit({ label: "Started fresh" });
}

export async function replaceProgram(label, next) {
  try { await addSnapshot(`Before: ${label}`, program); } catch {}
  await commit(label, (draft) => { Object.keys(draft).forEach((k) => delete draft[k]); Object.assign(draft, structuredClone(next)); });
}
