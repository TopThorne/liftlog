// Prescription parser and formatter.
// "@8" alone means RPE 8.
// Accepts compact shorthand and the wording most training spreadsheets use:
//   "4x5 @72.5% rpe<=7"   "3x8-10 rir2"   "2x10-12/side rir3"   "1x1 @92.5% rpe8 #opener"
//   "4 sets of 5 @ ≤ RPE 7"   "3 sets of 8-10 @ 3 RIR"   "2 singles @ ≤ RPE 6"
// A prescription is stored structured and always re-rendered in canonical form.

/**
 * @typedef {{min:number,max:number}} Range
 * @typedef {{kind:'rpe',min:number,max:number,cap:boolean}|{kind:'rir',value:number}} Effort
 * @typedef {{sets:Range, reps:Range|null, perSide:boolean, pct:number|null, kg:number|null,
 *            effort:Effort|null, tags:string[], note:string}} Rx
 */

const num = "(\\d+(?:[.,]\\d+)?)";
const toNum = (s) => Number(String(s).replace(",", "."));
const range = (a, b) => ({ min: toNum(a), max: b != null ? toNum(b) : toNum(a) });

const PROSE = new RegExp(
  "^(?<sets>\\d+)(?:\\s*[-–]\\s*(?<setsMax>\\d+))?\\s+(?<unit>singles?|sets?)" +
  "(?:\\s+of\\s+(?<reps>\\d+)(?:\\s*[-–]\\s*(?<repsMax>\\d+))?)?(?<each>\\s+each)?" +
  "(?:,?\\s*(?:@\\s*(?:(?<cap>≤|<=)\\s*)?(?:RPE\\s*(?<rpe>\\d+(?:\\.\\d)?)(?:\\s*[-–]\\s*(?<rpeMax>\\d+(?:\\.\\d)?))?|(?<rir>\\d+)\\s*RIR)|(?<light>light)))?" +
  "\\s*(?:\\((?<paren>[^)]*)\\))?\\s*$", "i");

/** @returns {{ok:true, rx:Rx} | {ok:false, error:string, rx:Rx|null}} */
export function parseRx(input) {
  const text = String(input ?? "").trim();
  if (!text) return { ok: true, rx: null };
  const prose = PROSE.exec(text);
  if (prose) { const rx = fromProse(prose.groups); const bad = checkRanges(rx); return bad ? { ok: false, error: bad, rx: null } : { ok: true, rx }; }
  return parseShorthand(text);
}

function fromProse(g) {
  const single = /^single/i.test(g.unit);
  const rx = blank();
  rx.sets = range(g.sets, g.setsMax);
  rx.reps = single ? { min: 1, max: 1 } : g.reps ? range(g.reps, g.repsMax) : null;
  rx.perSide = !!g.each;
  if (g.rpe) rx.effort = { kind: "rpe", min: toNum(g.rpe), max: toNum(g.rpeMax ?? g.rpe), cap: !!g.cap };
  else if (g.rir) rx.effort = { kind: "rir", value: toNum(g.rir) };
  if (g.light) rx.tags.push("light");
  if (g.paren) {
    const p = g.paren.toLowerCase();
    const pct = /about\s+(\d+(?:\.\d+)?)\s*%/.exec(p);
    if (pct) rx.pct = toNum(pct[1]);
    if (/opener/.test(p)) rx.tags.push("opener");
    else if (/2nd/.test(p)) rx.tags.push("second");
    else if (/3rd/.test(p)) rx.tags.push("third");
    else rx.note = g.paren;
  }
  return rx;
}

function parseShorthand(text) {
  const rx = blank();
  const errors = [];
  // normalise: "×" → x, "≤" → <=, spaces after @ and around operators
  let t = text.replace(/×/g, "x").replace(/≤/g, "<=").replace(/@\s+/g, "@").replace(/\s*(<=|-|\/)\s*/g, "$1")
    .replace(/(\S)@/g, "$1 @")
    .replace(/\s+%/g, "%").replace(/(\d)\s+kg\b/gi, "$1kg").replace(/\b(rpe|rir)\s+/gi, "$1").replace(/\s+x\s+/gi, "x");
  const tokens = t.split(/\s+/).filter(Boolean);
  let sawScheme = false;
  const rpeAndRir = tokens.filter((x) => /^(rpe|rir|@\d+(?:[.,]\d)?$)/i.test(x)).length;
  for (const tok of tokens) {
    let m;
    if ((m = /^(\d+)(?:-(\d+))?x(\d+)(?:-(\d+))?(\/side|\/s|each)?$/i.exec(tok))) {
      rx.sets = range(m[1], m[2]); rx.reps = range(m[3], m[4]); rx.perSide = !!m[5]; sawScheme = true;
    } else if ((m = new RegExp(`^@?${num}%$`).exec(tok))) {
      rx.pct = toNum(m[1]);
    } else if ((m = new RegExp(`^@?${num}kg$`, "i").exec(tok))) {
      rx.kg = toNum(m[1]);
    } else if ((m = /^@(\d+(?:[.,]\d)?)$/.exec(tok))) {
      const v = toNum(m[1]);
      if (v > 10) { errors.push(`${tok} (add % or kg, e.g. @${m[1]}% or @${m[1]}kg)`); continue; }
      rx.effort = { kind: "rpe", min: v, max: v, cap: false };       // "@8" = RPE 8 (common notation)
    } else if ((m = /^rpe(<=)?(\d+(?:\.\d)?)(?:-(\d+(?:\.\d)?))?$/i.exec(tok))) {
      rx.effort = { kind: "rpe", min: toNum(m[2]), max: toNum(m[3] ?? m[2]), cap: !!m[1] };
    } else if ((m = /^rir(\d+(?:\.\d)?)$/i.exec(tok))) {
      rx.effort = { kind: "rir", value: toNum(m[1]) };
    } else if ((m = /^#([\w-]+)$/.exec(tok))) {
      rx.tags.push(m[1].toLowerCase());
    } else {
      errors.push(tok);
    }
  }
  if (!sawScheme) return { ok: false, error: 'Start with sets × reps, e.g. "4x5" or "3x8-10".', rx: null };
  const bad = checkRanges(rx); if (bad) return { ok: false, error: bad, rx: null };
  if (rpeAndRir > 1) return { ok: false, error: "Use RPE or RIR, not both.", rx: null };
  if (rx.pct != null && rx.kg != null) return { ok: false, error: "Use either % of max or kg, not both.", rx: null };
  if (rx.pct != null && !(rx.pct > 0 && rx.pct <= 120)) return { ok: false, error: "Percent must be between 0 and 120.", rx: null };
  if (rx.effort?.kind === "rpe" && !(rx.effort.min >= 1 && rx.effort.max <= 10)) return { ok: false, error: "RPE must be 1–10.", rx: null };
  if (errors.length) return { ok: false, error: `Didn't understand: ${errors.join(" ")}`, rx: null };
  return { ok: true, rx };
}

/** Sanity limits shared by typing and importing. Returns an error string or null. */
export function checkRanges(rx) {
  const okR = (r, lo, hi) => r && Number.isInteger(r.min) && Number.isInteger(r.max) && r.min >= lo && r.max <= hi && r.min <= r.max;
  if (!okR(rx.sets, 1, 20)) return "Sets must be 1–20.";
  if (rx.reps != null && !okR(rx.reps, 1, 100)) return "Reps must be 1–100.";
  if (rx.pct != null && !(rx.pct > 0 && rx.pct <= 120)) return "Percent must be between 0 and 120.";
  if (rx.kg != null && !(rx.kg > 0 && rx.kg <= 1000)) return "kg must be between 0 and 1000.";
  if (rx.effort?.kind === "rpe" && !(rx.effort.min >= 1 && rx.effort.max <= 10 && rx.effort.min <= rx.effort.max)) return "RPE must be 1–10.";
  if (rx.effort?.kind === "rir" && !(rx.effort.value >= 0 && rx.effort.value <= 10)) return "RIR must be 0–10.";
  return null;
}

const blank = () => ({ sets: { min: 1, max: 1 }, reps: null, perSide: false, pct: null, kg: null, effort: null, tags: [], note: "" });
const r = (x) => (x.min === x.max ? `${x.min}` : `${x.min}-${x.max}`);

/** Canonical, re-parseable text. */
export function formatRx(rx) {
  if (!rx) return "";
  const parts = [`${r(rx.sets)}x${rx.reps ? r(rx.reps) : "?"}${rx.perSide ? "/side" : ""}`];
  if (rx.pct != null) parts.push(`@${rx.pct}%`);
  if (rx.kg != null) parts.push(`@${rx.kg}kg`);
  if (rx.effort?.kind === "rpe") parts.push(`rpe${rx.effort.cap ? "<=" : ""}${rx.effort.min === rx.effort.max ? rx.effort.min : `${rx.effort.min}-${rx.effort.max}`}`);
  if (rx.effort?.kind === "rir") parts.push(`rir${rx.effort.value}`);
  for (const t of rx.tags) parts.push(`#${t}`);
  return parts.join(" ");
}

/** Friendly display: "4×5 @ 72.5% · RPE ≤7". */
export function describeRx(rx) {
  if (!rx) return "";
  let s = `${r(rx.sets)}×${rx.reps ? r(rx.reps) : "?"}${rx.perSide ? "/side" : ""}`;
  if (rx.pct != null) s += ` @ ${rx.pct}%`;
  if (rx.kg != null) s += ` @ ${rx.kg} kg`;
  if (rx.effort?.kind === "rpe") s += ` · RPE ${rx.effort.cap ? "≤" : ""}${rx.effort.min === rx.effort.max ? rx.effort.min : `${rx.effort.min}–${rx.effort.max}`}`;
  if (rx.effort?.kind === "rir") s += ` · ${rx.effort.value} RIR`;
  if (rx.tags.length) s += ` · ${rx.tags.map((t) => "#" + t).join(" ")}`;
  return s;
}
