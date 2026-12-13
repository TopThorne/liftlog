// Load maths in integers (grams, basis points) so results match Excel MROUND exactly.
// Plain floats get midpoints wrong: 162.5 kg × 70% must round to 115, not 112.5.

export const toGrams = (kg) => Math.round(Number(kg) * 1000);
export const toBp = (pct) => Math.round(Number(pct) * 100); // 72.5 % → 7250

/** Round integer q to the nearest multiple of integer d, halves away from zero (= MROUND). */
export function mround(q, d) {
  if (!Number.isFinite(q) || !Number.isFinite(d) || d <= 0) return q;
  const sign = q < 0 ? -1 : 1;
  const a = Math.abs(q);
  return sign * Math.floor((2 * a + d) / (2 * d)) * d;
}

/**
 * Load for a percentage of a max.
 * @param {number} maxKg   the max of the lift this exercise is based on
 * @param {number} pct     percent, e.g. 72.5
 * @param {number} incKg   rounding increment, e.g. 2.5
 * @param {number} ratio   optional variation ratio (paused squat = 0.9 × squat); 1 = none
 * @returns {number|null}  kg, or null if inputs are missing
 */
export function pctLoad(maxKg, pct, incKg = 2.5, ratio = 1) {
  if (!(maxKg > 0) || !(pct > 0)) return null;
  const q = toGrams(maxKg) * toBp(pct) * Math.round(ratio * 10000); // g · bp · bp
  const inc = toGrams(incKg > 0 ? incKg : 2.5);
  const roundedG = mround(q, inc * 1e8) / 1e8;                       // back to grams
  return roundedG / 1000;
}

/** Human explanation shown in tooltips: "210 × 75% = 157.5 → 157.5". */
export function explainPct(maxKg, pct, incKg, ratio = 1) {
  const raw = (maxKg * pct * ratio) / 100;
  const r = pctLoad(maxKg, pct, incKg, ratio);
  const rs = ratio !== 1 ? ` × ${ratio}` : "";
  return `${fmtKg(maxKg)} × ${pct}%${rs} = ${fmtKg(Math.round(raw * 100) / 100)} → ${fmtKg(r)} (rounded to ${incKg})`;
}

export const fmtKg = (kg) =>
  kg == null || Number.isNaN(kg) ? "–" : String(Math.round(kg * 100) / 100);
