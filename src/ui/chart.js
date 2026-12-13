// Minimal SVG line chart: one y-axis, recessive grid, end labels, crosshair tooltip.
const NS = "http://www.w3.org/2000/svg";
// The viewBox matches the rendered width, so 12px text stays 12px on a phone.

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
const css = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();

/**
 * @param {HTMLElement} host
 * @param {{labels:string[], series:{name:string,color:string,values:(number|null)[]}[], yMin:number, yMax:number,
 *          unit:string, title:string, tip?:(i:number)=>string}} o
 */
export function lineChart(host, o) {
  host.replaceChildren();
  host.classList.add("chart");
  const W = Math.max(300, Math.round(host.getBoundingClientRect().width || 900));
  const M = { l: 42, r: Math.min(110, Math.round(W * 0.24)), t: 14, b: 26 };
  const h = 220, y0 = M.t + 18, y1 = h - M.b;
  const svg = el("svg", { viewBox: `0 0 ${W} ${h}`, role: "img", "aria-label": o.title }, host);
  const tip = document.createElement("div"); tip.className = "tip"; host.appendChild(tip);
  const n = o.labels.length;
  const X = (i) => M.l + (n <= 1 ? 0.5 : i / (n - 1)) * (W - M.l - M.r);
  const Y = (v) => y1 - ((v - o.yMin) / (o.yMax - o.yMin || 1)) * (y1 - y0);
  el("text", { x: M.l, y: M.t, class: "lbl" }, svg).textContent = o.title;
  // phase bands behind each week
  if (o.bands) o.bands.forEach((c, i) => {
    const half = n <= 1 ? 20 : (W - M.l - M.r) / (n - 1) / 2;
    el("rect", { x: Math.max(M.l, X(i) - half), y: y0, width: Math.min(X(i) + half, W - M.r) - Math.max(M.l, X(i) - half), height: y1 - y0, fill: c, opacity: 0.08 }, svg);
  });
  // grid
  const step = niceStep((o.yMax - o.yMin) / 4);
  for (let v = Math.ceil(o.yMin / step) * step; v <= o.yMax + 1e-9; v += step) {
    el("line", { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), stroke: css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: M.l - 8, y: Y(v) + 4, "text-anchor": "end" }, svg).textContent = `${+v.toFixed(1)}${o.unit}`;
  }
  const every = Math.ceil(n / Math.max(4, Math.floor((W - M.l - M.r) / 44)));
  o.labels.forEach((l, i) => { if (i % every === 0 || i === n - 1) el("text", { x: X(i), y: h - 4, "text-anchor": "middle" }, svg).textContent = l; });
  // lines + points
  const ends = [];
  o.series.forEach((s, si) => {
    const twin = o.series.slice(0, si).some((t) => t.values.every((v, i) => v === s.values[i]));
    let d = "", pen = false;
    s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; pen = true; });
    if (d) el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": twin ? "butt" : "round", ...(twin ? { "stroke-dasharray": "8 8" } : {}) }, svg);
    s.values.forEach((v, i) => { if (v != null) el("circle", { cx: X(i), cy: Y(v), r: 4, fill: s.color, stroke: css("--surface-1"), "stroke-width": 2 }, svg); });
    const last = [...s.values.keys()].reverse().find((i) => s.values[i] != null);
    if (last != null) ends.push({ y: Y(s.values[last]) + 4, x: X(last), text: s.name });
  });
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
  ends.forEach((e) => { el("text", { x: e.x + 8, y: Math.min(e.y, y1), class: "lbl" }, svg).textContent = e.text; });
  // crosshair + tooltip
  const cross = el("line", { y1: y0, y2: y1, stroke: css("--text-secondary"), "stroke-dasharray": "3 3", opacity: 0 }, svg);
  const hit = el("rect", { x: M.l - 10, y: y0, width: W - M.l - M.r + 20, height: y1 - y0, fill: "transparent" }, svg);
  const show = (ev) => {
    const r = svg.getBoundingClientRect(); const sx = ((ev.clientX - r.left) / r.width) * W;
    let best = 0; for (let i = 1; i < n; i++) if (Math.abs(X(i) - sx) < Math.abs(X(best) - sx)) best = i;
    cross.setAttribute("x1", X(best)); cross.setAttribute("x2", X(best)); cross.setAttribute("opacity", 1);
    tip.textContent = ""; tip.append(o.tip ? o.tip(best) : o.labels[best]);
    o.series.forEach((s) => { const line = document.createElement("div"); line.textContent = `${s.name}: ${s.values[best] ?? "–"}${s.values[best] != null ? o.unit : ""}`; tip.append(line); });
    tip.style.display = "block";
    const left = (X(best) / W) * r.width; tip.style.left = `${Math.min(Math.max(0, left + 12), r.width - tip.offsetWidth)}px`;
  };
  hit.addEventListener("pointermove", show);
  hit.addEventListener("pointerdown", show);   // tap on phones
  const hide = () => { cross.setAttribute("opacity", 0); tip.style.display = "none"; };
  hit.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") hide(); });   // touch: keep the value visible after a tap
  document.addEventListener("pointerdown", (ev) => { if (!host.contains(ev.target)) hide(); });
}

function niceStep(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
