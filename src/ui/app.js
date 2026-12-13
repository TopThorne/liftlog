import * as S from "../store/state.js";
import { requestPersistence, isPersisted, listChanges } from "../store/db.js";
import { materialise, currentMax, checkMaxChange, programStart, isoDate, parseDate, addDays, uid,
  newBlock, newDay, newSlot, emptyProgram, PHASES, MUSCLES, setsPerMuscle, topPctPerLift } from "../engine/program.js";
import { parseRx, formatRx, describeRx } from "../engine/rx.js";
import { fmtKg } from "../engine/load.js";
import { starterProgram } from "../engine/starter.js";
import { lineChart } from "./chart.js";

// ---------- tiny DOM helper (text is always set as text, never as HTML) ----------
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (["value", "checked", "disabled", "selected", "hidden"].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}
const $ = (s) => document.querySelector(s);
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PHASE_SLOT = { Accumulation: 1, Hypertrophy: 3, Intensification: 2, Strength: 8, Peak: 6, Deload: 4, Maintenance: 5, Taper: 7, Other: 0 };
const SCOPES = [["week", "This week"], ["rest", "Rest of block"], ["all", "Whole block"]];
const fmtDate = (d) => d ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : "";

const ui = { tab: "week", g: 0, scope: "week", sel: null, addSlotFor: null, pendingMax: {}, focusKey: null, planBlock: 0 };

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600); }
function banner(msg) { const b = $("#banner"); b.hidden = !msg; b.textContent = msg || ""; }

// global week index ↔ block/week
function weekMap(p) { const out = []; p.blocks.forEach((b, bi) => { for (let w = 0; w < b.weeks; w++) out.push({ bi, w }); }); return out; }
const exName = (p, id) => p.exercises.find((e) => e.id === id)?.name ?? "Exercise";

// ---------- render ----------
function render() {
  const p = S.getProgram();
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === ui.tab)));
  $("#undo").disabled = !S.canUndo(); $("#redo").disabled = !S.canRedo();
  const map = weekMap(p);
  if (ui.g >= map.length) ui.g = Math.max(0, map.length - 1);
  const view = { week: viewWeek, plan: viewPlan, lifts: viewLifts, data: viewData }[ui.tab];
  const main = $("#app");
  main.replaceChildren(view(p, map));
  if (ui.focusKey) { main.querySelector(`[data-key="${CSS.escape(ui.focusKey)}"]`)?.focus(); ui.focusKey = null; }
  if (ui.tab === "plan") drawPlanCharts(p);
}

// ---------- shared header: program name, timeline rail, scope ----------
function programHeader(p, map, { withScope }) {
  const weeks = materialise(p);
  const today = isoDate(new Date());
  const rail = h("div", { class: "rail", role: "list", "aria-label": "Weeks" },
    map.map((m, g) => {
      const b = p.blocks[m.bi]; const wk = weeks[g];
      const isToday = wk.start && today >= isoDate(wk.start) && today <= isoDate(addDays(wk.start, 6));
      return h("button", {
        style: `background:var(--s${PHASE_SLOT[b.phase] ?? 0});text-shadow:0 1px 1px rgba(0,0,0,.45)`,
        class: isToday ? "today" : null, "aria-current": String(g === ui.g),
        title: `${b.name} · week ${m.w + 1} · ${b.phase}${wk.start ? " · " + fmtDate(wk.start) : ""}`,
        onclick: () => { ui.g = g; ui.sel = null; render(); },
      }, `${g + 1}`);
    }));
  const phases = [...new Set(p.blocks.map((b) => b.phase))];
  let countdown = null;
  if (p.meetDate) {
    const days = Math.round((parseDate(p.meetDate) - parseDate(today)) / 864e5);
    countdown = h("span", { class: "chip" }, days > 0 ? `Meet in ${days} days` : days === 0 ? "Meet today" : `Meet was ${-days} days ago`);
  }
  return h("div", { class: "card" },
    h("div", { class: "row" },
      h("input", { value: p.name, "aria-label": "Program name", style: "font-weight:650;flex:1 1 220px",
        onchange: (e) => S.commit(`Renamed program to “${e.target.value}”`, (d) => { d.name = e.target.value; }) }),
      countdown,
      withScope ? scopeControl() : null),
    map.length ? rail : h("p", { class: "muted" }, "No blocks yet. Add one below."),
    h("div", { class: "legend" }, phases.map((ph) => h("span", {}, h("span", { class: "sw", style: `background:var(--s${PHASE_SLOT[ph] ?? 0})` }), " ", ph))));
}

function scopeControl() {
  return h("div", { class: "row small" }, h("span", { class: "muted" }, "Edits apply to"),
    h("div", { class: "seg", role: "group", "aria-label": "Edit scope" },
      SCOPES.map(([k, label]) => h("button", { "aria-pressed": String(ui.scope === k), onclick: () => { ui.scope = k; render(); } }, label))));
}

function scopeWeeks(block, w) {
  if (ui.scope === "week") return [w];
  if (ui.scope === "rest") return [...Array(block.weeks).keys()].filter((i) => i >= w);
  return [...Array(block.weeks).keys()];
}
function scopeLabel(block, w) {
  const ws = scopeWeeks(block, w);
  return ws.length === 1 ? `W${ws[0] + 1}` : `W${ws[0] + 1}–${ws[ws.length - 1] + 1}`;
}

// ---------- WEEK view ----------
function viewWeek(p, map) {
  const root = h("div", {}, programHeader(p, map, { withScope: true }));
  if (!map.length) { root.append(blockBar(p, null)); return root; }
  const { bi, w } = map[ui.g];
  const block = p.blocks[bi];
  const wk = materialise(p)[ui.g];
  root.append(blockBar(p, bi));
  root.append(h("p", { class: "muted small" },
    `${block.name} · week ${w + 1} of ${block.weeks} · ${block.phase}`,
    wk.start ? ` · starts ${fmtDate(wk.start)}` : " · set a start or meet date in Lifts & maxes to see dates"));
  block.days.forEach((day, di) => root.append(dayCard(p, bi, w, day, di, wk.days[di])));
  root.append(h("button", { class: "btn", onclick: () => S.commit(`Added a day to ${block.name}`, (d) => {
    const used = new Set(d.blocks[bi].days.map((x) => x.weekday));
    const wd = [0, 1, 2, 3, 4, 5, 6].find((x) => !used.has(x)) ?? 0;
    d.blocks[bi].days.push(newDay(`Day ${d.blocks[bi].days.length + 1}`, wd));
    d.blocks[bi].days.sort((a, b) => a.weekday - b.weekday);
  }) }, "+ Add day"));
  return root;
}

function blockBar(p, bi) {
  const block = bi != null ? p.blocks[bi] : null;
  const addBlock = () => S.commit("Added a block", (d) => {
    const prev = d.blocks[d.blocks.length - 1];
    const nb = newBlock(`Block ${d.blocks.length + 1}`, "Accumulation", 4);
    if (prev) nb.days = prev.days.map((day) => ({ ...structuredClone(day), id: uid(), slots: day.slots.map((s) => ({ ...newSlot(s.exerciseId, 4), cells: Array.from({ length: 4 }, () => structuredClone(s.cells[s.cells.length - 1] ?? null)) })) }));
    d.blocks.push(nb);
  }).then(() => { ui.g = weekMap(S.getProgram()).length - 4; render(); });
  if (!block) return h("div", { class: "card row" }, h("button", { class: "btn primary", onclick: addBlock }, "+ Add block"));
  return h("div", { class: "card row" },
    h("label", { class: "f" }, "Block", h("input", { value: block.name, onchange: (e) => S.commit(`Renamed block to “${e.target.value}”`, (d) => { d.blocks[bi].name = e.target.value; }) })),
    h("label", { class: "f" }, "Phase", h("select", { onchange: (e) => S.commit(`${block.name}: phase → ${e.target.value}`, (d) => { d.blocks[bi].phase = e.target.value; }) },
      PHASES.map((ph) => h("option", { value: ph, selected: ph === block.phase }, ph)))),
    h("label", { class: "f" }, "Weeks", h("div", { class: "row" },
      h("button", { class: "btn icon", "aria-label": "Fewer weeks", disabled: block.weeks <= 1, onclick: () => setWeeks(bi, block.weeks - 1) }, "−"),
      h("b", { style: "min-width:22px;text-align:center" }, block.weeks),
      h("button", { class: "btn icon", "aria-label": "More weeks", disabled: block.weeks >= 12, onclick: () => setWeeks(bi, block.weeks + 1) }, "+"))),
    h("span", { class: "spacer" }),
    h("button", { class: "btn", onclick: () => S.commit(`Duplicated ${block.name}`, (d) => {
      const c = structuredClone(d.blocks[bi]); c.id = uid(); c.name = `${block.name} (copy)`;
      c.days.forEach((day) => { day.id = uid(); day.slots.forEach((s) => { s.id = uid(); }); });
      d.blocks.splice(bi + 1, 0, c);
    }) }, "Duplicate block"),
    h("button", { class: "btn", onclick: addBlock }, "+ Add block"),
    h("button", { class: "btn danger", onclick: () => S.commit(`Deleted ${block.name}`, (d) => { d.blocks.splice(bi, 1); }).then(() => toast("Block deleted — Undo brings it back")) }, "Delete block"));
}

function setWeeks(bi, n) {
  const block = S.getProgram().blocks[bi];
  S.commit(`${block.name}: ${block.weeks} → ${n} weeks`, (d) => {
    const b = d.blocks[bi];
    b.days.forEach((day) => day.slots.forEach((s) => {
      while (s.cells.length < n) s.cells.push(structuredClone(s.cells[s.cells.length - 1] ?? null));
      s.cells.length = n;
    }));
    b.weeks = n;
  });
}

function dayCard(p, bi, w, day, di, planned) {
  const block = p.blocks[bi];
  const head = h("div", { class: "day-h" },
    h("input", { class: "title", value: day.title, "aria-label": "Day title",
      onchange: (e) => S.commit(`Renamed day to “${e.target.value}”`, (d) => { d.blocks[bi].days[di].title = e.target.value; }) }),
    h("select", { "aria-label": "Weekday", onchange: (e) => S.commit(`${day.title}: moved to ${WEEKDAYS[+e.target.value]}`, (d) => {
      d.blocks[bi].days[di].weekday = +e.target.value; d.blocks[bi].days.sort((a, b) => a.weekday - b.weekday);
    }) }, WEEKDAYS.map((n, i) => h("option", { value: i, selected: i === day.weekday }, n))),
    planned.date ? h("span", { class: "muted small" }, fmtDate(planned.date)) : null,
    h("select", { "aria-label": "Day type", onchange: (e) => S.commit(`${day.title}: ${e.target.value} day`, (d) => { d.blocks[bi].days[di].kind = e.target.value; }) },
      [["training", "Training"], ["rest", "Rest"], ["meet", "Meet day"]].map(([v, l]) => h("option", { value: v, selected: v === day.kind }, l))),
    h("button", { class: "btn ghost small", onclick: () => S.commit(`Removed ${day.title}`, (d) => { d.blocks[bi].days.splice(di, 1); }) }, "Remove day"));
  const card = h("section", { class: "day", "aria-label": day.title }, head);
  if (day.kind === "rest") { card.append(h("div", { class: "rest" }, "Rest day")); return card; }
  if (day.kind === "meet") card.append(h("div", { class: "rest" }, "Meet day — dates for the whole program count back from here when a meet date is set."));
  day.slots.forEach((slot, si) => card.append(slotRow(p, bi, w, di, si, slot, planned.items[si])));
  if (ui.addSlotFor === day.id) card.append(addSlotForm(p, bi, di));
  else card.append(h("div", { class: "rest" }, h("button", { class: "btn", onclick: () => { ui.addSlotFor = day.id; render(); } }, "+ Add exercise")));
  return card;
}

function slotRow(p, bi, w, di, si, slot, item) {
  const block = p.blocks[bi];
  const key = `rx-${slot.id}-${w}`;
  const rx = slot.cells[w];
  const ex = item.ex;
  const lift = ex?.liftId ? p.lifts.find((l) => l.id === ex.liftId) : null;
  const msg = h("div", { class: "desc" }, rx ? describeRx(rx) : "Not done this week (empty)");
  const input = h("input", { value: formatRx(rx), "data-key": key, placeholder: "e.g. 4x5 @75% rpe<=8", spellcheck: "false", autocomplete: "off",
    "aria-label": `${ex?.name} prescription, week ${w + 1}`,
    oninput: (e) => {
      const r = parseRx(e.target.value);
      e.target.classList.toggle("invalid", !r.ok);
      msg.className = r.ok ? "desc" : "err";
      msg.textContent = r.ok ? (r.rx ? describeRx(r.rx) : "Leave empty to skip this exercise this week") : r.error;
    },
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } if (e.key === "Escape") { e.target.value = formatRx(rx); e.target.dispatchEvent(new Event("input")); e.target.blur(); } },
    onchange: (e) => {
      const r = parseRx(e.target.value);
      if (!r.ok) return;
      const ws = scopeWeeks(block, w);
      S.commit(`${ex?.name} ${scopeLabel(block, w)}: ${formatRx(rx) || "—"} → ${formatRx(r.rx) || "—"}`, (d) => {
        const s = d.blocks[bi].days[di].slots[si];
        ws.forEach((i) => { s.cells[i] = r.rx ? structuredClone(r.rx) : null; });
      });
    } });
  let load;
  if (item.kg != null) load = h("div", { class: "load", title: item.explain }, h("b", {}, fmtKg(item.kg)), " kg",
    h("span", { class: `src ${item.source}` }, item.source === "pct" ? `ƒ ${rx.pct}% of ${lift?.name ?? "max"}` : "fixed kg"));
  else load = h("div", { class: "load" }, item.warning ? h("span", { class: "warn" }, item.warning) : h("span", { class: "muted small" }, rx ? "by feel" : ""));
  return h("div", { class: "slot" },
    h("div", { class: "ex" }, ex?.name ?? "?", lift ? h("div", { class: "muted small" }, `based on ${lift.name}`) : null),
    h("div", { class: "rx" }, input, msg),
    load,
    h("div", { class: "acts" },
      h("button", { class: "btn icon ghost", title: "Move up", "aria-label": "Move up", disabled: si === 0, onclick: () => S.commit(`Moved ${ex?.name} up`, (d) => { const a = d.blocks[bi].days[di].slots; [a[si - 1], a[si]] = [a[si], a[si - 1]]; }) }, "↑"),
      h("button", { class: "btn icon ghost", title: "Remove from this day", "aria-label": "Remove", onclick: () => S.commit(`Removed ${ex?.name} from ${p.blocks[bi].days[di].title}`, (d) => { d.blocks[bi].days[di].slots.splice(si, 1); }) }, "×")));
}

function addSlotForm(p, bi, di) {
  const block = p.blocks[bi];
  const sel = h("select", { "aria-label": "Exercise" },
    h("option", { value: "" }, "Choose exercise…"),
    [...p.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => h("option", { value: e.id }, e.name)),
    h("option", { value: "__new" }, "+ New exercise…"));
  const newName = h("input", { placeholder: "New exercise name", hidden: true });
  const newLift = h("select", { hidden: true, "aria-label": "Based on lift" }, h("option", { value: "" }, "Not based on a max"), p.lifts.map((l) => h("option", { value: l.id }, `% of ${l.name}`)));
  sel.addEventListener("change", () => { const n = sel.value === "__new"; newName.hidden = newLift.hidden = !n; if (n) newName.focus(); });
  const rxIn = h("input", { placeholder: "3x8-10 rir2", spellcheck: "false", style: "font-family:ui-monospace,monospace" });
  const err = h("span", { class: "err" });
  const add = () => {
    const r = parseRx(rxIn.value);
    if (!r.ok) { err.textContent = r.error; return; }
    if (!sel.value || (sel.value === "__new" && !newName.value.trim())) { err.textContent = "Choose or name an exercise."; return; }
    let exId = sel.value; const name = sel.value === "__new" ? newName.value.trim() : exName(p, sel.value);
    S.commit(`Added ${name} to ${block.days[di].title} (all weeks)`, (d) => {
      if (exId === "__new") { exId = uid(); d.exercises.push({ id: exId, name, liftId: newLift.value || null, category: newLift.value ? "variation" : "accessory", muscles: [] }); }
      d.blocks[bi].days[di].slots.push(newSlot(exId, d.blocks[bi].weeks, r.rx));
    }).then(() => { ui.addSlotFor = null; render(); });
  };
  rxIn.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  return h("div", { class: "inline-form" }, sel, newName, newLift,
    h("label", { class: "f" }, "Prescription (all weeks)", rxIn),
    h("button", { class: "btn primary", onclick: add }, "Add"),
    h("button", { class: "btn ghost", onclick: () => { ui.addSlotFor = null; render(); } }, "Cancel"), err);
}

// ---------- PLAN view (each exercise across all weeks) ----------
function viewPlan(p, map) {
  const root = h("div", {}, programHeader(p, map, { withScope: false }));
  if (!p.blocks.length) return root;
  if (ui.planBlock >= p.blocks.length) ui.planBlock = 0;
  const bi = ui.planBlock; const block = p.blocks[bi];
  const weeks = materialise(p);
  const offset = weekMap(p).findIndex((m) => m.bi === bi);
  root.append(h("div", { class: "row", style: "margin-bottom:10px" },
    p.blocks.map((b, i) => h("button", { class: "chip", style: i === bi ? "border-color:var(--text-primary);color:var(--text-primary)" : "", onclick: () => { ui.planBlock = i; ui.sel = null; render(); } },
      h("span", { class: "sw", style: `background:var(--s${PHASE_SLOT[b.phase] ?? 0})` }), `${b.name} · ${b.weeks} wk`))));

  const head = h("tr", {}, h("th", {}, "Exercise"), [...Array(block.weeks).keys()].map((w) =>
    h("th", {}, `W${w + 1}`, weeks[offset + w]?.start ? h("div", { class: "small muted" }, fmtDate(weeks[offset + w].start)) : null)));
  const body = [];
  block.days.forEach((day, di) => {
    body.push(h("tr", { class: "dayrow" }, h("td", { colspan: block.weeks + 1 }, `${WEEKDAYS[day.weekday]} · ${day.title}${day.kind !== "training" ? ` (${day.kind})` : ""}`)));
    day.slots.forEach((slot, si) => {
      body.push(h("tr", {}, h("td", { class: "name", title: exName(p, slot.exerciseId) }, exName(p, slot.exerciseId)),
        slot.cells.map((rx, w) => {
          const it = weeks[offset + w]?.days[di]?.items[si];
          const selected = ui.sel && ui.sel.slotId === slot.id && w >= Math.min(ui.sel.from, ui.sel.to) && w <= Math.max(ui.sel.from, ui.sel.to);
          return h("td", { class: `cell${rx ? "" : " empty"}`, "aria-selected": String(!!selected), tabindex: "0",
            title: it?.explain || "", onclick: (e) => selectCell(e, slot.id, bi, di, si, w),
            onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCell(e, slot.id, bi, di, si, w); } } },
            rx ? compact(rx) : "—", it?.kg != null ? h("span", { class: "kg" }, `${fmtKg(it.kg)} kg`) : it?.warning ? h("span", { class: "kg warn" }, "set max") : null);
        })));
    });
  });
  root.append(h("div", { class: "card" },
    h("h2", {}, "Plan across weeks"),
    h("p", { class: "muted small" }, "Click a cell, shift-click another in the same row to select a range, then fill it."),
    h("div", { class: "grid-wrap" }, h("table", { class: "grid" }, h("thead", {}, head), h("tbody", {}, body))),
    ui.sel ? fillBar(p) : null));
  root.append(h("div", { class: "card" }, h("div", { id: "chart-pct" }), h("p", { class: "muted small" }, "Highest planned % of max per lift each week. Hover for values.")));
  root.append(h("div", { class: "card" }, h("h2", {}, "Weekly sets per muscle"), heatmap(p, weeks)));
  return root;
}

function compact(rx) {
  let s = `${rx.sets.min === rx.sets.max ? rx.sets.min : rx.sets.min + "-" + rx.sets.max}×${rx.reps ? (rx.reps.min === rx.reps.max ? rx.reps.min : rx.reps.min + "-" + rx.reps.max) : "?"}`;
  if (rx.pct != null) s += ` ${rx.pct}%`;
  if (rx.kg != null) s += ` ${rx.kg}kg`;
  if (rx.effort?.kind === "rpe") s += ` ${rx.effort.cap ? "≤" : "@"}${rx.effort.min}${rx.effort.max !== rx.effort.min ? "-" + rx.effort.max : ""}`;
  if (rx.effort?.kind === "rir") s += ` r${rx.effort.value}`;
  return s;
}

function selectCell(e, slotId, bi, di, si, w) {
  if (e.shiftKey && ui.sel && ui.sel.slotId === slotId) ui.sel.to = w;
  else ui.sel = { slotId, bi, di, si, from: w, to: w };
  render();
}

function fillBar(p) {
  const { bi, di, si } = ui.sel;
  const slot = p.blocks[bi].days[di].slots[si];
  const lo = Math.min(ui.sel.from, ui.sel.to), hi = Math.max(ui.sel.from, ui.sel.to);
  const name = exName(p, slot.exerciseId);
  const range = lo === hi ? `W${lo + 1}` : `W${lo + 1}–${hi + 1}`;
  const field = h("select", { "aria-label": "Field" }, [["pct", "% of max"], ["sets", "Sets"], ["reps", "Reps"], ["rpe", "RPE"], ["rir", "RIR"]].map(([v, l]) => h("option", { value: v }, l)));
  const list = h("input", { placeholder: lo === hi ? "e.g. 75" : "e.g. 72.5, 75, 80, 70", style: "width:220px" });
  const start = h("input", { class: "num", placeholder: "start", type: "number", step: "any" });
  const step = h("input", { class: "num", placeholder: "+ per week", type: "number", step: "any" });
  const text = h("input", { value: formatRx(slot.cells[lo]), spellcheck: "false", style: "font-family:ui-monospace,monospace;width:240px" });
  const err = h("span", { class: "err" });
  const n = hi - lo + 1;
  const applyValues = (vals, how) => {
    const f = field.value;
    const missing = [];
    S.commit(`${name} ${range}: ${f} ${how}`, (d) => {
      const s = d.blocks[bi].days[di].slots[si];
      for (let i = 0; i < n; i++) {
        const w = lo + i; const v = vals[Math.min(i, vals.length - 1)];
        if (!s.cells[w]) { missing.push(w + 1); continue; }
        const c = s.cells[w];
        if (f === "pct") { c.pct = v; c.kg = null; }
        if (f === "sets") c.sets = { min: v, max: v };
        if (f === "reps") c.reps = { min: v, max: c.reps && c.reps.max > v ? c.reps.max : v };
        if (f === "rpe") c.effort = { kind: "rpe", min: v, max: v, cap: c.effort?.kind === "rpe" ? c.effort.cap : true };
        if (f === "rir") c.effort = { kind: "rir", value: v };
      }
    }).then(() => { if (missing.length) toast(`Skipped empty week(s) ${missing.join(", ")} — give them a prescription first`); });
  };
  return h("div", { class: "card", style: "margin:12px 0 0;background:var(--surface-0)" },
    h("h3", {}, `Fill ${name} · ${range}`),
    h("div", { class: "row end" },
      h("label", { class: "f" }, "Set the whole prescription", text),
      h("button", { class: "btn primary", onclick: () => {
        const r = parseRx(text.value); if (!r.ok) { err.textContent = r.error; return; }
        S.commit(`${name} ${range}: → ${formatRx(r.rx) || "—"}`, (d) => { const s = d.blocks[bi].days[di].slots[si]; for (let w = lo; w <= hi; w++) s.cells[w] = r.rx ? structuredClone(r.rx) : null; });
      } }, "Apply to range")),
    h("div", { class: "row end", style: "margin-top:10px" },
      h("label", { class: "f" }, "Or change one field", field),
      h("label", { class: "f" }, "List (one per week)", list),
      h("button", { class: "btn", onclick: () => {
        // "72.5, 75, 80" is a list; "72,5" (no space after the comma) is a Swiss decimal
        const toks = list.value.trim().split(/\s*[;/]\s*|,(?=\s)|\s+/).map((x) => x.replace(/,$/, "")).filter(Boolean);
        const vals = toks.map((x) => Number(x.replace(",", ".")));
        const bad = toks.filter((_, i) => Number.isNaN(vals[i]));
        if (!toks.length || bad.length) { err.textContent = bad.length ? `Not a number: ${bad.join(" ")}. Separate values with ", " or spaces.` : "Enter at least one number."; return; }
        applyValues(vals, `→ ${vals.join(" / ")}`);
      } }, "Fill list"),
      h("label", { class: "f" }, "Start", start), h("label", { class: "f" }, "Step", step),
      h("button", { class: "btn", onclick: () => {
        const a = Number(start.value), b = Number(step.value || 0);
        if (Number.isNaN(a) || start.value === "") { err.textContent = "Enter a start value."; return; }
        applyValues([...Array(n).keys()].map((i) => Math.round((a + b * i) * 100) / 100), `from ${a}, ${b >= 0 ? "+" : ""}${b}/week`);
      } }, "Fill steps"),
      h("button", { class: "btn ghost", onclick: () => { ui.sel = null; render(); } }, "Done")),
    err);
}

function heatmap(p, weeks) {
  const tallies = setsPerMuscle(p, weeks);
  const muscles = MUSCLES.filter((m) => tallies.some((t) => t[m]));
  if (!muscles.length) return h("p", { class: "muted small" }, "Tag exercises with muscles in Lifts & maxes to see weekly sets per muscle.");
  const max = Math.max(...tallies.flatMap((t) => Object.values(t)), 1);
  const shade = (v) => { if (!v) return ""; const k = Math.min(6, Math.max(1, Math.ceil((v / max) * 6))); return `background:var(--seq-${k});color:${k >= 4 ? "#fff" : "var(--text-primary)"}`; };
  return h("div", { class: "grid-wrap" }, h("table", { class: "grid heat" },
    h("thead", {}, h("tr", {}, h("th", {}, "Muscle"), weeks.map((wk) => h("th", {}, `W${wk.n}`)))),
    h("tbody", {}, muscles.map((m) => h("tr", {}, h("td", { class: "name" }, m), tallies.map((t) => h("td", { style: shade(t[m]) }, t[m] || "")))))));
}

function drawPlanCharts(p) {
  const host = $("#chart-pct"); if (!host) return;
  const weeks = materialise(p);
  const tops = topPctPerLift(p, weeks);
  const lifts = p.lifts.filter((l) => tops.some((t) => t[l.id])).slice(0, 4);
  if (!lifts.length) { host.replaceChildren(h("p", { class: "muted small" }, "Add % of max prescriptions to see intensity across the program.")); return; }
  const all = tops.flatMap((t) => lifts.map((l) => t[l.id]).filter(Boolean));
  lineChart(host, {
    title: "Top-set intensity (% of max)", unit: "%",
    labels: weeks.map((w) => `W${w.n}`),
    yMin: Math.max(0, Math.floor((Math.min(...all) - 5) / 5) * 5), yMax: Math.min(110, Math.ceil((Math.max(...all) + 2) / 5) * 5),
    series: lifts.map((l, i) => ({ name: l.name, color: getComputedStyle(document.body).getPropertyValue(`--s${i + 1}`).trim(), values: tops.map((t) => t[l.id] ?? null) })),
    tip: (i) => `W${weeks[i].n} · ${weeks[i].block.name} · ${weeks[i].block.phase}`,
  });
}

// ---------- LIFTS & MAXES ----------
function viewLifts(p) {
  const root = h("div", {});
  root.append(h("div", { class: "card" }, h("h2", {}, "Settings"),
    h("div", { class: "row end" },
      h("label", { class: "f" }, "Round loads to (kg)", h("input", { class: "num", type: "number", step: "0.25", min: "0.25", value: p.rounding,
        onchange: (e) => { const v = Number(e.target.value); if (v > 0) S.commit(`Rounding → ${v} kg`, (d) => { d.rounding = v; }); } })),
      h("label", { class: "f" }, "Program start", h("input", { type: "date", value: p.startDate || "", onchange: (e) => S.commit(`Start date → ${e.target.value || "none"}`, (d) => { d.startDate = e.target.value || null; }) })),
      h("label", { class: "f" }, "Meet date (optional)", h("input", { type: "date", value: p.meetDate || "", onchange: (e) => S.commit(`Meet date → ${e.target.value || "none"}`, (d) => { d.meetDate = e.target.value || null; }) }))),
    h("p", { class: "muted small" }, p.meetDate ? "With a meet date, all dates count back from the day marked “Meet day” (or the last week)." : "Set a start date, or a meet date to plan backwards from it.")));

  // lifts & maxes
  const lifts = h("div", { class: "card" }, h("h2", {}, "Lifts and maxes"),
    h("p", { class: "muted small" }, "Exercises prescribed as % of max use these. Adding a new max updates every future load; past entries stay in the history."));
  p.lifts.forEach((l) => lifts.append(liftRow(p, l)));
  const newLift = h("input", { placeholder: "New lift, e.g. Overhead press" });
  lifts.append(h("div", { class: "row", style: "margin-top:10px" }, newLift, h("button", { class: "btn", onclick: () => {
    const name = newLift.value.trim(); if (!name) return;
    S.commit(`Added lift ${name}`, (d) => { const id = uid(); d.lifts.push({ id, name }); d.exercises.push({ id: uid(), name, liftId: id, category: "main", muscles: [] }); });
  } }, "+ Add lift")));
  root.append(lifts);

  // exercises
  const ex = h("div", { class: "card" }, h("h2", {}, "Exercises"));
  const used = new Set(p.blocks.flatMap((b) => b.days.flatMap((d) => d.slots.map((s) => s.exerciseId))));
  const rows = [...p.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => {
    const i = p.exercises.indexOf(e);
    return h("tr", {},
      h("td", {}, h("input", { value: e.name, "aria-label": "Exercise name", onchange: (ev) => S.commit(`Renamed ${e.name} → ${ev.target.value}`, (d) => { d.exercises[i].name = ev.target.value; }) })),
      h("td", {}, h("select", { "aria-label": "Based on", onchange: (ev) => S.commit(`${e.name}: based on ${ev.target.selectedOptions[0].text}`, (d) => { d.exercises[i].liftId = ev.target.value || null; }) },
        h("option", { value: "" }, "—"), p.lifts.map((l) => h("option", { value: l.id, selected: l.id === e.liftId }, l.name)))),
      h("td", {}, h("details", {}, h("summary", {}, e.muscles?.length ? e.muscles.join(", ") : "add muscles"),
        h("div", { class: "musc" }, MUSCLES.map((m) => h("label", {}, h("input", { type: "checkbox", checked: e.muscles?.includes(m),
          onchange: (ev) => S.commit(`${e.name}: ${ev.target.checked ? "+" : "−"}${m}`, (d) => {
            const ms = new Set(d.exercises[i].muscles || []); ev.target.checked ? ms.add(m) : ms.delete(m); d.exercises[i].muscles = MUSCLES.filter((x) => ms.has(x));
          }) }), m))))),
      h("td", {}, h("button", { class: "btn ghost small", disabled: used.has(e.id), title: used.has(e.id) ? "Used in the program" : "Delete",
        onclick: () => S.commit(`Deleted exercise ${e.name}`, (d) => { d.exercises.splice(i, 1); }) }, "Delete")));
  });
  ex.append(h("div", { style: "overflow-x:auto" }, h("table", { class: "plain" }, h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "% based on"), h("th", {}, "Muscles"), h("th", {}))), h("tbody", {}, rows))));
  root.append(ex);
  return root;
}

function liftRow(p, l) {
  const cur = currentMax(p, l.id);
  const history = p.maxes.filter((m) => m.liftId === l.id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const val = h("input", { class: "num", type: "number", step: "0.5", min: "0", placeholder: "kg", "aria-label": `New ${l.name} max` });
  const date = h("input", { type: "date", value: isoDate(new Date()), "aria-label": "Date" });
  const msg = h("div", {});
  const pending = ui.pendingMax[l.id];
  const save = (force) => {
    const kg = Number(val.value);
    const chk = checkMaxChange(cur?.kg, kg);
    if (chk.level === "confirm" && !force) {
      ui.pendingMax[l.id] = { kg, date: date.value };
      msg.replaceChildren(h("span", { class: "err" }, chk.message), " ",
        h("button", { class: "btn small", onclick: () => save(true) }, "Save anyway"));
      return;
    }
    delete ui.pendingMax[l.id];
    S.commit(`${l.name} max ${cur ? fmtKg(cur.kg) + " → " : ""}${fmtKg(kg)} kg`, (d) => {
      d.maxes.push({ id: uid(), liftId: l.id, kg, date: date.value || isoDate(new Date()), source: "manual" });
    }).then(() => toast(chk.level === "warn" ? `Saved. ${chk.message}` : `${l.name} max saved — loads updated`));
  };
  if (pending) { val.value = pending.kg; date.value = pending.date; }
  val.addEventListener("keydown", (e) => { if (e.key === "Enter") save(false); });
  return h("div", { style: "border-top:1px solid var(--grid);padding:10px 0" },
    h("div", { class: "row end" },
      h("label", { class: "f", style: "flex:1 1 160px" }, "Lift", h("input", { value: l.name, onchange: (e) => S.commit(`Renamed lift → ${e.target.value}`, (d) => { d.lifts.find((x) => x.id === l.id).name = e.target.value; }) })),
      h("div", { style: "min-width:110px" }, h("div", { class: "muted small" }, "Current max"), h("b", { style: "font-size:20px" }, cur ? `${fmtKg(cur.kg)} kg` : "—")),
      h("label", { class: "f" }, "New max (kg)", val), h("label", { class: "f" }, "Date", date),
      h("button", { class: "btn primary", onclick: () => save(false) }, "Save max")),
    msg,
    history.length ? h("details", {}, h("summary", {}, `History (${history.length})`),
      h("table", { class: "plain" }, h("tbody", {}, history.map((m) => h("tr", {},
        h("td", {}, m.date || "—"), h("td", { class: "num" }, `${fmtKg(m.kg)} kg`), h("td", { class: "muted" }, m.source),
        h("td", {}, h("button", { class: "btn ghost small", onclick: () => S.commit(`Removed ${l.name} max ${fmtKg(m.kg)} (${m.date})`, (d) => { d.maxes = d.maxes.filter((x) => x.id !== m.id); }) }, "Remove"))))))) : null);
}

// ---------- DATA ----------
function viewData(p) {
  const root = h("div", {});
  const persisted = h("span", { class: "muted" }, "checking…");
  isPersisted().then((ok) => { persisted.textContent = ok ? "Protected: the browser won't clear it automatically." : "Not protected yet: the browser may clear it if space runs low. Install the app or tap Protect."; });
  root.append(h("div", { class: "card" }, h("h2", {}, "Your data stays on this device"),
    h("p", { class: "muted small" }, "LiftLog has no accounts and no servers. Your program lives in this browser's storage. Back it up by exporting a file."),
    h("div", { class: "row" }, persisted, h("button", { class: "btn", onclick: async () => { const ok = await requestPersistence(); toast(ok ? "Storage protected" : "The browser declined — installing the app usually helps"); render(); } }, "Protect storage")),
    h("div", { class: "row", style: "margin-top:10px" },
      h("button", { class: "btn primary", onclick: () => {
        const blob = new Blob([S.exportJSON()], { type: "application/json" });
        const a = h("a", { href: URL.createObjectURL(blob), download: `liftlog-backup-${isoDate(new Date())}.json` }); a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast("Backup downloaded");
      } }, "Export backup"),
      h("label", { class: "btn" }, "Import backup…", h("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { await S.importJSON(await f.text()); toast("Backup imported — Undo restores what you had"); }
        catch (err) { toast(err.message); }
        e.target.value = "";
      } })))));
  root.append(h("div", { class: "card" }, h("h2", {}, "Start a new program"),
    h("p", { class: "muted small" }, "Your current program is kept as a snapshot and Undo brings it back."),
    h("div", { class: "row" },
      h("button", { class: "btn", onclick: () => S.replaceProgram("Loaded starter program", starterProgram()).then(() => { ui.g = 0; ui.tab = "week"; render(); }) }, "Starter: 4-week strength block"),
      h("button", { class: "btn", onclick: () => S.replaceProgram("Started empty program", emptyProgram()).then(() => { ui.g = 0; ui.tab = "week"; render(); }) }, "Empty program"))));
  if (!S.storageAvailable()) root.append(h("div", { class: "card" }, h("h2", {}, "Storage problem"),
    h("p", {}, "Changes are not being saved. If your saved data couldn't be read, it was kept untouched. You can import a backup above, or start fresh (the unreadable data stays kept)."),
    h("button", { class: "btn danger", onclick: () => S.startFresh(starterProgram).then(() => { banner(""); toast("Started fresh"); render(); }) }, "Start fresh")));
  const log = h("div", { class: "card" }, h("h2", {}, "Change log"), h("p", { class: "muted small" }, "Loading…"));
  listChanges(100).then((items) => {
    log.replaceChildren(h("h2", {}, "Change log"), items.length
      ? h("table", { class: "plain" }, h("tbody", {}, items.map((c) => h("tr", {}, h("td", { class: "muted", style: "white-space:nowrap" }, new Date(c.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })), h("td", {}, c.label)))))
      : h("p", { class: "muted small" }, "No changes yet."));
  }).catch(() => log.replaceChildren(h("h2", {}, "Change log"), h("p", { class: "muted small" }, "Unavailable while storage is off.")));
  root.append(log);
  root.append(h("p", { class: "muted small" }, "LiftLog is open source. It does not calculate or plan medication or substance doses."));
  return root;
}

// ---------- boot ----------
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => { ui.tab = b.dataset.tab; render(); $("#app").focus({ preventScroll: true }); }));
$("#undo").addEventListener("click", async () => { const l = await S.undoLast(); if (l) toast(`Undid: ${l}`); });
$("#redo").addEventListener("click", async () => { const l = await S.redoLast(); if (l) toast(`Redid: ${l}`); });
document.addEventListener("keydown", async (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (typing || !(e.ctrlKey || e.metaKey)) return;
  if (e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); const l = await S.undoLast(); if (l) toast(`Undid: ${l}`); }
  if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") { e.preventDefault(); const l = await S.redoLast(); if (l) toast(`Redid: ${l}`); }
});
S.subscribe((info) => { if (info.error) banner(info.error); render(); });

const result = await S.load(starterProgram);
if (result.error) banner(result.error);
// jump to the current week if the program is dated
{
  const p = S.getProgram(); const start = programStart(p);
  if (start) { const g = Math.floor((parseDate(isoDate(new Date())) - start) / (7 * 864e5)); if (g >= 0 && g < weekMap(p).length) ui.g = g; }
}
render();
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
