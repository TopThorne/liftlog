import * as S from "../store/state.js";
import { requestPersistence, isPersisted, listChanges, listSnapshots, kvGet, kvSet } from "../store/db.js";
import { materialise, currentMax, checkMaxChange, programStart, isoDate, parseDate, addDays, uid,
  newBlock, newDay, newSlot, emptyProgram, PHASES, MUSCLES, setsPerMuscle, topPctPerLift } from "../engine/program.js";
import { parseRx, formatRx, describeRx } from "../engine/rx.js";
import { propagate, parseFillList, setField, deloadRx, dayInWeek } from "../engine/edit.js";
import { fmtKg } from "../engine/load.js";
import { starterProgram, hypertrophyStarter } from "../engine/starter.js";
import { LIBRARY, addFromLibrary } from "../engine/library.js";
import { lineChart } from "./chart.js";

// ---------- tiny DOM helper (text is always set as text, never as HTML) ----------
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (["value", "checked", "disabled", "selected", "hidden", "open"].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}
const $ = (s) => document.querySelector(s);
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PHASE_SLOT = { Accumulation: 1, Hypertrophy: 3, Intensification: 2, Strength: 8, Peak: 6, Deload: 4, Maintenance: 5, Taper: 7, Other: 0 };
const SCOPES = [["week", "This week"], ["rest", "Rest of block"], ["all", "Whole block"]];
const FILL_FIELDS = [["pct", "% of max"], ["sets", "Sets"], ["reps", "Reps"], ["rpe", "RPE"], ["rir", "RIR"]];
const fmtDate = (d) => d ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : "";
const fmtShort = (d) => d ? d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";

const ui = { tab: "week", g: 0, scope: "week", sel: null, addSlotFor: null, swapFor: null, pendingMax: {}, focusKey: null,
  planBlock: 0, fillField: "pct", openMuscles: null, blockOpen: false, confirm: null, importPreview: null, introDismissed: true };

// ---------- feedback ----------
function toast(msg, { undo = false } = {}) {
  const t = $("#toast");
  const depth = S.undoDepth();   // this Undo only undoes the change it was shown for
  const kids = [h("span", {}, msg)];
  if (undo) kids.push(h("button", { class: "toast-btn", onclick: async () => {
    if (S.undoDepth() !== depth) { toast("That change was followed by others — use ↶ at the top to undo step by step"); return; }
    const l = await S.undoLast(); if (l) toast(`Undid: ${l}`);
  } }, "Undo"));
  t.replaceChildren(...kids);
  t.classList.toggle("actionable", undo);
  t.classList.add("on"); clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("on", "actionable"), undo ? 7000 : 3000);
}
function banner(msg) { const b = $("#banner"); b.hidden = !msg; b.textContent = msg || ""; }
const go = (tab, focusKey) => { ui.tab = tab; ui.focusKey = focusKey ?? null; render(); };

function weekMap(p) { const out = []; p.blocks.forEach((b, bi) => { for (let w = 0; w < b.weeks; w++) out.push({ bi, w }); }); return out; }
const exName = (p, id) => p.exercises.find((e) => e.id === id)?.name ?? "Exercise";
const rangeLabel = (ws) => ws.length === 1 ? `W${ws[0] + 1}` : `W${ws[0] + 1}–${ws[ws.length - 1] + 1}`;

// ---------- render, keeping focus where it was ----------
function render() {
  const keep = ui.focusKey ?? document.activeElement?.dataset?.key ?? null;
  ui.focusKey = null;
  const p = S.getProgram();
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === ui.tab)));
  $("#undo").disabled = !S.canUndo(); $("#redo").disabled = !S.canRedo();
  const map = weekMap(p);
  if (ui.g >= map.length) ui.g = Math.max(0, map.length - 1);
  const view = { week: viewWeek, plan: viewPlan, lifts: viewLifts, data: viewData }[ui.tab];
  const main = $("#app");
  try { main.replaceChildren(view(p, map)); }
  catch (err) {
    console.error(err);
    banner("Part of this program can't be shown. Your data is unchanged — use Undo, or Data → Snapshots to restore an earlier version.");
    if (ui.tab !== "data") { ui.tab = "data"; return render(); }
    main.replaceChildren(h("p", {}, "Data view failed too: ", String(err.message)));
  }
  if (keep) {
    const el = main.querySelector(`[data-key="${CSS.escape(keep)}"]`);
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); }
  }
  if (ui.tab === "plan") drawPlanCharts(p);
  if (ui.scrollFill) { ui.scrollFill = false; main.querySelector(".fill")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
}

// ---------- header: name, dates, timeline ----------
function programHeader(p, map) {
  const weeks = materialise(p);
  const today = isoDate(new Date());
  const start = programStart(p);
  const rail = h("div", { class: "rail", role: "group", "aria-label": "Weeks" },
    map.map((m, g) => {
      const b = p.blocks[m.bi]; const wk = weeks[g];
      const isToday = wk.start && today >= isoDate(wk.start) && today <= isoDate(addDays(wk.start, 6));
      const deload = wk.days.some((d) => d.items.some((it) => it.rx?.tags?.includes("deload")));
      const meet = wk.days.some((d) => d.active && d.day.kind === "meet");
      return h("button", {
        style: `--phase:var(--s${PHASE_SLOT[b.phase] ?? 0})`, "data-key": `rail-${g}`,
        class: [isToday && "today", deload && "deload"].filter(Boolean).join(" ") || null,
        "aria-current": g === ui.g ? "true" : null,
        "aria-label": `Week ${g + 1}, ${b.name} week ${m.w + 1}, ${b.phase}${deload ? ", deload" : ""}${meet ? ", meet" : ""}${isToday ? ", this week" : ""}`,
        title: `${b.name} · week ${m.w + 1} · ${b.phase}${wk.start ? " · " + fmtDate(wk.start) : ""}`,
        onclick: () => { ui.g = g; ui.sel = null; if (ui.tab === "plan") ui.planBlock = m.bi; render(); },
      }, `${g + 1}`, meet ? h("span", { class: "flag-mini", "aria-hidden": "true" }, "⚑") : null);
    }));
  const phases = [...new Set(p.blocks.map((b) => b.phase))];
  let countdown = null;
  if (p.meetDate) {
    const days = Math.round((parseDate(p.meetDate) - parseDate(today)) / 864e5);
    countdown = h("span", { class: "chip" }, days > 0 ? `Meet in ${days} days` : days === 0 ? "Meet today" : `Meet was ${-days} days ago`);
  }
  const startNote = p.meetDate && start ? `Week 1 starts ${fmtDate(start)} (counted back from the meet)`
    : start ? `Week 1 starts ${fmtDate(start)}` : "Set a start or meet date to see dates";
  const past = start && map.length && isoDate(addDays(start, map.length * 7)) < today;
  return h("div", { class: "card" },
    h("div", { class: "row" },
      h("input", { value: p.name, "aria-label": "Program name", "data-key": "pname", class: "pname",
        onchange: (e) => S.commit(`Renamed program to “${e.target.value}”`, (d) => { d.name = e.target.value; }) }),
      countdown),
    h("details", { class: "dates-d", open: !!ui.datesOpen, ontoggle: (e) => { ui.datesOpen = e.target.open; } },
      h("summary", { "data-key": "dates-summary", class: past ? "warn" : "muted small" }, past ? `${startNote} — the whole plan is in the past` : startNote, h("span", { class: "muted small" }, "\u00a0· edit dates")),
    h("div", { class: "row dates" },
      h("label", { class: "f" }, "Start date", h("input", { type: "date", value: p.startDate || "", "data-key": "startdate", disabled: !!p.meetDate,
        title: p.meetDate ? "Counted back from the meet date" : null,
        onchange: (e) => S.commit(`Start date → ${e.target.value || "none"}`, (d) => { d.startDate = e.target.value || null; }) })),
      h("label", { class: "f" }, "Meet date (optional)", h("input", { type: "date", value: p.meetDate || "", "data-key": "meetdate",
        onchange: (e) => S.commit(`Meet date → ${e.target.value || "none"}`, (d) => { d.meetDate = e.target.value || null; }) })))),
    map.length ? rail : h("p", { class: "muted" }, "No blocks yet. Add one below."),
    h("div", { class: "legend" }, phases.map((ph) => h("span", {}, h("span", { class: "sw", style: `background:var(--s${PHASE_SLOT[ph] ?? 0})` }), " ", ph)),
      h("span", {}, "⚑ meet"), h("span", {}, h("span", { class: "sw dl" }), " deload")));
}

function scopeControl(block, w) {
  const ws = scopeWeeks(block, w);
  return h("div", { class: "row small scope" }, h("span", { class: "muted", id: "scope-lbl" }, "Edits apply to"),
    h("div", { class: "seg", role: "group", "aria-labelledby": "scope-lbl" },
      SCOPES.map(([k, label]) => h("button", { "aria-pressed": String(ui.scope === k), "data-key": `scope-${k}`, onclick: () => { ui.scope = k; render(); } }, label))),
    h("span", { class: "muted small" }, ui.scope === "week" ? `week ${w + 1} of ${block.name} only` : `${block.name} weeks ${ws[0] + 1}–${ws.at(-1) + 1} · numbers change by the same amount, a deload stays lighter`));
}
function scopeWeeks(block, w) {
  if (ui.scope === "week") return [w];
  if (ui.scope === "rest") return [...Array(block.weeks).keys()].filter((i) => i >= w);
  return [...Array(block.weeks).keys()];
}

function introCard(p) {
  if (ui.introDismissed) return null;
  const dismiss = () => { ui.introDismissed = true; kvSet("introDismissed", true).catch(() => {}); };
  return h("div", { class: "card intro" },
    h("h2", {}, "How LiftLog works"),
    h("ol", {},
      h("li", {}, "Write each exercise as a short prescription: ", h("code", {}, "4x5 @75% rpe<=8"), " for strength or ", h("code", {}, "3x8-12 rir2"), " for hypertrophy. It's checked as you type."),
      h("li", {}, "Enter your maxes once. Every % load is calculated for you and updates when your max changes."),
      h("li", {}, "Use ", h("b", {}, "Plan"), " to see an exercise across all weeks and fill progressions in one go.")),
    h("div", { class: "row" },
      h("button", { class: "btn primary", "data-key": "intro-max", onclick: () => { dismiss(); go("lifts", `max-${p.lifts[0]?.id}`); } }, "Set my maxes"),
      h("button", { class: "btn", "data-key": "intro-new", onclick: () => { dismiss(); go("data", "new-hyp"); } }, "Strength or hypertrophy starter"),
      h("button", { class: "btn ghost", "data-key": "intro-ok", onclick: () => { dismiss(); render(); } }, "Got it")),
    h("p", { class: "muted small" }, "Everything stays on this device. No account, no tracking."));
}

// ---------- WEEK view ----------
function viewWeek(p, map) {
  const root = h("div", {}, introCard(p), programHeader(p, map));
  if (!map.length) { root.append(blockBar(p, null)); return root; }
  const { bi, w } = map[ui.g];
  const block = p.blocks[bi];
  const wk = materialise(p)[ui.g];
  root.append(blockBar(p, bi, w));
  root.append(h("div", { class: "weekhead" },
    h("h2", {}, `Week ${ui.g + 1}`, h("span", { class: "muted" }, ` · ${block.name} week ${w + 1}/${block.weeks} · ${block.phase}${wk.start ? " · " + fmtShort(wk.start) : ""}`)),
    scopeControl(block, w)));
  block.days.forEach((day, di) => root.append(dayCard(p, bi, w, day, di, wk.days[di])));
  root.append(h("div", { class: "row" },
    h("button", { class: "btn", "data-key": "add-day", onclick: () => addDay(bi) }, "+ Add day"),
    h("button", { class: "btn", "data-key": "deload-week", onclick: () => makeDeload(bi, w) }, `Make week ${ui.g + 1} a deload`)));
  return root;
}

function addDay(bi) {
  const block = S.getProgram().blocks[bi];
  const used = new Set(block.days.map((x) => x.weekday));
  const last = block.days.length ? Math.max(...block.days.map((x) => x.weekday)) : -1;
  const wd = [...Array(7).keys()].map((i) => (last + 1 + i) % 7).find((x) => !used.has(x)) ?? 0;
  const day = newDay(`Day ${block.days.length + 1}`, wd);
  S.commit(`${block.name}: added ${day.title} (${WEEKDAYS[wd]})`, (d) => {
    d.blocks[bi].days.push(day); d.blocks[bi].days.sort((a, b) => a.weekday - b.weekday);
  }).then(() => { ui.focusKey = `dtitle-${day.id}`; render(); toast(`Added ${day.title} on ${WEEKDAYS[wd]} — name it`, { undo: true }); });
}

function makeDeload(bi, w) {
  const block = S.getProgram().blocks[bi];
  let n = 0;
  S.commit(`${block.name} W${w + 1}: made a deload (sets −40%, load −10%, easier effort)`, (d) => {
    d.blocks[bi].days.forEach((day) => day.slots.forEach((s) => { if (s.cells[w] && !s.cells[w].tags.includes("deload")) { s.cells[w] = deloadRx(s.cells[w], d.rounding); n++; } }));
  }).then((changed) => toast(changed ? `Week ${ui.g + 1}: ${n} exercises deloaded` : "This week is already a deload", { undo: changed }));
}

function blockBar(p, bi) {
  const block = bi != null ? p.blocks[bi] : null;
  const addBlock = () => {
    const prev = S.getProgram().blocks.at(-1);
    S.commit(prev ? `Added a block (days copied from ${prev.name}'s last week)` : "Added a block", (d) => {
      const last = d.blocks.at(-1);
      const nb = newBlock(`Block ${d.blocks.length + 1}`, last ? last.phase : "Accumulation", 4);
      if (last) nb.days = last.days.filter((day) => day.kind !== "meet").map((day) => ({ ...structuredClone(day), id: uid(), weeks: null,
        slots: day.slots.map((s) => ({ ...newSlot(s.exerciseId, 4), cells: Array.from({ length: 4 }, () => structuredClone(s.cells.at(-1) ?? null)) })) }));
      d.blocks.push(nb);
    }).then(() => { const m = weekMap(S.getProgram()); ui.g = m.length - 4; ui.blockOpen = true; ui.focusKey = "bname"; render(); toast(prev ? `Block added with ${prev.name}'s days — rename it and set its phase` : "Block added", { undo: true }); });
  };
  if (!block) return h("div", { class: "card row" }, h("button", { class: "btn primary", "data-key": "add-block", onclick: addBlock }, "+ Add block"));
  return h("details", { class: "card blockbar", open: ui.blockOpen, ontoggle: (e) => { ui.blockOpen = e.target.open; } },
    h("summary", { "data-key": "block-summary" }, h("span", { class: "sw", style: `background:var(--s${PHASE_SLOT[block.phase] ?? 0})` }),
      ` ${block.name} · ${block.phase} · ${block.weeks} weeks `, h("span", { class: "muted small" }, "— edit block")),
    h("div", { class: "row end" },
      h("label", { class: "f" }, "Block name", h("input", { value: block.name, "data-key": "bname", onchange: (e) => S.commit(`Renamed ${block.name} → “${e.target.value}”`, (d) => { d.blocks[bi].name = e.target.value; }) })),
      h("label", { class: "f" }, "Phase", h("select", { "data-key": "bphase", onchange: (e) => S.commit(`${block.name}: phase → ${e.target.value}`, (d) => { d.blocks[bi].phase = e.target.value; }) },
        PHASES.map((ph) => h("option", { value: ph, selected: ph === block.phase }, ph)))),
      h("div", { class: "f" }, h("span", { id: "weeks-lbl" }, "Weeks"), h("div", { class: "row", role: "group", "aria-labelledby": "weeks-lbl" },
        h("button", { class: "btn icon", "aria-label": "Fewer weeks", "data-key": "bweeks-", disabled: block.weeks <= 1, onclick: () => setWeeks(bi, block.weeks - 1) }, "−"),
        h("b", { style: "min-width:22px;text-align:center", "aria-live": "polite" }, block.weeks),
        h("button", { class: "btn icon", "aria-label": "More weeks", "data-key": "bweeks+", disabled: block.weeks >= 16, onclick: () => setWeeks(bi, block.weeks + 1) }, "+")))),
    h("div", { class: "row", style: "margin-top:10px" },
      h("button", { class: "btn", "data-key": "dup-block", onclick: () => S.commit(`Duplicated ${block.name}`, (d) => {
        const c = structuredClone(d.blocks[bi]); c.id = uid(); c.name = `${block.name} (copy)`;
        c.days.forEach((day) => { day.id = uid(); day.slots.forEach((s) => { s.id = uid(); }); });
        d.blocks.splice(bi + 1, 0, c);
      }).then(() => { ui.g = weekMap(S.getProgram()).findIndex((m) => m.bi === bi + 1); ui.focusKey = "bname"; render(); toast(`Now editing ${block.name} (copy)`, { undo: true }); }) }, "Duplicate block"),
      h("button", { class: "btn", "data-key": "add-block", onclick: addBlock }, "+ Add block"),
      ui.confirm === `delblock-${block.id}`
        ? h("span", { class: "row" }, h("span", { class: "err" }, `Delete ${block.name} and its ${block.weeks} weeks?`),
          h("button", { class: "btn danger", "data-key": "delblock-yes", onclick: () => { ui.confirm = null; S.commit(`Deleted ${block.name}`, (d) => { d.blocks.splice(bi, 1); }).then(() => toast(`Deleted ${block.name}`, { undo: true })); } }, "Delete"),
          h("button", { class: "btn ghost", "data-key": "delblock-no", onclick: () => { ui.confirm = null; render(); } }, "Cancel"))
        : h("button", { class: "btn danger", "data-key": "delblock", onclick: () => { ui.confirm = `delblock-${block.id}`; ui.focusKey = "delblock-no"; render(); } }, "Delete block…")));
}

function setWeeks(bi, n) {
  const block = S.getProgram().blocks[bi];
  S.commit(`${block.name}: ${block.weeks} → ${n} weeks`, (d) => {
    const b = d.blocks[bi];
    b.days.forEach((day) => {
      day.slots.forEach((s) => { while (s.cells.length < n) s.cells.push(structuredClone(s.cells.at(-1) ?? null)); s.cells.length = n; });
      if (day.kind === "meet") day.weeks = [n - 1];
      else if (Array.isArray(day.weeks)) { day.weeks = day.weeks.filter((x) => x < n); if (!day.weeks.length) day.weeks = null; }
    });
    b.weeks = n;
  });
}

function dayCard(p, bi, w, day, di, planned) {
  const block = p.blocks[bi];
  const weeksSel = h("select", { "aria-label": `${day.title}: which weeks`, "data-key": `dwk-${day.id}`,
    onchange: (e) => S.commit(`${block.name} · ${day.title}: ${e.target.value === "all" ? "every week" : "only week " + (+e.target.value + 1)}`, (d) => {
      d.blocks[bi].days[di].weeks = e.target.value === "all" ? null : [+e.target.value]; }) },
    h("option", { value: "all", selected: !Array.isArray(day.weeks) }, "Every week"),
    [...Array(block.weeks).keys()].map((i) => h("option", { value: i, selected: Array.isArray(day.weeks) && day.weeks[0] === i }, `Only week ${i + 1}`)));
  const dayKindSel = h("select", { "aria-label": `${day.title}: day type`, "data-key": `dkind-${day.id}`, onchange: (e) => {
        const kind = e.target.value;
        S.commit(`${block.name} · ${day.title}: ${kind} day`, (d) => { const dd = d.blocks[bi].days[di]; dd.kind = kind; if (kind === "meet") dd.weeks = [d.blocks[bi].weeks - 1]; else if (day.kind === "meet") dd.weeks = null; })
          .then(() => { if (kind === "meet") toast(`Meet day: only in the last week of ${block.name}`); });
      } }, [["training", "Training"], ["rest", "Rest"], ["meet", "Meet day"]].map(([v, l]) => h("option", { value: v, selected: v === day.kind }, l)));
  const head = h("div", { class: "day-h" },
    h("input", { class: "title", value: day.title, "aria-label": "Day title", "data-key": `dtitle-${day.id}`,
      onchange: (e) => S.commit(`${block.name}: renamed ${day.title} → “${e.target.value}”`, (d) => { d.blocks[bi].days[di].title = e.target.value; }) }),
    h("div", { class: "row day-ctrls" },
      h("select", { "aria-label": `${day.title}: weekday`, "data-key": `dwd-${day.id}`, onchange: (e) => S.commit(`${block.name} · ${day.title}: moved to ${WEEKDAYS[+e.target.value]}`, (d) => {
        d.blocks[bi].days[di].weekday = +e.target.value; d.blocks[bi].days.sort((a, b) => a.weekday - b.weekday);
      }).then(() => toast(`${day.title} moved to ${WEEKDAYS[+e.target.value]}`)) }, WEEKDAYS.map((n, i) => h("option", { value: i, selected: i === day.weekday }, n))),

      planned.date ? h("span", { class: "muted small" }, fmtDate(planned.date)) : null,
      h("button", { class: "btn icon ghost", "aria-expanded": String(ui.dayOpts === day.id), "aria-label": `${day.title} options`, "data-key": `dopts-${day.id}`,
        onclick: () => { ui.dayOpts = ui.dayOpts === day.id ? null : day.id; render(); } }, "⋯")
    ),
    ui.dayOpts === day.id || ui.confirm === `delday-${day.id}` ? h("div", { class: "row day-ctrls day-opts-row" }, dayKindSel, weeksSel,
      ui.confirm === `delday-${day.id}`
        ? h("span", { class: "row" }, h("span", { class: "err" }, `Remove ${day.title} from all ${block.weeks} weeks?`),
          h("button", { class: "btn danger small", "data-key": `delday-yes-${day.id}`, onclick: () => { ui.confirm = null; S.commit(`${block.name}: removed ${day.title} (all weeks)`, (d) => { d.blocks[bi].days.splice(di, 1); }).then(() => { ui.focusKey = "add-day"; render(); toast(`Removed ${day.title} from all weeks`, { undo: true }); }); } }, "Remove"),
          h("button", { class: "btn ghost small", "data-key": `delday-no-${day.id}`, onclick: () => { ui.confirm = null; render(); } }, "Cancel"))
        : h("button", { class: "btn ghost small", "data-key": `delday-${day.id}`, onclick: () => { ui.confirm = `delday-${day.id}`; ui.focusKey = `delday-no-${day.id}`; render(); } }, "Remove day…")) : null);
  const card = h("section", { class: `day${planned.active ? "" : " inactive"}`, "aria-label": day.title }, head);
  if (!planned.active) { card.append(h("div", { class: "rest" }, `Not in this week (only week ${day.weeks.map((x) => x + 1).join(", ")} of ${block.name}).`)); return card; }
  if (day.kind === "rest") { card.append(h("div", { class: "rest" }, "Rest day")); return card; }
  if (day.kind === "meet") card.append(h("div", { class: "rest" }, "⚑ Meet day. With a meet date set, every date in the program counts back from this day."));
  day.slots.forEach((slot, si) => card.append(slotRow(p, bi, w, di, si, slot, planned.items[si], day)));
  if (ui.addSlotFor === day.id) card.append(addSlotForm(p, bi, di));
  else card.append(h("div", { class: "rest" }, h("button", { class: "btn", "data-key": `addex-${day.id}`, onclick: () => { ui.addSlotFor = day.id; ui.focusKey = "addform-ex"; render(); } }, "+ Add exercise")));
  return card;
}

function slotRow(p, bi, w, di, si, slot, item, day) {
  const block = p.blocks[bi];
  const key = `rx-${slot.id}-${w}`;
  const rx = slot.cells[w];
  const ex = item.ex;
  const lift = ex?.liftId ? p.lifts.find((l) => l.id === ex.liftId) : null;
  const msgId = `msg-${slot.id}`;
  const msg = h("div", { class: "desc", id: msgId }, rx ? describeRx(rx) : "Skipped this week — type a prescription to add it");
  const nextKey = () => { const s2 = day.slots[si + 1]; return s2 ? `rx-${s2.id}-${w}` : `addex-${day.id}`; };
  const input = h("input", { value: formatRx(rx), "data-key": key, placeholder: "e.g. 4x5 @75% rpe<=8", spellcheck: "false", autocomplete: "off",
    autocapitalize: "off", enterkeyhint: "next", "aria-describedby": msgId, class: "mono",
    "aria-label": `${ex?.name}, week ${w + 1} prescription`,
    oninput: (e) => {
      const r = parseRx(e.target.value);
      e.target.classList.toggle("invalid", !r.ok); e.target.setAttribute("aria-invalid", String(!r.ok));
      msg.className = r.ok ? "desc" : "err";
      msg.textContent = r.ok ? (r.rx ? describeRx(r.rx) : "Leave empty to skip this exercise this week") : `${r.error} Not saved yet — fix it, or press Esc to undo.`;
    },
    onkeydown: (e) => {
      if (e.key === "Enter") { e.preventDefault(); if (parseRx(e.target.value).ok) { ui.focusKey = nextKey(); e.target.blur(); } }
      if (e.key === "Escape") { e.target.value = formatRx(rx); e.target.dispatchEvent(new Event("input")); }
    },
    onchange: (e) => {
      const r = parseRx(e.target.value);
      if (!r.ok) { toast("Not saved: that prescription has an error"); return; }
      const ws = scopeWeeks(block, w);
      const before = ws.map((i) => formatRx(slot.cells[i]) || "—");
      const multi = ws.length > 1;
      S.commit(`${block.name} · ${ex?.name} ${rangeLabel(ws)}: ${multi && new Set(before).size > 1 ? "[" + before.join(" | ") + "]" : before[0]} → ${formatRx(r.rx) || "—"}${multi ? " (changed fields only)" : ""}`, (d) => {
        const s = d.blocks[bi].days[di].slots[si];
        ws.forEach((i) => {
          if (i === w) s.cells[i] = r.rx ? structuredClone(r.rx) : null;
          else if (s.cells[i] == null && rx != null) { /* weeks skipped on purpose stay skipped */ }
          else s.cells[i] = propagate(s.cells[i], rx, r.rx);
        });
      }).then((changed) => { if (changed && multi) toast(`Updated ${ex?.name} in ${rangeLabel(ws)}: numbers changed by the same amount, other fields kept`, { undo: true }); });
    } });
  let load;
  if (item.kg != null) load = h("div", { class: "load", title: item.explain }, h("b", {}, fmtKg(item.kg)), " kg",
    h("span", { class: `src ${item.source}` }, item.source === "pct" ? `ƒ ${rx.pct}% of ${lift?.name ?? "max"}` : "fixed kg"));
  else if (item.warning) {
    const fix = lift ? () => go("lifts", `max-${lift.id}`) : () => go("lifts", `exlift-${ex?.id}`);
    load = h("div", { class: "load" }, h("button", { class: "btn small warnbtn", "data-key": `fix-${slot.id}`, onclick: fix }, lift ? `Set ${lift.name} max` : "Link to a lift"));
  } else load = h("div", { class: "load" }, h("span", { class: "muted small" }, rx?.effort ? "by effort" : ""));
  const scopeTxt = { week: `week ${w + 1} only`, rest: `weeks ${w + 1}–${block.weeks}`, all: "all weeks" }[ui.scope];
  const row = h("div", { class: `slot${rx ? "" : " skipped"}` },
    h("div", { class: "ex" }, ex?.name ?? "?", lift ? h("div", { class: "muted small" }, `% of ${lift.name}`) : null),
    h("div", { class: "rx" }, input, msg),
    load,
    h("div", { class: "acts" },
      h("button", { class: "btn icon ghost", title: "Move up", "aria-label": `Move ${ex?.name} up`, "data-key": `up-${slot.id}`, disabled: si === 0, onclick: () => S.commit(`${block.name} · ${day.title}: moved ${ex?.name} up`, (d) => { const a = d.blocks[bi].days[di].slots; [a[si - 1], a[si]] = [a[si], a[si - 1]]; }) }, "↑"),
      h("button", { class: "btn icon ghost", title: `Swap exercise (${scopeTxt})`, "aria-label": `Swap ${ex?.name} (${scopeTxt})`, "aria-expanded": String(ui.swapFor === slot.id), "data-key": `swap-${slot.id}`, onclick: () => { ui.swapFor = ui.swapFor === slot.id ? null : slot.id; ui.focusKey = "swap-sel"; render(); } }, "⇄"),
      h("button", { class: "btn icon ghost", title: `Remove (${scopeTxt})`, "aria-label": `Remove ${ex?.name} (${scopeTxt})`, "data-key": `rm-${slot.id}`, onclick: () => removeSlot(bi, di, si, w, ex?.name, nextKey()) }, "×")));
  if (ui.swapFor === slot.id) row.append(swapForm(p, bi, di, si, w, ex));
  return row;
}

function removeSlot(bi, di, si, w, name, nextKey) {
  const block = S.getProgram().blocks[bi];
  const ws = scopeWeeks(block, w);
  const where = ws.length === block.weeks ? "all weeks" : rangeLabel(ws);
  S.commit(`${block.name} · ${block.days[di].title}: removed ${name} from ${where}`, (d) => {
    const s = d.blocks[bi].days[di].slots[si];
    ws.forEach((i) => { s.cells[i] = null; });
    if (s.cells.every((c) => c == null)) d.blocks[bi].days[di].slots.splice(si, 1);
  }).then(() => { ui.focusKey = nextKey; render(); toast(`Removed ${name} from ${where}`, { undo: true }); });
}

function exerciseOptions(p, { includeNew = true } = {}) {
  const have = new Set(p.exercises.map((e) => e.name.toLowerCase()));
  return [
    h("option", { value: "" }, "Choose exercise…"),
    h("optgroup", { label: "In this program" }, [...p.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => h("option", { value: `id:${e.id}` }, e.name))),
    h("optgroup", { label: "Library (muscles pre-tagged)" }, LIBRARY.filter((x) => !have.has(x.name.toLowerCase())).map((x) => h("option", { value: `lib:${x.name}` }, x.name))),
    includeNew ? h("option", { value: "new" }, "+ New exercise…") : null,
  ];
}
function resolveExercise(draft, value, newName, newLift) {
  if (value.startsWith("id:")) return value.slice(3);
  if (value.startsWith("lib:")) return addFromLibrary(draft, value.slice(4), uid);
  const existing = draft.exercises.find((e) => e.name.toLowerCase() === newName.toLowerCase());
  if (existing) return existing.id;
  const id = uid();
  draft.exercises.push({ id, name: newName, liftId: newLift || null, category: newLift ? "variation" : "accessory", muscles: [], secondary: [] });
  return id;
}
const pickedName = (p, v, newName) => v.startsWith("id:") ? exName(p, v.slice(3)) : v.startsWith("lib:") ? v.slice(4) : newName;

function addSlotForm(p, bi, di) {
  const block = p.blocks[bi];
  const sel = h("select", { "aria-label": "Exercise", "data-key": "addform-ex" }, exerciseOptions(p));
  const newName = h("input", { placeholder: "New exercise name", hidden: true, "aria-label": "New exercise name" });
  const newLift = h("select", { hidden: true, "aria-label": "Based on lift" }, h("option", { value: "" }, "Not based on a max"), p.lifts.map((l) => h("option", { value: l.id }, `% of ${l.name}`)));
  const rxIn = h("input", { placeholder: "3x8-10 rir2", spellcheck: "false", autocapitalize: "off", class: "mono", "aria-label": "Prescription for all weeks" });
  sel.addEventListener("change", () => { const n = sel.value === "new"; newName.hidden = newLift.hidden = !n; if (n) newName.focus(); else rxIn.focus(); });
  const err = h("span", { class: "err", role: "alert" });
  const add = () => {
    const r = parseRx(rxIn.value);
    if (!r.ok) { err.textContent = r.error; rxIn.focus(); return; }
    if (!sel.value || (sel.value === "new" && !newName.value.trim())) { err.textContent = "Choose or name an exercise."; sel.focus(); return; }
    const name = pickedName(p, sel.value, newName.value.trim());
    S.commit(`${block.name} · ${block.days[di].title}: added ${name} (all weeks)`, (d) => {
      const exId = resolveExercise(d, sel.value, newName.value.trim(), newLift.value);
      d.blocks[bi].days[di].slots.push(newSlot(exId, d.blocks[bi].weeks, r.rx));
    }).then(() => { ui.addSlotFor = block.days[di].id; ui.focusKey = "addform-ex"; render(); toast(`Added ${name} — add another or tap Done`, { undo: true }); });
  };
  rxIn.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  return h("div", { class: "inline-form" }, h("label", { class: "f" }, "Exercise", sel), newName, newLift,
    h("label", { class: "f" }, "Prescription (all weeks)", rxIn),
    h("button", { class: "btn primary", onclick: add }, "Add"),
    h("button", { class: "btn ghost", "data-key": "addform-cancel", onclick: () => { ui.addSlotFor = null; ui.focusKey = `addex-${block.days[di].id}`; render(); } }, "Done"), err);
}

function swapForm(p, bi, di, si, w, ex) {
  const block = p.blocks[bi];
  const ws = scopeWeeks(block, w);
  const where = ws.length === block.weeks ? "all weeks" : rangeLabel(ws);
  const sel = h("select", { "aria-label": "Replace with", "data-key": "swap-sel" }, exerciseOptions(p, { includeNew: false }));
  const doSwap = () => {
    if (!sel.value) return;
    const name = pickedName(p, sel.value, "");
    S.commit(`${block.name} · ${block.days[di].title}: ${ex?.name} → ${name} in ${where}`, (d) => {
      const exId = resolveExercise(d, sel.value, "", "");
      const day = d.blocks[bi].days[di]; const s = day.slots[si];
      if (ws.length === block.weeks) { s.exerciseId = exId; return; }
      const ns = newSlot(exId, d.blocks[bi].weeks); ns.cells = s.cells.map((c, i) => (ws.includes(i) ? c : null));
      ws.forEach((i) => { s.cells[i] = null; });
      day.slots.splice(si + 1, 0, ns);
    }).then(() => { ui.swapFor = null; render(); toast(`${ex?.name} → ${name} in ${where}`, { undo: true }); });
  };
  return h("div", { class: "inline-form swap" }, h("span", { class: "small" }, `Replace ${ex?.name} in ${where} with`),
    sel, h("button", { class: "btn primary", onclick: doSwap }, "Swap"), h("button", { class: "btn ghost", onclick: () => { ui.swapFor = null; render(); } }, "Cancel"),
    h("span", { class: "muted small" }, "Change “Edits apply to” above to swap only from a certain week."));
}

// ---------- PLAN view ----------
function viewPlan(p, map) {
  const root = h("div", {}, programHeader(p, map));
  if (!p.blocks.length) return root;
  if (ui.planBlock >= p.blocks.length) ui.planBlock = 0;
  const bi = ui.planBlock; const block = p.blocks[bi];
  const weeks = materialise(p);
  const offset = map.findIndex((m) => m.bi === bi);
  root.append(h("div", { class: "row", style: "margin-bottom:10px", role: "group", "aria-label": "Block" },
    p.blocks.map((b, i) => h("button", { class: "chip", "aria-pressed": String(i === bi), "data-key": `pblock-${i}`, onclick: () => { ui.planBlock = i; ui.sel = null; render(); } },
      h("span", { class: "sw", style: `background:var(--s${PHASE_SLOT[b.phase] ?? 0})` }), `${b.name} · ${b.weeks} wk`))));
  const head = h("tr", {}, h("th", { scope: "col", class: "name corner" }, "Exercise"), [...Array(block.weeks).keys()].map((w) =>
    h("th", { scope: "col" }, `W${offset + w + 1}`, h("div", { class: "small muted" }, `wk ${w + 1}`, weeks[offset + w]?.start ? ` · ${fmtShort(weeks[offset + w].start)}` : ""))));
  const body = [];
  const lo = ui.sel ? Math.min(ui.sel.from, ui.sel.to) : -1, hi = ui.sel ? Math.max(ui.sel.from, ui.sel.to) : -1;
  block.days.forEach((day, di) => {
    body.push(h("tr", { class: "dayrow" }, h("th", { scope: "rowgroup", class: "name" }, `${WEEKDAYS[day.weekday]} · ${day.title}${day.kind !== "training" ? ` (${day.kind})` : ""}${Array.isArray(day.weeks) ? ` · only wk ${day.weeks.map((x) => x + 1).join(",")}` : ""}`), h("td", { colspan: block.weeks })));
    day.slots.forEach((slot, si) => {
      body.push(h("tr", {}, h("th", { class: "name", scope: "row", title: exName(p, slot.exerciseId) }, exName(p, slot.exerciseId)),
        slot.cells.map((rx, w) => {
          if (!dayInWeek(day, w)) return h("td", { class: "cell off" }, "·");
          const it = weeks[offset + w]?.days[di]?.items[si];
          const selected = ui.sel && ui.sel.slotId === slot.id && w >= lo && w <= hi;
          return h("td", { class: `cell${rx ? "" : " empty"}`, "aria-selected": String(!!selected), tabindex: "0", role: "gridcell",
            "data-key": `cell-${slot.id}-${w}`, "aria-label": `${exName(p, slot.exerciseId)} week ${offset + w + 1}: ${rx ? describeRx(rx) : "skipped"}${it?.kg != null ? `, ${fmtKg(it.kg)} kg` : ""}`,
            title: it?.explain || "", onclick: (e) => selectCell(e.shiftKey, slot.id, bi, di, si, w),
            onkeydown: (e) => cellKey(e, slot, bi, di, si, w) },
            rx ? compact(rx) : "—", it?.kg != null ? h("span", { class: "kg" }, `${fmtKg(it.kg)} kg`) : it?.warning ? h("span", { class: "kg warn" }, "set max") : null);
        })));
    });
  });
  root.append(h("div", { class: "card" },
    h("h2", {}, `Plan · ${block.name}`),
    h("p", { class: "muted small" }, "Tap a cell, then tap another in the same row to select the weeks in between (keyboard: Shift+arrows). Then fill them below."),
    h("div", { class: "grid-wrap" }, h("table", { class: "grid", role: "grid", "aria-label": `${block.name} plan` }, h("thead", {}, head), h("tbody", {}, body))),
    ui.sel ? fillBar(p) : null));
  root.append(h("div", { class: "card" }, h("div", { id: "chart-pct" }), h("p", { class: "muted small" }, "Highest planned % of max per lift, every week of the program. Tap or hover for values.")));
  root.append(h("div", { class: "card" }, h("h2", {}, "Weekly sets per muscle"), h("p", { class: "muted small" }, "Main muscles count 1 set, secondary muscles ½. Tag muscles in Lifts & maxes → Exercises."), heatmap(p, weeks)));
  return root;
}

function compact(rx) {
  const r = (x) => (x.min === x.max ? x.min : `${x.min}-${x.max}`);
  let s = `${r(rx.sets)}×${rx.reps ? r(rx.reps) : "?"}`;
  if (rx.pct != null) s += ` ${rx.pct}%`;
  if (rx.kg != null) s += ` ${rx.kg}kg`;
  if (rx.effort?.kind === "rpe") s += ` ${rx.effort.cap ? "≤" : "@"}${rx.effort.min}${rx.effort.max !== rx.effort.min ? "-" + rx.effort.max : ""}`;
  if (rx.effort?.kind === "rir") s += ` r${rx.effort.value}`;
  if (rx.tags.includes("deload")) s += " DL";
  return s;
}

function selectCell(extend, slotId, bi, di, si, w) {
  const same = ui.sel && ui.sel.slotId === slotId;
  if (same && (extend || ui.sel.from === ui.sel.to) && w !== ui.sel.from) { ui.sel.to = w; ui.scrollFill = true; }   // second tap extends the range
  else if (same && ui.sel.from === ui.sel.to && w === ui.sel.from) ui.sel = null;          // tapping the same cell clears
  else ui.sel = { slotId, bi, di, si, from: w, to: w };
  ui.focusKey = `cell-${slotId}-${w}`;
  render();
}
function cellKey(e, slot, bi, di, si, w) {
  const block = S.getProgram().blocks[bi];
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCell(e.shiftKey, slot.id, bi, di, si, w); return; }
  if (e.key === "Escape") { ui.sel = null; ui.focusKey = `cell-${slot.id}-${w}`; render(); return; }
  const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!dir) return;
  e.preventDefault();
  const nw = Math.min(block.weeks - 1, Math.max(0, w + dir));
  if (e.shiftKey) { if (!ui.sel || ui.sel.slotId !== slot.id) ui.sel = { slotId: slot.id, bi, di, si, from: w, to: w }; ui.sel.to = nw; ui.focusKey = `cell-${slot.id}-${nw}`; render(); }
  else document.querySelector(`[data-key="cell-${slot.id}-${nw}"]`)?.focus();
}

function fillBar(p) {
  const { bi, di, si } = ui.sel;
  const block = p.blocks[bi];
  const slot = block.days[di].slots[si];
  const lo = Math.min(ui.sel.from, ui.sel.to), hi = Math.max(ui.sel.from, ui.sel.to);
  const name = exName(p, slot.exerciseId);
  const range = lo === hi ? `wk ${lo + 1}` : `wk ${lo + 1}–${hi + 1}`;
  const n = hi - lo + 1;
  const field = h("select", { "aria-label": "Field to change", "data-key": "fill-field", onchange: (e) => { ui.fillField = e.target.value; } },
    FILL_FIELDS.map(([v, l]) => h("option", { value: v, selected: v === ui.fillField }, l)));
  const list = h("input", { placeholder: n === 1 ? "e.g. 75  or  +2.5" : "e.g. 72.5, 75, 80, 70  or  -1", "data-key": "fill-list", "aria-label": "Values, one per week", class: "wide", inputmode: "text" });
  const start = h("input", { class: "num", placeholder: "start", type: "number", step: "any", inputmode: "decimal", "aria-label": "Start value" });
  const step = h("input", { class: "num", placeholder: "+/week", type: "number", step: "any", inputmode: "decimal", "aria-label": "Step per week" });
  const text = h("input", { value: formatRx(slot.cells[lo]), spellcheck: "false", autocapitalize: "off", class: "mono wide", "aria-label": "Whole prescription", "data-key": "fill-text" });
  const err = h("div", { class: "err", role: "alert" });
  const relabel = (vals, relative) => relative ? "changed by " + vals.map((v) => (v >= 0 ? "+" : "") + v).join(" / ") : "→ " + vals.join(" / ");
  const applyValues = (vals, relative, how) => {
    const f = ui.fillField;
    let to = hi;
    if (vals.length > n) { if (lo + vals.length - 1 > block.weeks - 1) { err.textContent = `${vals.length} values but only ${block.weeks - lo} weeks left in this block.`; return; } to = lo + vals.length - 1; }
    const errors = []; const skipped = [];
    const next = slot.cells.map((c, w) => {
      if (w < lo || w > to) return c;
      if (!c) { skipped.push(w + 1); return c; }
      const v = vals[Math.min(w - lo, vals.length - 1)];
      const r = setField(c, f, v, relative);
      if (!r.ok) { errors.push(`wk ${w + 1}: ${r.error}`); return c; }
      return r.rx;
    });
    if (errors.length) { err.textContent = `Nothing changed. ${errors.join("; ")}`; return; }
    const label = `${block.name} · ${name} wk ${lo + 1}${to > lo ? "–" + (to + 1) : ""}: ${FILL_FIELDS.find((x) => x[0] === f)[1]} ${how}`;
    S.commit(label, (d) => { d.blocks[bi].days[di].slots[si].cells = next; }).then(() => {
      if (ui.sel) ui.sel.to = to;
      render();
      toast(skipped.length ? `Done. Skipped empty week(s) ${skipped.join(", ")}` : `Filled ${name} wk ${lo + 1}${to > lo ? "–" + (to + 1) : ""}`, { undo: true });
    });
  };
  return h("div", { class: "card fill", style: "margin:12px 0 0" },
    h("div", { class: "row" }, h("h3", { style: "margin:0" }, `${name} · ${range}`),
      h("button", { class: "btn small", "data-key": "sel-end", onclick: () => { ui.sel.to = block.weeks - 1; render(); } }, "Select to end of block"),
      h("button", { class: "btn small", "data-key": "sel-row", onclick: () => { ui.sel.from = 0; ui.sel.to = block.weeks - 1; render(); } }, "Whole row"),
      h("button", { class: "btn ghost small", "data-key": "fill-done", onclick: () => { ui.sel = null; render(); } }, "Done")),
    h("div", { class: "row end" },
      h("label", { class: "f grow" }, "Set the whole prescription", text),
      h("button", { class: "btn primary", onclick: () => {
        const r = parseRx(text.value); if (!r.ok) { err.textContent = r.error; return; }
        S.commit(`${block.name} · ${name} ${range}: → ${formatRx(r.rx) || "—"}`, (d) => { const s = d.blocks[bi].days[di].slots[si]; for (let w = lo; w <= hi; w++) s.cells[w] = r.rx ? structuredClone(r.rx) : null; })
          .then(() => toast(`Set ${name} ${range}`, { undo: true }));
      } }, `Apply to ${range}`)),
    h("div", { class: "row end" },
      h("label", { class: "f" }, "Or change one field", field),
      h("label", { class: "f grow" }, "Values, one per week (+/− to adjust)", list),
      h("button", { class: "btn", onclick: () => {
        const r = parseFillList(list.value); if (!r.ok) { err.textContent = r.error; return; }
        applyValues(r.values, r.relative, relabel(r.values, r.relative));
      } }, "Fill")),
    h("div", { class: "row end" },
      h("label", { class: "f" }, "Start", start), h("label", { class: "f" }, "Step", step),
      h("button", { class: "btn", onclick: () => {
        const a = Number(String(start.value).replace(",", ".")), b = Number(String(step.value || 0).replace(",", "."));
        if (start.value === "" || Number.isNaN(a)) { err.textContent = "Enter a start value."; return; }
        applyValues([...Array(n).keys()].map((i) => Math.round((a + b * i) * 100) / 100), false, `from ${a}, ${b >= 0 ? "+" : ""}${b}/week`);
      } }, "Fill steps")),
    err);
}

function heatmap(p, weeks) {
  const tallies = setsPerMuscle(p, weeks);
  const muscles = MUSCLES.filter((m) => tallies.some((t) => t[m]));
  if (!muscles.length) return h("p", { class: "muted small" }, "Tag exercises with muscles to see weekly sets per muscle.");
  const max = Math.max(...tallies.flatMap((t) => Object.values(t)), 1);
  const cell = (v) => { if (!v) return h("td", {}, ""); const k = Math.min(6, Math.max(1, Math.ceil((v / max) * 6))); return h("td", { style: `background:var(--seq-${k});color:var(--seq-ink-${k})` }, Number.isInteger(v) ? v : v.toFixed(1)); };
  return h("div", { class: "grid-wrap" }, h("table", { class: "grid heat" },
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Muscle"), weeks.map((wk) => h("th", { scope: "col" }, `W${wk.n}`, wk.days.some((d) => d.items.some((it) => it.rx?.tags?.includes("deload"))) ? h("div", { class: "small muted" }, "DL") : null)))),
    h("tbody", {}, muscles.map((m) => h("tr", {}, h("th", { class: "name", scope: "row" }, m), tallies.map((t) => cell(t[m])))))));
}

function drawPlanCharts(p) {
  const host = $("#chart-pct"); if (!host) return;
  const weeks = materialise(p);
  const tops = topPctPerLift(p, weeks);
  const lifts = p.lifts.filter((l) => tops.some((t) => t[l.id])).slice(0, 4);
  if (!lifts.length) { host.replaceChildren(h("p", { class: "muted small" }, "Add % of max prescriptions to see intensity across the program.")); return; }
  const all = tops.flatMap((t) => lifts.map((l) => t[l.id]).filter(Boolean));
  const css = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();
  lineChart(host, {
    title: "Top-set intensity (% of max)", unit: "%",
    labels: weeks.map((w) => `W${w.n}`),
    yMin: Math.max(0, Math.floor((Math.min(...all) - 5) / 5) * 5), yMax: Math.min(110, Math.ceil((Math.max(...all) + 2) / 5) * 5),
    series: lifts.map((l, i) => ({ name: l.name, color: css(`--s${i + 1}`), values: tops.map((t) => t[l.id] ?? null) })),
    bands: weeks.map((w) => css(`--s${PHASE_SLOT[w.block.phase] ?? 0}`)),
    tip: (i) => `W${weeks[i].n} · ${weeks[i].block.name} · ${weeks[i].block.phase}`,
  });
}

// ---------- LIFTS & MAXES ----------
function viewLifts(p) {
  const root = h("div", {});
  root.append(h("div", { class: "card" }, h("h2", {}, "Lifts and maxes"),
    h("p", { class: "muted small" }, "Exercises written as % of max use these. A new max updates every future load; old entries stay in the history. Use your tested or estimated 1RM."),
    p.lifts.map((l) => liftRow(p, l)),
    addLiftRow(p)));
  root.append(h("div", { class: "card" }, h("h2", {}, "Settings"),
    h("label", { class: "f" }, "Round loads to (kg)", h("input", { class: "num", type: "number", step: "0.25", min: "0.25", value: p.rounding, "data-key": "rounding", inputmode: "decimal",
      onchange: (e) => { const v = Number(e.target.value); if (v > 0 && v <= 25) S.commit(`Rounding → ${v} kg`, (d) => { d.rounding = v; }); else toast("Rounding must be between 0.25 and 25 kg"); } }))));
  root.append(exercisesCard(p));
  return root;
}

function addLiftRow(p) {
  const name = h("input", { placeholder: "New lift, e.g. Overhead press", "aria-label": "New lift name", "data-key": "newlift" });
  const add = () => {
    const n = name.value.trim(); if (!n) return;
    if (p.lifts.some((l) => l.name.toLowerCase() === n.toLowerCase())) { toast(`${n} is already a lift`); return; }
    S.commit(`Added lift ${n}`, (d) => {
      const id = uid(); d.lifts.push({ id, name: n });
      const exId = addFromLibrary(d, n, uid);              // reuses an exercise with the same name
      d.exercises.find((e) => e.id === exId).liftId = id;
    }).then(() => { ui.focusKey = "newlift"; render(); toast(`Added ${n} — enter its max above`); });
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  return h("div", { class: "row", style: "margin-top:10px" }, name, h("button", { class: "btn", onclick: add }, "+ Add lift"));
}

function liftRow(p, l) {
  const cur = currentMax(p, l.id);
  const history = p.maxes.filter((m) => m.liftId === l.id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const val = h("input", { class: "num", type: "number", step: "0.5", min: "1", max: "1000", inputmode: "decimal", placeholder: "kg", "aria-label": `New ${l.name} max in kg`, "data-key": `max-${l.id}` });
  const date = h("input", { type: "date", value: isoDate(new Date()), "aria-label": `${l.name} max date` });
  const msg = h("div", { role: "alert" });
  const pending = ui.pendingMax[l.id];
  const save = (force) => {
    const kg = Number(String(val.value).replace(",", "."));
    const chk = checkMaxChange(cur?.kg, kg);
    if (chk.level === "invalid") { msg.replaceChildren(h("span", { class: "err" }, chk.message)); val.focus(); return; }
    if (chk.level === "confirm" && !force) {
      ui.pendingMax[l.id] = { kg, date: date.value };
      msg.replaceChildren(h("span", { class: "err" }, chk.message), " ",
        h("button", { class: "btn small", "data-key": `maxforce-${l.id}`, onclick: () => save(true) }, `Yes, ${kg} kg is right`));
      return;   // focus stays in the field: a second Enter must not confirm by accident
    }
    delete ui.pendingMax[l.id];
    const d0 = date.value || isoDate(new Date());
    S.commit(`${l.name} max ${cur ? fmtKg(cur.kg) + " → " : ""}${fmtKg(kg)} kg (${d0})`, (d) => {
      const dup = d.maxes.find((m) => m.liftId === l.id && m.date === d0);
      if (dup) dup.kg = kg; else d.maxes.push({ id: uid(), liftId: l.id, kg, date: d0, source: "manual" });
    }).then(() => toast(chk.level === "warn" ? `Saved. ${chk.message}` : `${l.name} max saved — loads updated`, { undo: true }));
  };
  if (pending) { val.value = pending.kg; date.value = pending.date; }
  val.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(false); } });
  val.addEventListener("input", () => { if (ui.pendingMax[l.id]) { delete ui.pendingMax[l.id]; msg.replaceChildren(); } });
  return h("div", { class: "liftrow" },
    h("div", { class: "row end" },
      h("label", { class: "f grow" }, "Lift", h("input", { value: l.name, "data-key": `lname-${l.id}`, onchange: (e) => S.commit(`Renamed lift ${l.name} → ${e.target.value}`, (d) => { d.lifts.find((x) => x.id === l.id).name = e.target.value; }) })),
      h("div", { class: "curmax" }, h("div", { class: "muted small" }, "Current max"), h("b", {}, cur ? `${fmtKg(cur.kg)} kg` : "—")),
      h("label", { class: "f" }, "New max (kg)", val), h("label", { class: "f" }, "Date", date),
      h("button", { class: "btn primary", "data-key": `msave-${l.id}`, onclick: () => save(false) }, "Save max")),
    msg,
    history.length ? h("details", {}, h("summary", {}, `History (${history.length})`),
      h("table", { class: "plain" }, h("tbody", {}, history.map((m) => h("tr", {},
        h("td", {}, m.date || "—"), h("td", { class: "num" }, `${fmtKg(m.kg)} kg`), h("td", { class: "muted" }, m.source),
        h("td", {}, h("button", { class: "btn ghost small", onclick: () => S.commit(`Removed ${l.name} max ${fmtKg(m.kg)} (${m.date})`, (d) => { d.maxes = d.maxes.filter((x) => x.id !== m.id); }).then(() => toast("Max removed", { undo: true })) }, "Remove"))))))) : null);
}

function exercisesCard(p) {
  const used = new Set(p.blocks.flatMap((b) => b.days.flatMap((d) => d.slots.map((s) => s.exerciseId))));
  const rows = [...p.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => {
    const i = p.exercises.indexOf(e);
    const open = ui.openMuscles === e.id;
    const summary = [...(e.muscles || []), ...(e.secondary || []).map((m) => `${m} ½`)].join(", ") || "none — not counted";
    const toggle = (group, m) => S.commit(`${e.name}: ${group === "muscles" ? "main" : "secondary"} muscle ${(e[group] || []).includes(m) ? "−" : "+"}${m}`, (d) => {
      const ex = d.exercises[i]; const other = group === "muscles" ? "secondary" : "muscles";
      const set = new Set(ex[group] || []); set.has(m) ? set.delete(m) : set.add(m);
      ex[group] = MUSCLES.filter((x) => set.has(x)); ex[other] = (ex[other] || []).filter((x) => !set.has(x));
    });
    return [h("tr", {},
      h("td", {}, h("input", { value: e.name, "aria-label": "Exercise name", "data-key": `exname-${e.id}`, onchange: (ev) => S.commit(`Renamed exercise ${e.name} → ${ev.target.value}`, (d) => { d.exercises[i].name = ev.target.value; }) })),
      h("td", {}, h("select", { "aria-label": `${e.name}: % based on`, "data-key": `exlift-${e.id}`, onchange: (ev) => S.commit(`${e.name}: % based on ${ev.target.selectedOptions[0].text}`, (d) => { d.exercises[i].liftId = ev.target.value || null; }) },
        h("option", { value: "" }, "— (not % based)"), p.lifts.map((l) => h("option", { value: l.id, selected: l.id === e.liftId }, l.name)))),
      h("td", {}, h("button", { class: `btn small musc-btn${(e.muscles || []).length ? "" : " warnbtn"}`, "aria-expanded": String(open), "data-key": `musc-${e.id}`,
        onclick: () => { ui.openMuscles = open ? null : e.id; render(); } }, summary)),
      h("td", {}, h("button", { class: "btn ghost small", disabled: used.has(e.id), title: used.has(e.id) ? "Used in the program" : "Delete", "data-key": `exdel-${e.id}`,
        onclick: () => S.commit(`Deleted exercise ${e.name}`, (d) => { d.exercises.splice(i, 1); }).then(() => toast(`Deleted ${e.name}`, { undo: true })) }, "Delete"))),
    open ? h("tr", { class: "musc-row" }, h("td", { colspan: 4 },
      h("div", { class: "musc-group" }, h("span", { class: "small muted" }, "Main (1 set)"), MUSCLES.map((m) => h("button", { class: "mchip", "aria-pressed": String((e.muscles || []).includes(m)), "data-key": `m1-${e.id}-${m}`, onclick: () => toggle("muscles", m) }, m))),
      h("div", { class: "musc-group" }, h("span", { class: "small muted" }, "Secondary (½ set)"), MUSCLES.map((m) => h("button", { class: "mchip sec", "aria-pressed": String((e.secondary || []).includes(m)), "data-key": `m2-${e.id}-${m}`, onclick: () => toggle("secondary", m) }, m))),
      h("button", { class: "btn small", onclick: () => { ui.openMuscles = null; ui.focusKey = `musc-${e.id}`; render(); } }, "Done"))) : null];
  });
  return h("div", { class: "card" }, h("h2", {}, "Exercises"),
    h("p", { class: "muted small" }, "Tag muscles so weekly sets per muscle are counted. Library exercises come pre-tagged."),
    h("div", { style: "overflow-x:auto" }, h("table", { class: "plain" }, h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "% based on"), h("th", {}, "Muscles"), h("th", {}))), h("tbody", {}, rows))));
}

// ---------- DATA ----------
function viewData(p) {
  const root = h("div", {});
  const persisted = h("span", { class: "muted small" }, "checking…");
  isPersisted().then((ok) => { persisted.textContent = ok ? "Protected: the browser won't clear it automatically." : "Not protected yet: the browser may clear it if space runs low. Install the app or tap Protect."; });
  const fileIn = h("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { const b = S.parseBackup(await f.text()); ui.importPreview = { ...b, file: f.name }; ui.focusKey = "import-yes"; render(); }
    catch (err) { toast(err.message); }
  } });
  root.append(h("div", { class: "card" }, h("h2", {}, "Your data stays on this device"),
    h("p", { class: "muted small" }, "LiftLog has no accounts and no servers. Your program lives in this browser. Back it up by exporting a file."),
    h("div", { class: "row" }, persisted, h("button", { class: "btn small", onclick: async () => { const ok = await requestPersistence(); toast(ok ? "Storage protected" : "The browser declined — installing the app usually helps"); render(); } }, "Protect storage")),
    h("div", { class: "row", style: "margin-top:10px" },
      h("button", { class: "btn primary", "data-key": "export", onclick: () => {
        const blob = new Blob([S.exportJSON()], { type: "application/json" });
        const a = h("a", { href: URL.createObjectURL(blob), download: `liftlog-${isoDate(new Date())}.json` }); a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast("Backup downloaded");
      } }, "Export backup"),
      h("button", { class: "btn", "data-key": "import", onclick: () => fileIn.click() }, "Import backup…"), fileIn),
    ui.importPreview ? importPreview(p) : null));
  const starters = [["new-starter", "Strength: 4-week block", starterProgram], ["new-hyp", "Hypertrophy: 6-week upper/lower", hypertrophyStarter], ["new-empty", "Empty (keeps squat, bench, deadlift)", emptyProgram]];
  root.append(h("div", { class: "card" }, h("h2", {}, "Start a new program"),
    h("p", { class: "muted small" }, "Your current program is saved as a snapshot first, and Undo brings it back."),
    h("div", { class: "row" }, starters.map(([key, label, make]) => ui.confirm === key
      ? h("span", { class: "row confirm" }, h("span", { class: "err" }, `Replace “${p.name}”?`),
        h("button", { class: "btn danger", "data-key": `${key}-yes`, onclick: () => { ui.confirm = null; S.replaceProgram(`Started “${label}”`, make()).then(() => { ui.g = 0; ui.tab = "week"; render(); toast("New program started — Undo or Data → Snapshots brings the old one back", { undo: true }); }); } }, "Replace"),
        h("button", { class: "btn ghost", "data-key": `${key}-no`, onclick: () => { ui.confirm = null; ui.focusKey = key; render(); } }, "Cancel"))
      : h("button", { class: "btn", "data-key": key, onclick: () => { ui.confirm = key; ui.focusKey = `${key}-no`; render(); } }, label)))));
  const snaps = h("div", { class: "card" }, h("h2", {}, "Snapshots"), h("p", { class: "muted small" }, "Loading…"));
  listSnapshots().then((items) => {
    snaps.replaceChildren(h("h2", {}, "Snapshots"), h("p", { class: "muted small" }, "Automatic copies taken before a program is replaced or a backup is imported (last 5)."),
      items.length ? h("table", { class: "plain" }, h("tbody", {}, items.slice().reverse().map((sn) => h("tr", {},
        h("td", { class: "muted nowrap" }, new Date(sn.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })),
        h("td", {}, `${sn.data?.name ?? "Program"} — ${sn.label}`),
        h("td", {}, h("button", { class: "btn small", onclick: () => S.replaceProgram(`Restored snapshot “${sn.data?.name}”`, sn.data).then(() => toast("Snapshot restored", { undo: true })) }, "Restore"))))))
        : h("p", { class: "muted small" }, "None yet."));
  }).catch(() => snaps.remove());
  root.append(snaps);
  if (!S.storageAvailable()) root.append(h("div", { class: "card" }, h("h2", {}, "Storage problem"),
    h("p", {}, "Changes are not being saved. If your saved data couldn't be read, it was kept untouched. Import a backup above, or start fresh (the unreadable data stays kept)."),
    h("button", { class: "btn danger", onclick: () => S.startFresh(starterProgram).then(() => { banner(""); toast("Started fresh"); render(); }) }, "Start fresh")));
  const log = h("div", { class: "card" }, h("h2", {}, "Change log"), h("p", { class: "muted small" }, "Loading…"));
  listChanges(150).then((items) => {
    log.replaceChildren(h("h2", {}, "Change log"), items.length
      ? h("table", { class: "plain log" }, h("tbody", {}, items.map((c) => h("tr", {}, h("td", { class: "muted nowrap" }, new Date(c.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })), h("td", {}, c.label)))))
      : h("p", { class: "muted small" }, "No changes yet."));
  }).catch(() => log.replaceChildren(h("h2", {}, "Change log"), h("p", { class: "muted small" }, "Unavailable while storage is off.")));
  root.append(log);
  root.append(h("p", { class: "muted small" }, "LiftLog is open source (AGPL-3.0). It does not calculate or plan medication or substance doses."));
  return root;
}

function importPreview(p) {
  const { program: np, exportedAt, file } = ui.importPreview;
  const weeks = np.blocks.reduce((n, b) => n + b.weeks, 0);
  return h("div", { class: "card fill", style: "margin:12px 0 0", role: "region", "aria-label": "Import preview" },
    h("h3", {}, `Import “${np.name}”?`),
    h("p", { class: "small" }, `${file} · exported ${exportedAt?.slice(0, 10) ?? "?"} · ${np.blocks.length} blocks, ${weeks} weeks, ${np.exercises.length} exercises, ${np.maxes.length} max entries.`),
    h("p", { class: "small muted" }, `This replaces “${p.name}”. A snapshot of it is kept, and Undo works.`),
    h("div", { class: "row" },
      h("button", { class: "btn primary", "data-key": "import-yes", onclick: () => { const b = ui.importPreview; ui.importPreview = null; S.replaceProgram(`Imported “${b.program.name}” from ${b.file}`, b.program).then(() => toast("Backup imported", { undo: true })); } }, "Replace with backup"),
      h("button", { class: "btn ghost", onclick: () => { ui.importPreview = null; ui.focusKey = "import"; render(); } }, "Cancel")));
}

// ---------- boot ----------
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => { ui.tab = b.dataset.tab; ui.confirm = null; ui.focusKey = null; render(); $("#app").focus({ preventScroll: true }); }));
$("#undo").addEventListener("click", async () => { const l = await S.undoLast(); if (l) toast(`Undid: ${l}`); });
$("#redo").addEventListener("click", async () => { const l = await S.redoLast(); if (l) toast(`Redid: ${l}`); });
document.addEventListener("keydown", async (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (typing || !(e.ctrlKey || e.metaKey)) return;
  if (e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); const l = await S.undoLast(); if (l) toast(`Undid: ${l}`); }
  if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") { e.preventDefault(); const l = await S.redoLast(); if (l) toast(`Redid: ${l}`); }
});
let resizeT; window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (ui.tab === "plan") drawPlanCharts(S.getProgram()); }, 150); });
S.subscribe((info) => { if (info.error) banner(info.error); render(); });

const result = await S.load(starterProgram);
if (result.error) banner(result.error);
ui.introDismissed = !!(await kvGet("introDismissed").catch(() => true));
{
  const p = S.getProgram(); const start = programStart(p);
  if (start) { const g = Math.floor((parseDate(isoDate(new Date())) - start) / (7 * 864e5)); if (g >= 0 && g < weekMap(p).length) ui.g = g; }
}
render();
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
