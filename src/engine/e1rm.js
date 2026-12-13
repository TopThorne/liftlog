// Estimated 1RM from an RPE table (effective reps = reps + reps in reserve).
// The table reproduces the common "single ÷ 0.92 / 0.94 / 0.955" rules exactly
// (1 rep @ RPE 8 / 8.5 / 9). Epley is kept only as a labelled lower bound when no
// effort was logged, because it ignores reps in reserve and reads low on submax sets.

const TABLE = [
  [1, 1.0], [1.5, 0.978], [2, 0.955], [2.5, 0.939], [3, 0.922], [3.5, 0.907],
  [4, 0.892], [5, 0.863], [6, 0.837], [7, 0.811], [8, 0.786], [9, 0.762],
  [10, 0.739], [12, 0.68],
];

/** Fraction of 1RM for n effective reps (linear interpolation). */
export function pctOfMax(n) {
  if (!(n >= 1)) return null;
  if (n >= TABLE[TABLE.length - 1][0]) return null; // beyond table: not trustworthy
  for (let i = 1; i < TABLE.length; i++) {
    const [x1, y1] = TABLE[i];
    const [x0, y0] = TABLE[i - 1];
    if (n <= x1) return y0 + ((n - x0) / (x1 - x0)) * (y1 - y0);
  }
  return null;
}

export const epley = (w, reps) => (reps === 1 ? w : w * (1 + reps / 30));

/**
 * @param {number} weight
 * @param {number} reps
 * @param {{rpe?:number, rir?:number}} effort
 * @returns {{value:number, low:number, high:number, method:string, validity:'high'|'medium'|'low'}|null}
 */
export function estimate1RM(weight, reps, effort = {}) {
  if (!(weight > 0) || !(reps >= 1)) return null;
  let rir = effort.rir;
  if (rir == null && effort.rpe != null) rir = 10 - effort.rpe;
  if (rir == null || rir < 0) {
    const v = epley(weight, reps);
    return { value: v, low: v, high: v * 1.1, method: "Epley (lower bound, no RPE logged)", validity: "low" };
  }
  const n = reps + rir;
  const p = pctOfMax(n);
  if (p == null) {
    const v = epley(weight, n);
    return { value: v, low: v * 0.95, high: v * 1.05, method: "Epley (too many reps for table)", validity: "low" };
  }
  const band = reps === 1 && rir <= 2 ? 0.5 : 1;
  const pLo = pctOfMax(Math.max(1, n - band)) ?? p;  // fewer effective reps → closer to max → lower e1RM
  const pHi = pctOfMax(n + band) ?? p;
  const validity = n <= 3 && rir <= 2 ? "high" : n <= 6 ? "medium" : "low";
  return { value: weight / p, low: weight / pLo, high: weight / pHi, method: "RPE table", validity };
}
