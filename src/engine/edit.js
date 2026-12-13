// Pure editing operations used by the UI. Kept here so they are tested.
import { pctLoad } from "./load.js";

const FIELDS = ["sets", "reps", "perSide", "pct", "kg", "effort", "tags"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Which fields differ between two prescriptions. */
export function changedFields(oldRx, newRx) {
  if (!oldRx || !newRx) return FIELDS.slice();
  return FIELDS.filter((f) => !same(oldRx[f], newRx[f]));
}

/**
 * Apply an edit made in one week to another week WITHOUT clobbering that week's own
 * values: only the fields the user actually changed are copied. A deload week keeps
 * its lower sets when you only changed the RPE cap.
 */
export function propagate(targetRx, oldRx, newRx) {
  if (!newRx) return null;                       // cleared → skip in those weeks too
  if (!targetRx || !oldRx) return structuredClone(newRx);
  const out = structuredClone(targetRx);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v * 100) / 100));
  for (const f of changedFields(oldRx, newRx)) {
    // numbers change BY the same amount, so each week keeps its own shape (a deload stays lighter)
    if ((f === "sets" || f === "reps") && oldRx[f] && newRx[f] && out[f]) {
      const d = newRx[f].min - oldRx[f].min, dm = newRx[f].max - oldRx[f].max;
      const [lo, hi] = f === "sets" ? [1, 20] : [1, 100];
      out[f] = { min: clamp(out[f].min + d, lo, hi), max: clamp(Math.max(out[f].min + d, out[f].max + dm), lo, hi) };
    } else if (f === "pct" && oldRx.pct != null && newRx.pct != null && out.pct != null) {
      out.pct = clamp(out.pct + newRx.pct - oldRx.pct, 1, 120);
    } else if (f === "kg" && oldRx.kg != null && newRx.kg != null && out.kg != null) {
      out.kg = clamp(out.kg + newRx.kg - oldRx.kg, 0.5, 1000);
    } else if (f === "effort" && oldRx.effort?.kind === "rpe" && newRx.effort?.kind === "rpe" && out.effort?.kind === "rpe") {
      const d = newRx.effort.max - oldRx.effort.max;
      out.effort = { ...out.effort, min: clamp(out.effort.min + d, 1, 10), max: clamp(out.effort.max + d, 1, 10), cap: newRx.effort.cap };
    } else if (f === "effort" && oldRx.effort?.kind === "rir" && newRx.effort?.kind === "rir" && out.effort?.kind === "rir") {
      out.effort = { kind: "rir", value: clamp(out.effort.value + newRx.effort.value - oldRx.effort.value, 0, 10) };
    } else {
      out[f] = structuredClone(newRx[f]);
    }
    if (f === "pct" && out.pct != null) out.kg = null;
    if (f === "kg" && out.kg != null) out.pct = null;
  }
  return out;
}

const LIMITS = {
  pct: [1, 120, "% of max must be 1–120"],
  sets: [1, 20, "Sets must be 1–20"],
  reps: [1, 100, "Reps must be 1–100"],
  rpe: [1, 10, "RPE must be 1–10"],
  rir: [0, 10, "RIR must be 0–10"],
};

/** Parse a fill list. "72.5, 75, 80" absolute; "+1, +1, -1" relative; "72,5" = 72.5. */
export function parseFillList(text) {
  const toks = String(text).trim().split(/\s*[;/]\s*|,(?=\s)|\s+/).map((x) => x.replace(/,$/, "")).filter(Boolean);
  if (!toks.length) return { ok: false, error: "Enter at least one number." };
  const relative = toks.every((t) => /^[+-]/.test(t));
  const mixed = !relative && toks.some((t) => /^\+/.test(t));
  if (mixed) return { ok: false, error: "Use all relative (+1, −1) or all absolute values." };
  const vals = toks.map((t) => Number(t.replace(",", ".").replace("−", "-")));
  const bad = toks.filter((_, i) => Number.isNaN(vals[i]));
  if (bad.length) return { ok: false, error: `Not a number: ${bad.join(" ")}. Separate values with ", " or spaces.` };
  return { ok: true, values: vals, relative };
}

/** Set (or shift) one field of a prescription. Returns {ok, rx} or {ok:false,error}. */
export function setField(rx, field, value, relative = false) {
  if (!rx) return { ok: false, error: "empty" };
  const r = structuredClone(rx);
  const cur = {
    pct: r.pct, sets: r.sets.min, reps: r.reps?.min,
    rpe: r.effort?.kind === "rpe" ? r.effort.max : null, rir: r.effort?.kind === "rir" ? r.effort.value : null,
  }[field];
  if (relative && cur == null) return { ok: false, error: `This week has no ${field} to change` };
  const v = Math.round((relative ? cur + value : value) * 100) / 100;
  const [lo, hi, msg] = LIMITS[field];
  if (!(v >= lo && v <= hi)) return { ok: false, error: `${msg} (got ${v})` };
  if ((field === "sets" || field === "reps") && !Number.isInteger(v)) return { ok: false, error: `${field} must be a whole number` };
  if (field === "pct") { r.pct = v; r.kg = null; }
  if (field === "sets") { const d = v - r.sets.min; r.sets = { min: v, max: Math.max(v, r.sets.max + d) }; }
  if (field === "reps") { const span = r.reps ? r.reps.max - r.reps.min : 0; r.reps = { min: v, max: v + span }; }
  if (field === "rpe") {
    if (r.effort?.kind === "rpe" && r.effort.min !== r.effort.max && relative) r.effort = { ...r.effort, min: r.effort.min + value, max: v };
    else r.effort = { kind: "rpe", min: v, max: v, cap: r.effort?.kind === "rpe" ? r.effort.cap : true };
  }
  if (field === "rir") r.effort = { kind: "rir", value: v };
  return { ok: true, rx: r };
}

/** Deload: ~40% fewer sets, −10% load, easier effort. */
export function deloadRx(rx, rounding = 2.5) {
  if (!rx) return null;
  const r = structuredClone(rx);
  const s = Math.max(1, Math.ceil(r.sets.min * 0.6));
  r.sets = { min: s, max: Math.max(s, Math.ceil(r.sets.max * 0.6)) };
  if (r.pct != null) r.pct = Math.round(r.pct * 0.9 * 2) / 2;
  if (r.kg != null) r.kg = pctLoad(r.kg, 90, rounding);
  if (r.effort?.kind === "rpe") r.effort = { ...r.effort, min: Math.max(5, r.effort.min - 1), max: Math.max(5, r.effort.max - 1), cap: true };
  if (r.effort?.kind === "rir") r.effort = { kind: "rir", value: Math.max(3, r.effort.value) };
  if (!r.tags.includes("deload")) r.tags.push("deload");
  return r;
}

/** Is this day part of week w (0-based) of its block? */
export const dayInWeek = (day, w) => !Array.isArray(day.weeks) || day.weeks.length === 0 || day.weeks.includes(w);
