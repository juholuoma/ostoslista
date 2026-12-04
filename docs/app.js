import { CATS, CAT, DEFAULT_ORDER, EMOJI_SET, guess } from "./dict.js";
import { makeLocal, makeSupabase } from "./api.js";

const cfg = window.APP_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);

/* ------------------------------------------------------------------ helpers */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (["value", "checked", "disabled", "hidden", "selected"].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
const nameKey = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
const cleanName = (s) => s.trim().replace(/\s+/g, " ").slice(0, 80);
let toastT;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2200);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Kopioitu"); }
  catch { toast("Kopioi käsin"); }
}
// Node.append ei litistä taulukoita eikä ohita null-arvoja (ne tulostuisivat tekstinä), joten litistetään itse.
const appendAll = (root, ...kids) => root.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
// Kutsukoodilla liittynyt vieras näytetään nimellä, ei keksityllä sähköpostilla.
function userLabel() {
  const u = S.user; if (!u) return "";
  if (u.user_metadata?.guest) return `${u.user_metadata.name || "Vieras"} (vieras)`;
  return u.email || "";
}
const fmtDate =(iso) => new Date(iso).toLocaleDateString("fi-FI", { weekday: "short", day: "numeric", month: "numeric", year: "numeric" });

/* -------------------------------------------------------------------- state */
let api;
const S = {
  user: null, hh: null, list: null, cats: [], items: [], memory: new Map(), layouts: [],
  layoutId: localStorage.getItem("layoutId"), tab: "list", pastEdit: false,
};
let pending = 0, reloadT;

// Tuoteryhmät: sisäänrakennetut (dict.js) + kotitalouden omat ja muokkaukset (taulu categories).
let catList = CATS.map((c) => ({ ...c, builtin: true })), catMap = new Map(catList.map((c) => [c.id, c]));
function rebuildCats() {
  const over = new Map(S.cats.map((c) => [c.key, c]));
  const base = CATS.filter((c) => !over.get(c.id)?.deleted).map((c) => {
    const o = over.get(c.id); return { id: c.id, label: o?.label || c.label, emoji: o?.emoji || c.emoji, builtin: true };
  });
  const custom = S.cats.filter((c) => !CAT[c.key] && !c.deleted)
    .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
    .map((c) => ({ id: c.key, label: c.label, emoji: c.emoji, builtin: false }));
  catList = [...base, ...custom]; catMap = new Map(catList.map((c) => [c.id, c]));
}
const catOf = (id) => catMap.get(id) || catMap.get("muu");
// Järjestys: tunnetut ryhmät annetussa järjestyksessä, puuttuvat (uudet) loppuun, poistetut pois.
const normOrder = (ids) => { const known = ids.filter((id) => catMap.has(id)); return [...known, ...catList.map((c) => c.id).filter((id) => !known.includes(id))]; };
const DEFAULT_LIST = "Ostoslista", DEFAULT_LAYOUT = "Oletusjärjestys";
const layout = () => S.layouts.find((l) => l.id === S.layoutId) || S.layouts[0] || { id: null, name: DEFAULT_LAYOUT, categories: DEFAULT_ORDER };
function resolve(name, emoji, category) {
  const m = S.memory.get(nameKey(name)); const g = guess(name);
  return {
    emoji: emoji || m?.emoji || g?.emoji || "🛒",
    cat: [category, m?.category, g?.cat].find((c) => c && catMap.has(c)) || "muu",
    custom: !!(emoji || m?.emoji),
  };
}

// Palauttaa true, jos tallennus onnistui.
async function run(fn) {
  pending++;
  try { await fn(); return true; }
  catch (e) { console.error(e); toast("Tallennus epäonnistui, ladataan uudelleen"); await reload().catch(console.error); return false; }
  finally { pending--; }
}
function applyData(d) {
  S.list = d.list; S.items = d.items; S.layouts = d.layouts; S.cats = d.categories || []; rebuildCats();
  S.memory = new Map(d.memory.map((m) => [m.name_key, m]));
  if (!S.layouts.find((l) => l.id === S.layoutId)) S.layoutId = S.layouts[0]?.id ?? null;
}
async function reload() { applyData(await api.load()); render(); }
function scheduleReload() {
  clearTimeout(reloadT);
  reloadT = setTimeout(() => (pending ? scheduleReload() : reload().catch(console.error)), 400);
}

/* ------------------------------------------------------------------- sheets */
const dlg = $("#sheet");
let sheetBuild = null;
function openSheet(title, build) {
  sheetBuild = build; $("#sheetTitle").textContent = title;
  // A stale ctx (its sheet already closed or replaced by another) must not redraw anything.
  const redo = () => { if (sheetBuild !== build) return; const b = $("#sheetBody"); b.replaceChildren(); build(b, ctx); };
  const ctx = { redo, close: () => dlg.close() };
  redo();
  if (!dlg.open) dlg.showModal();
}
$("#sheetClose").onclick = () => dlg.close();
dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener("close", () => { sheetBuild = null; });

function choose(title, text, options) {
  return new Promise((resolveP) => {
    openSheet(title, (root, ctx) => {
      root.append(h("p", null, text),
        h("div", { class: "btnrow" }, options.map((o) =>
          h("button", { class: o.primary ? "primary" : "ghost", type: "button", onclick: () => { done = true; ctx.close(); resolveP(o.value); } }, o.label))));
    });
    let done = false;
    dlg.addEventListener("close", () => { if (!done) resolveP(null); }, { once: true });
  });
}

/* ---------------------------------------------------------------- list ops */
const clampQty = (n) => Math.max(1, Math.min(999, Math.round(Number(n)) || 1));
const qtyOf = (it) => clampQty(it.quantity ?? 1);
// "3 maitoa" -> { qty: 3, name: "maitoa" }. Ei tulkita mittayksiköitä ("500 g voita") määräksi.
function parseQty(s) {
  const m = s.trim().match(/^(\d{1,2})\s*(?:x|×|kpl)?\s+(?!(?:g|kg|mg|dl|cl|ml|l)\b)(.+)$/i);
  return m ? { qty: Number(m[1]), name: m[2] } : { qty: 1, name: s };
}
// entries: merkkijonoja tai { name, qty }. Jos tuote on jo listalla (ostamatta), sen määrää kasvatetaan.
async function addNames(entries) {
  const open = new Map(S.items.filter((i) => !i.done).map((i) => [nameKey(i.name), i]));
  const add = [], bump = [], mem = new Map();
  for (const e of entries) {
    const { name: raw, qty } = typeof e === "string" ? parseQty(e) : e;
    const name = cleanName(raw); if (!name) continue;
    const k = nameKey(name), q = clampQty(qty), ex = open.get(k);
    if (ex) {
      ex.quantity = clampQty(qtyOf(ex) + q);
      if (!add.includes(ex) && !bump.includes(ex)) bump.push(ex);
    } else {
      const it = { id: crypto.randomUUID(), list_id: S.list.id, name, quantity: q, emoji: null, category: null, done: false, done_at: null, source: "app", created_at: new Date().toISOString() };
      add.push(it); open.set(k, it);
    }
    const m = S.memory.get(k) || { name_key: k, name, emoji: null, category: null, times: 0 };
    m.times++; m.last_used = new Date().toISOString(); S.memory.set(k, m); mem.set(k, m);
  }
  if (!add.length && !bump.length) return;
  S.items.push(...add); render();
  if (!add.length && bump.length === 1) toast(`${bump[0].name} ×${bump[0].quantity}`);
  await run(async () => {
    if (add.length) await api.addItems(add);
    for (const it of bump) await api.updateItem(it.id, { quantity: it.quantity });
    await api.upsertMemory([...mem.values()]);
  });
}
async function setQty(it, n) {
  it.quantity = clampQty(n); render();
  await run(() => api.updateItem(it.id, { quantity: it.quantity }));
}
async function toggleDone(it) {
  it.done = !it.done; it.done_at = it.done ? new Date().toISOString() : null; render();
  await run(() => api.updateItem(it.id, { done: it.done, done_at: it.done_at }));
}
async function removeItem(it) {
  S.items = S.items.filter((i) => i.id !== it.id); render();
  await run(() => api.deleteItem(it.id));
}
async function finishShopping() {
  const done = S.items.filter((i) => i.done), left = S.items.filter((i) => !i.done);
  if (!done.length) return toast("Kuittaa ensin ostetut tuotteet");
  const dated = "Ostokset " + new Date().toLocaleDateString("fi-FI");
  const named = S.list.name && S.list.name !== DEFAULT_LIST;
  const layoutName = layout().name;
  const f = {
    name: named ? S.list.name : dated,
    // Kaupaksi tarjotaan valittu kaupan järjestys, jos se on nimetty, muuten viimeksi käytetty kauppa.
    store: layoutName && layoutName !== DEFAULT_LAYOUT ? layoutName : localStorage.getItem("lastStore") || "",
    carry: true,
  };
  openSheet("Päätä ostokset", (root, ctx) => {
    appendAll(root,
      h("p", { class: "hint" }, `${done.length} ostettua tallentuu vanhoihin listoihin.` + (left.length ? ` ${left.length} tuotetta jäi kuittaamatta.` : "")),
      h("div", { class: "field" }, h("label", { for: "finName" }, "Listan nimi"),
        h("input", { id: "finName", value: f.name, maxlength: 60, oninput: (e) => (f.name = e.target.value) })),
      h("div", { class: "field" }, h("label", { for: "finStore" }, "Kauppa"),
        h("input", { id: "finStore", value: f.store, maxlength: 60, list: "storeOptions", placeholder: "esim. Prisma Kaleva", oninput: (e) => (f.store = e.target.value) }),
        storeOptions()),
      left.length ? h("label", { class: "checkline" },
        h("input", { type: "checkbox", checked: f.carry, onchange: (e) => (f.carry = e.target.checked) }),
        `Siirrä kuittaamattomat (${left.length}) uudelle listalle`) : null,
      h("div", { class: "btnrow" },
        h("button", { class: "primary", type: "button", onclick: submit }, "✔ Tallenna lista"),
        h("button", { class: "ghost", type: "button", onclick: () => ctx.close() }, "Peruuta")));
    async function submit() {
      const name = cleanName(f.name).slice(0, 60) || dated, store = cleanName(f.store).slice(0, 60);
      if (store) localStorage.setItem("lastStore", store);
      ctx.close();
      const ok = await run(async () => {
        S.list = await api.finishList({ listId: S.list.id, name, store, carryIds: f.carry ? left.map((i) => i.id) : [] });
        await reload();
      });
      if (ok) toast("Lista tallennettu ✔");
    }
  });
}

// Ehdotukset kauppakenttään: nimetyt kaupan järjestykset ja aiemmin käytetyt kaupat.
function storeOptions(extra = []) {
  const names = [...S.layouts.map((l) => l.name).filter((n) => n && n !== DEFAULT_LAYOUT), localStorage.getItem("lastStore"), ...extra];
  return h("datalist", { id: "storeOptions" }, [...new Set(names.filter(Boolean))].map((n) => h("option", { value: n })));
}

async function renameActiveList() {
  const inp = $("#listName"), name = cleanName(inp.value).slice(0, 60) || DEFAULT_LIST;
  inp.value = name;
  if (!S.list || name === S.list.name) return;
  S.list.name = name;
  if (await run(() => api.updateList(S.list.id, { name }))) toast("Listan nimi tallennettu");
}

/* ------------------------------------------------------------------ render */
function itemRow(it, { dim } = {}) {
  const r = resolve(it.name, it.emoji, it.category);
  return h("div", { class: "row" + (it.done ? " done" : "") },
    h("button", { class: "check", type: "button", "aria-label": it.done ? "Peru kuittaus" : "Kuittaa ostetuksi", onclick: () => toggleDone(it) }, h("i", null, "✓")),
    h("button", { class: "emo" + (r.custom ? "" : " auto"), type: "button", "aria-label": "Muokkaa tuotetta", onclick: () => editItem(it.id) }, r.emoji),
    h("button", { class: "name", type: "button", onclick: () => editItem(it.id) }, it.name, it.source === "email" ? h("span", { class: "badge" }, "  ✉️") : null),
    it.done
      ? (qtyOf(it) > 1 ? h("span", { class: "qtyfix" }, `×${qtyOf(it)}`) : null)
      : h("div", { class: "qty" },
          h("button", { class: "qbtn", type: "button", disabled: qtyOf(it) <= 1, "aria-label": "Vähennä määrää", onclick: () => setQty(it, qtyOf(it) - 1) }, "−"),
          h("button", { class: "qnum", type: "button", "aria-label": `Määrä ${qtyOf(it)}, muokkaa`, onclick: () => editItem(it.id) }, String(qtyOf(it))),
          h("button", { class: "qbtn", type: "button", "aria-label": "Lisää määrää", onclick: () => setQty(it, qtyOf(it) + 1) }, "+")),
    h("button", { class: "del", type: "button", "aria-label": "Poista", onclick: () => removeItem(it) }, "✕"));
}
function renderList() {
  const body = $("#listBody"); body.replaceChildren();
  const ln = $("#listName"); if (document.activeElement !== ln) ln.value = S.list?.name || DEFAULT_LIST;
  const open = S.items.filter((i) => !i.done), done = S.items.filter((i) => i.done);
  if (!S.items.length) {
    body.append(h("div", { class: "empty" }, h("span", { class: "big" }, "🧺"), "Lista on tyhjä. Lisää jotain yllä tai napauta tuote oikealta ", h("b", null, "Aiemmin ostetut"), "-listasta."));
  }
  const order = normOrder(layout().categories);
  const groups = new Map(order.map((id) => [id, []]));
  for (const it of open) groups.get(resolve(it.name, it.emoji, it.category).cat)?.push(it);
  for (const [id, its] of groups) {
    if (!its.length) continue;
    body.append(h("div", { class: "group" }, h("h4", null, `${catOf(id).emoji} ${catOf(id).label}`),
      h("div", { class: "card" }, its.map((it) => itemRow(it)))));
  }
  if (done.length) body.append(h("div", { class: "group" }, h("h4", null, `✔ Ostettu (${done.length})`),
    h("div", { class: "card" }, done.map((it) => itemRow(it)))));
  $("#countList").textContent = open.length;
  $("#finishBar").hidden = !done.length;
  $("#finishCount").textContent = `(${done.length})`;
}
function renderPast() {
  const q = nameKey($("#pastSearch").value || "");
  const onList = new Map(S.items.filter((i) => !i.done).map((i) => [nameKey(i.name), i]));
  const entries = [...S.memory.values()].filter((m) => !q || m.name_key.includes(q))
    .sort((a, b) => (b.times - a.times) || String(b.last_used).localeCompare(String(a.last_used)));
  const body = $("#pastBody"); body.replaceChildren();
  $("#pastEdit").textContent = S.pastEdit ? "Valmis" : "Muokkaa";
  if (!entries.length) return body.append(h("p", { class: "hint" }, q ? "Ei osumia." : "Kaikki listalle lisätyt tuotteet tallentuvat tänne, niin ne on helppo lisätä uudelleen."));
  const order = normOrder(layout().categories);
  const by = new Map();
  for (const m of entries) { const c = resolve(m.name, m.emoji, m.category).cat; (by.get(c) || by.set(c, []).get(c)).push(m); }
  for (const id of [...new Set(order)]) {
    const ms = by.get(id); if (!ms) continue;
    body.append(h("div", { class: "group" }, h("h4", null, `${catOf(id).emoji} ${catOf(id).label}`),
      h("div", { class: "chips" }, ms.map((m) => {
        const cur = onList.get(m.name_key), on = !!cur, e = resolve(m.name, m.emoji, m.category).emoji;
        const mark = on && !S.pastEdit ? (qtyOf(cur) > 1 ? ` ×${qtyOf(cur)}` : " ✓") : "";
        return h("button", { class: "chip" + (on ? " on" : ""), type: "button", title: on ? "Napauta lisätäksesi määrää" : null,
          onclick: () => (S.pastEdit ? forget(m) : addNames([{ name: m.name, qty: 1 }])) },
          e, " ", m.name, mark, S.pastEdit ? h("span", { class: "x" }, "✕") : null);
      }))));
  }
}
async function forget(m) {
  S.memory.delete(m.name_key); renderPast();
  await run(() => api.deleteMemory(m.name_key));
}
function renderSuggest() {
  const q = nameKey($("#addInput").value || ""), box = $("#suggest"); box.replaceChildren();
  if (!q) return;
  const onList = new Set(S.items.filter((i) => !i.done).map((i) => nameKey(i.name)));
  [...S.memory.values()].filter((m) => m.name_key.includes(q) && !onList.has(m.name_key))
    .sort((a, b) => (b.name_key.startsWith(q) - a.name_key.startsWith(q)) || b.times - a.times).slice(0, 6)
    .forEach((m) => box.append(h("button", { class: "chip", type: "button",
      onclick: () => { $("#addInput").value = ""; renderSuggest(); addNames([{ name: m.name, qty: 1 }]); } },
      resolve(m.name, m.emoji, m.category).emoji, " ", m.name)));
}
function render() {
  $("#hhName").textContent = S.hh?.name || "Ostoslista";
  $("#layoutName").textContent = layout().name;
  const who = $("#whoami"), label = userLabel(); who.hidden = !label;
  who.textContent = label; who.title = label ? `Kirjautunut: ${label}` : "";
  renderList(); renderPast();
}

/* ------------------------------------------------------------ item editing */
function editItem(id) {
  const it = S.items.find((i) => i.id === id); if (!it) return;
  const d = { name: it.name, emoji: it.emoji, category: it.category, quantity: qtyOf(it) };
  openSheet("Muokkaa tuotetta", (root, ctx) => {
    const r = resolve(d.name, d.emoji, d.category);
    root.append(
      h("div", { class: "bigemo" }, r.emoji),
      h("div", { class: "field" }, h("label", null, "Nimi"),
        h("input", { value: d.name, maxlength: 80, oninput: (e) => (d.name = e.target.value) })),
      h("div", { class: "field" }, h("label", null, "Määrä"),
        h("input", { type: "number", inputmode: "numeric", min: 1, max: 999, step: 1, value: d.quantity, oninput: (e) => (d.quantity = clampQty(e.target.value)) })),
      h("div", { class: "field" }, h("label", null, "Emoji ", h("span", { class: "hint" }, d.emoji ? "(oma valinta)" : "(automaattinen)")),
        h("div", { class: "egrid" }, EMOJI_SET.map((em) => h("button", { type: "button", class: em === d.emoji ? "sel" : "", onclick: () => { d.emoji = em; ctx.redo(); } }, em))),
        h("div", { class: "btnrow" },
          h("input", { placeholder: "…tai kirjoita oma emoji", maxlength: 8, onchange: (e) => { const v = e.target.value.trim(); if (v) { d.emoji = v; ctx.redo(); } } }),
          h("button", { class: "ghost", type: "button", onclick: () => { d.emoji = null; ctx.redo(); } }, "Automaattinen"))),
      h("div", { class: "field" }, h("label", null, "Osasto kaupassa"),
        h("select", { onchange: (e) => { d.category = e.target.value || null; } },
          h("option", { value: "", selected: !d.category }, `Automaattinen (${catOf(guess(d.name)?.cat || "muu").label})`),
          catList.map((c) => h("option", { value: c.id, selected: d.category === c.id }, `${c.emoji} ${c.label}`)))),
      h("p", { class: "hint" }, "Valinnat muistetaan tälle tuotteelle jatkossa."),
      h("div", { class: "btnrow" },
        h("button", { class: "ghost danger", type: "button", onclick: () => { ctx.close(); removeItem(it); } }, "Poista"),
        h("button", { class: "primary", type: "button", onclick: () => { ctx.close(); saveItem(it, d); } }, "Tallenna")));
  });
}
async function saveItem(it, d) {
  const name = cleanName(d.name) || it.name;
  Object.assign(it, { name, emoji: d.emoji, category: d.category, quantity: clampQty(d.quantity) });
  const k = nameKey(name);
  const m = S.memory.get(k) || { name_key: k, name, times: 1, last_used: new Date().toISOString() };
  m.emoji = d.emoji; m.category = d.category; S.memory.set(k, m);
  render();
  await run(async () => { await api.updateItem(it.id, { name, emoji: d.emoji, category: d.category, quantity: it.quantity }); await api.upsertMemory([m]); });
}

// Vedä ja pudota (.lrow-rivit, data-id). Tartu ⠿-kahvasta heti, hiirellä mistä tahansa rivin kohdasta vetämällä,
// kosketuksella rivistä pitkällä painalluksella. Rivi seuraa osoitinta, muut liukuvat tieltä animoituna, ja lista
// vierii itsestään reunoilla. DOM-järjestys ei muutu vedon aikana: lopuksi onDone(ids) saa uuden järjestyksen.
// Näppäimistö: kahva kohdistettuna ↑/↓ siirtää riviä.
function makeSortable(container, onDone) {
  let drag = null;
  const rowsOf = () => [...container.children].filter((r) => r.classList.contains("lrow"));
  const finish = (ids, focusId) => {
    onDone(ids);
    if (focusId) requestAnimationFrame(() => dlg.querySelector(`.lrow[data-id="${CSS.escape(focusId)}"] .grip`)?.focus());
  };

  const begin = (row, e) => {
    const rows = rowsOf(), from = rows.indexOf(row);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const gap = rows.length > 1 ? rects[1].top - rects[0].bottom : 8;
    drag = { row, rows, from, to: from, rects, shift: rects[from].height + gap, startY: e.clientY, y: e.clientY,
      scroll0: dlg.scrollTop, pid: e.pointerId, raf: 0 };
    try { container.setPointerCapture(e.pointerId); } catch { /* osoitin ei enää aktiivinen */ }
    row.classList.add("dragging"); container.classList.add("sorting");
    navigator.vibrate?.(12);
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onCancel);
    place(); drag.raf = requestAnimationFrame(autoScroll);
  };

  // Laskee kohdepaikan ja siirtää rivejä transformilla. Koordinaatit sisällön mukaan, jotta vieritys ei sotke laskua.
  const place = () => {
    const d = drag, R = d.rects, n = R.length;
    let dy = d.y - d.startY + dlg.scrollTop - d.scroll0;
    dy = Math.max(R[0].top - R[d.from].top, Math.min(R[n - 1].bottom - R[d.from].bottom, dy));
    const mid = R[d.from].top + R[d.from].height / 2 + dy;
    let to = 0;
    for (let i = 0; i < n; i++) if (i !== d.from && R[i].top + R[i].height / 2 < mid) to++;
    d.to = to; d.dy = dy;
    d.rows.forEach((r, i) => {
      if (i === d.from) { r.style.transform = `translateY(${dy}px) scale(1.02)`; return; }
      const off = d.from < to && i > d.from && i <= to ? -d.shift : to < d.from && i >= to && i < d.from ? d.shift : 0;
      r.style.transform = off ? `translateY(${off}px)` : "";
    });
    // Järjestysnumerot päivittyvät vedon aikana.
    const order = d.rows.map((_, i) => i).filter((i) => i !== d.from); order.splice(to, 0, d.from);
    order.forEach((ri, pos) => { const num = d.rows[ri].querySelector(".num"); if (num) num.textContent = `${pos + 1}.`; });
  };

  const autoScroll = () => {
    if (!drag) return;
    const box = dlg.getBoundingClientRect(), edge = 70, y = drag.y;
    const v = y < box.top + edge ? -(box.top + edge - y) : y > box.bottom - edge ? y - (box.bottom - edge) : 0;
    if (v) { const before = dlg.scrollTop; dlg.scrollTop += Math.max(-18, Math.min(18, v / 3)); if (dlg.scrollTop !== before) place(); }
    drag.raf = requestAnimationFrame(autoScroll);
  };

  const onMove = (e) => { if (!drag || e.pointerId !== drag.pid) return; e.preventDefault(); drag.y = e.clientY; place(); };

  const end = (commit) => {
    const d = drag; if (!d) return;
    drag = null; cancelAnimationFrame(d.raf);
    window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onCancel);
    const ids = d.rows.map((r) => r.dataset.id), id = ids[d.from];
    const moved = commit && d.to !== d.from;
    // Pudotettu rivi liukuu paikalleen ennen uudelleenpiirtoa.
    const R = d.rects, target = !moved ? 0 : d.to > d.from ? R[d.to].bottom - R[d.from].bottom : R[d.to].top - R[d.from].top;
    d.row.classList.add("settling"); d.row.style.transform = `translateY(${target}px)`;
    if (!moved) d.rows.forEach((r) => { if (r !== d.row) r.style.transform = ""; });
    setTimeout(() => {
      container.classList.remove("sorting");
      d.rows.forEach((r) => { r.classList.remove("dragging", "settling"); r.style.transform = ""; });
      if (moved) { ids.splice(d.from, 1); ids.splice(d.to, 0, id); finish(ids); }
      else d.rows.forEach((r, i) => { const num = r.querySelector(".num"); if (num) num.textContent = `${i + 1}.`; });
    }, 160);
  };
  const onUp = (e) => { if (drag && e.pointerId === drag.pid) end(true); };
  const onCancel = (e) => { if (drag && e.pointerId === drag.pid) end(false); };

  container.addEventListener("pointerdown", (e) => {
    if (drag || e.button > 0) return;
    const row = e.target.closest?.(".lrow"); if (!row || !container.contains(row)) return;
    if (e.target.closest(".grip")) { e.preventDefault(); begin(row, e); return; }
    if (e.target.closest("button, input, select, a")) return;
    // Muualla rivillä: hiirellä veto alkaa 5 px liikkeen jälkeen, kosketuksella pitkästä painalluksesta (ilman liikettä = ei vieritystä).
    const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId, touch = e.pointerType !== "mouse";
    let last = e;
    const stop = () => { clearTimeout(timer); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    const mv = (ev) => {
      if (ev.pointerId !== pid) return; last = ev;
      const dist = Math.hypot(ev.clientX - x0, ev.clientY - y0);
      if (touch) { if (dist > 8) stop(); } else if (dist > 5) { stop(); begin(row, { clientY: y0, pointerId: pid }); drag.y = ev.clientY; place(); }
    };
    const timer = touch ? setTimeout(() => { stop(); begin(row, last); }, 300) : 0;
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", stop); window.addEventListener("pointercancel", stop);
  });
  // Kosketusvieritys estetään vain vedon aikana; pitkä painallus ei avaa valikkoa.
  container.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
  container.addEventListener("contextmenu", (e) => { if (e.target.closest(".lrow") && !e.target.closest("input, select")) e.preventDefault(); });

  container.addEventListener("keydown", (e) => {
    const grip = e.target.closest?.(".grip"); if (!grip || drag) return;
    const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0; if (!dir) return;
    e.preventDefault();
    const ids = rowsOf().map((r) => r.dataset.id), id = grip.closest(".lrow").dataset.id, i = ids.indexOf(id), j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]]; finish(ids, id);
  });
}

/* ------------------------------------------------------------ product groups */
// c = muokattava ryhmä (null = uusi). done({ added | removed }) palaa kutsujalle, joka avaa edellisen näkymän uudelleen.
function editCategory(c, done) {
  const isNew = !c;
  const d = c ? { id: c.id, label: c.label, emoji: c.emoji, builtin: c.builtin }
    : { id: "c_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16), label: "", emoji: "🛒", builtin: false };
  const err = h("div", { class: "err" });
  openSheet(isNew ? "Uusi tuoteryhmä" : "Muokkaa tuoteryhmää", (root, ctx) => {
    const labelIn = h("input", { value: d.label, maxlength: 40, placeholder: "Esim. Lemmikit", oninput: (e) => (d.label = e.target.value) });
    appendAll(root,
      h("div", { class: "bigemo" }, d.emoji),
      h("div", { class: "field" }, h("label", null, "Nimi"), labelIn),
      h("div", { class: "field" }, h("label", null, "Emoji"),
        h("div", { class: "egrid" }, EMOJI_SET.map((em) => h("button", { type: "button", class: em === d.emoji ? "sel" : "", onclick: () => { d.emoji = em; ctx.redo(); } }, em))),
        h("input", { placeholder: "…tai kirjoita oma emoji", maxlength: 8, onchange: (e) => { const v = e.target.value.trim(); if (v) { d.emoji = v; ctx.redo(); } } })),
      err,
      h("div", { class: "btnrow" },
        h("button", { class: "primary", type: "button", onclick: save }, "Tallenna"),
        h("button", { class: "ghost", type: "button", onclick: () => done() }, "Peruuta")),
      !isNew && d.id !== "muu" ? h("button", { class: "ghost danger", type: "button", onclick: remove }, "Poista tuoteryhmä") : null,
      !isNew && d.id !== "muu" ? h("p", { class: "hint" }, "Poistetun ryhmän tuotteet siirtyvät ryhmään Muut. Tuotteet eivät katoa.") : null);
    if (isNew) labelIn.focus();
  });
  async function save() {
    const label = cleanName(d.label).slice(0, 40);
    if (!label) { err.textContent = "Anna ryhmälle nimi"; return; }
    const row = { key: d.id, label, emoji: d.emoji || "🛒", deleted: false };
    const i = S.cats.findIndex((x) => x.key === d.id);
    if (i >= 0) S.cats[i] = { ...S.cats[i], ...row }; else S.cats.push({ ...row, created_at: new Date().toISOString() });
    rebuildCats(); render(); done(isNew ? { added: d.id } : undefined);
    await run(() => api.saveCategory(row));
    toast("Tuoteryhmä tallennettu");
  }
  async function remove() {
    const r = await choose("Poista tuoteryhmä", `Ryhmän "${d.label}" tuotteet siirtyvät ryhmään Muut.`,
      [{ label: "Poista", value: "del", primary: true }, { label: "Peruuta", value: null }]);
    if (r !== "del") return done();
    const info = { key: d.id, label: d.label, emoji: d.emoji, builtin: d.builtin };
    const i = S.cats.findIndex((x) => x.key === d.id);
    if (d.builtin) { if (i >= 0) S.cats[i] = { ...S.cats[i], deleted: true }; else S.cats.push({ ...info, deleted: true, created_at: new Date().toISOString() }); }
    else if (i >= 0) S.cats.splice(i, 1);
    rebuildCats(); render(); done({ removed: d.id });
    await run(() => api.deleteCategory(info));
    toast("Tuoteryhmä poistettu");
  }
}

/* ----------------------------------------------------------- store layouts */
function openLayouts(init) {
  let sel = init?.sel ?? layout().id, draft = init?.draft ?? null;
  const load = () => {
    const l = S.layouts.find((x) => x.id === sel) || S.layouts[0];
    draft = l ? { ...l, categories: normOrder(l.categories) } : { id: null, name: "Uusi kauppa", categories: normOrder([...DEFAULT_ORDER]) };
  };
  if (draft) draft.categories = normOrder(draft.categories); else load();
  const back = () => openLayouts({ sel, draft });
  openSheet("Kaupan järjestys", (root, ctx) => {
    const move = (i, dir) => { const c = draft.categories; [c[i], c[i + dir]] = [c[i + dir], c[i]]; ctx.redo(); };
    const rows = h("div", { class: "lrows" }, draft.categories.map((id, i) => {
      const c = catOf(id);
      return h("div", { class: "lrow", "data-id": id },
        h("button", { class: "grip", type: "button", title: "Vedä siirtääksesi", "aria-label": `Siirrä vetämällä: ${c.label}` }, "⠿"),
        h("span", { class: "num" }, `${i + 1}.`),
        h("span", { class: "lbl" }, `${c.emoji} ${c.label}`),
        h("button", { type: "button", "aria-label": `Muokkaa ryhmää: ${c.label}`, title: "Muokkaa tuoteryhmää",
          onclick: () => editCategory(c, (r) => { if (r?.removed) draft.categories = draft.categories.filter((x) => x !== r.removed); back(); }) }, "✎"),
        h("button", { type: "button", disabled: i === 0, "aria-label": "Ylös", onclick: () => move(i, -1) }, "▲"),
        h("button", { type: "button", disabled: i === draft.categories.length - 1, "aria-label": "Alas", onclick: () => move(i, 1) }, "▼"));
    }));
    makeSortable(rows, (ids) => { draft.categories = ids; ctx.redo(); });
    appendAll(root,
      h("p", { class: "hint" }, "Lista järjestyy sen mukaan, missä järjestyksessä osastot tulevat vastaan kaupassa. Vedä riviä (puhelimessa paina ensin hetki pohjassa) tai ⠿-kahvasta, tai käytä nuolia. Tallenna eri kaupoille omat järjestykset."),
      h("div", { class: "field" }, h("label", null, "Kauppa"),
        h("select", { onchange: (e) => { sel = e.target.value; load(); ctx.redo(); } },
          S.layouts.map((l) => h("option", { value: l.id, selected: l.id === sel }, l.name)))),
      h("div", { class: "field" }, h("label", null, "Nimi"), h("input", { value: draft.name, maxlength: 40, oninput: (e) => (draft.name = e.target.value) })),
      rows,
      h("button", { class: "ghost", type: "button", onclick: () => editCategory(null, (r) => { if (r?.added) draft.categories.push(r.added); back(); }) }, "＋ Lisää tuoteryhmä"),
      h("div", { class: "btnrow" },
        h("button", { class: "primary", type: "button", onclick: async () => { await persist(draft.id || crypto.randomUUID()); } }, "Tallenna ja käytä"),
        h("button", { class: "ghost", type: "button", onclick: async () => { await persist(crypto.randomUUID()); } }, "Tallenna uutena")),
      S.layouts.length > 1 ? h("button", { class: "ghost danger", type: "button", onclick: async () => {
        S.layouts = S.layouts.filter((l) => l.id !== sel); S.layoutId = S.layouts[0].id; localStorage.setItem("layoutId", S.layoutId);
        const gone = sel; ctx.close(); render(); await run(() => api.deleteLayout(gone));
      } }, "Poista tämä järjestys") : null);
    async function persist(id) {
      const l = { id, name: cleanName(draft.name) || "Kauppa", categories: [...draft.categories] };
      const i = S.layouts.findIndex((x) => x.id === id);
      if (i >= 0) S.layouts[i] = l; else S.layouts.push(l);
      S.layoutId = id; localStorage.setItem("layoutId", id); ctx.close(); render();
      await run(() => api.saveLayout(l));
      toast("Tallennettu");
    }
  });
}

/* ----------------------------------------------------------------- history */
async function openHistory(openId = null) {
  openSheet("Vanhat listat", (root) => root.append(h("p", { class: "hint" }, "Ladataan…")));
  let lists;
  try { lists = await api.history(); } catch (e) { console.error(e); return toast("Historian lataus epäonnistui"); }
  openSheet("Vanhat listat", (root, ctx) => {
    if (!lists.length) return root.append(h("div", { class: "empty" }, h("span", { class: "big" }, "📜"), "Päätetyt ostokset tallentuvat tänne."));
    for (const l of lists) {
      const its = (l.items || []).sort((a, b) => Number(b.done) - Number(a.done));
      const bought = its.filter((i) => i.done).length;
      root.append(h("details", { class: "hist", open: l.id === openId },
        h("summary", null,
          h("span", { class: "htitle" }, h("b", null, l.name || DEFAULT_LIST),
            h("span", { class: "hint" }, (l.store ? `🏬 ${l.store} · ` : "") + fmtDate(l.archived_at || l.created_at))),
          h("span", { class: "hint" }, `${bought}/${its.length} ostettu`)),
        h("ul", null, its.map((i) => h("li", { class: i.done ? "" : "undone" }, resolve(i.name, i.emoji, i.category).emoji + " " + i.name + (qtyOf(i) > 1 ? ` ×${qtyOf(i)}` : "")))),
        h("div", { class: "hedit" },
          h("button", { class: "ghost", type: "button", onclick: () => { ctx.close(); addNames(its.map((i) => ({ name: i.name, qty: qtyOf(i) }))); } }, "Lisää kaikki listalle"),
          h("button", { class: "ghost", type: "button", onclick: () => editPastList(l, lists) }, "✎ Nimi ja kauppa"))));
    }
  });
}

// Vanhan listan nimen ja kaupan muokkaus; palaa sen jälkeen vanhoihin listoihin samaan listaan.
function editPastList(l, lists) {
  const f = { name: l.name || "", store: l.store || "" };
  const back = () => openHistory(l.id);
  openSheet("Muokkaa listaa", (root) => {
    appendAll(root,
      h("div", { class: "field" }, h("label", { for: "plName" }, "Listan nimi"),
        h("input", { id: "plName", value: f.name, maxlength: 60, oninput: (e) => (f.name = e.target.value) })),
      h("div", { class: "field" }, h("label", { for: "plStore" }, "Kauppa"),
        h("input", { id: "plStore", value: f.store, maxlength: 60, list: "storeOptions", placeholder: "esim. Prisma Kaleva", oninput: (e) => (f.store = e.target.value) }),
        storeOptions(lists.map((x) => x.store))),
      h("div", { class: "btnrow" },
        h("button", { class: "primary", type: "button", onclick: save }, "Tallenna"),
        h("button", { class: "ghost", type: "button", onclick: back }, "Peruuta")));
  });
  async function save() {
    const patch = { name: cleanName(f.name).slice(0, 60) || l.name || DEFAULT_LIST, store: cleanName(f.store).slice(0, 60) || null };
    if (await run(() => api.updateList(l.id, patch))) toast("Tallennettu");
    back();
  }
}

/* -------------------------------------------------------------- households */
async function switchTo(fn, okMsg) {
  try {
    S.hh = await fn(); S.pastEdit = false;
    dlg.close(); await start(); if (okMsg) toast(okMsg(S.hh));
  } catch (e) {
    console.error(e);
    toast(/invalid invite/.test(e.message || "") ? "Kutsukoodi ei kelpaa" : "Ruokakunnan vaihto epäonnistui");
  }
}
async function openHouseholds() {
  let list = [];
  try { list = await api.households(); } catch (e) { console.error(e); return toast("Ruokakuntien lataus epäonnistui"); }
  openSheet("Ruokakunnat", (root) => {
    const name = h("input", { placeholder: "Esim. Mökki", maxlength: 40 });
    const code = h("input", { placeholder: "Kutsukoodi", autocapitalize: "none", autocomplete: "off" });
    root.append(
      h("div", { class: "field" }, h("label", null, list.length === 1 ? "Ruokakuntasi" : `Ruokakuntasi (${list.length})`),
        list.map((x) => h("button", { class: "hhrow" + (x.id === S.hh.id ? " cur" : ""), type: "button",
          onclick: () => (x.id === S.hh.id ? dlg.close() : switchTo(() => api.switchHousehold(x.id), (hh) => `Ruokakunta: ${hh.name}`)) },
          h("span", null, "🏠"), h("span", { class: "em" }, x.name), x.id === S.hh.id ? h("span", { class: "me" }, "käytössä") : null))),
      h("form", { class: "field", onsubmit: (e) => { e.preventDefault(); switchTo(() => api.createHousehold(name.value), (hh) => `Luotu: ${hh.name}`); } },
        h("label", null, "Luo uusi ruokakunta"),
        h("div", { class: "copyrow" }, name, h("button", { class: "ghost", type: "submit" }, "Luo"))),
      h("form", { class: "field", onsubmit: (e) => { e.preventDefault(); if (code.value.trim()) switchTo(() => api.joinHousehold(code.value), (hh) => `Liitytty: ${hh.name}`); } },
        h("label", null, "Liity toiseen ruokakuntaan kutsukoodilla"),
        h("div", { class: "copyrow" }, code, h("button", { class: "ghost", type: "submit" }, "Liity"))),
      h("p", { class: "hint" }, "Kullakin ruokakunnalla on oma lista, omat aiemmin ostetut ja omat kaupan järjestykset. Voit myös pyytää jäsentä lisäämään sinut sähköpostilla."));
  });
}

/* ---------------------------------------------------------------- settings */
const memberErr = (e) => /last member/.test(e?.message || "") ? "Viimeistä jäsentä ei voi poistaa" : "Poistaminen epäonnistui";

async function removeMember(m, label) {
  const r = await choose("Poista jäsen",
    `Poistetaanko ${label} ruokakunnasta ${S.hh.name}? Hän ei enää näe eikä voi muokata listaa. ` +
    "Jos hän tietää kutsukoodin, hän voi liittyä takaisin, ellei koodia vaihdeta.",
    [{ label: "Poista ja vaihda kutsukoodi", value: "rotate", primary: true },
     { label: "Poista", value: "keep" }, { label: "Peruuta", value: null }]);
  if (!r) return openSettings();
  try {
    S.hh = await api.removeMember(m.user_id, r === "rotate");
    toast(r === "rotate" ? "Jäsen poistettu ja kutsukoodi vaihdettu" : "Jäsen poistettu");
  } catch (e) { console.error(e); toast(memberErr(e)); }
  openSettings();
}

async function leaveHousehold() {
  const r = await choose("Poistu ruokakunnasta",
    `Et näe enää ruokakunnan ${S.hh.name} listaa. Pääset takaisin vain kutsukoodilla tai jos joku jäsen lisää sinut.`,
    [{ label: "Poistu", value: true, primary: true }, { label: "Peruuta", value: null }]);
  if (!r) return openSettings();
  try {
    await api.removeMember(S.user.id);
    localStorage.removeItem("householdId");
    location.reload();
  } catch (e) { console.error(e); toast(memberErr(e)); openSettings(); }
}

function openSettings() {
  openSheet("Ruokakunta & asetukset", (root, ctx) => {
    const inbox = cfg.INBOX_DOMAIN ? `${S.hh.inbox_token}@${cfg.INBOX_DOMAIN}` : null;
    const link = `${location.origin}${location.pathname}?join=${S.hh.invite_code}`;
    const rename = h("input", { value: S.hh.name, maxlength: 40 });
    const membersBox = h("div", { class: "field" }, h("span", { class: "hint" }, "Ladataan…"));
    const pendingBox = h("div", { class: "field" });
    const addEmail = h("input", { type: "email", placeholder: "henkilo@example.com", autocomplete: "off", inputmode: "email" });
    const addMsg = h("span", { class: "hint" });
    const refreshMembers = async () => {
      try {
        const [ms, ps] = await Promise.all([api.members(), api.pendingMembers()]);
        const many = ms.length > 1;
        membersBox.replaceChildren(...ms.map((m) => {
          const me = m.user_id === S.user?.id, label = m.email || "(ei sähköpostia)";
          return h("div", { class: "member" },
            h("span", null, "👤"), h("span", { class: "em" }, label),
            me ? h("span", { class: "me" }, "sinä") : null,
            many && !me ? h("button", { class: "del", type: "button", title: "Poista jäsen", "aria-label": `Poista jäsen: ${label}`,
              onclick: () => removeMember(m, label) }, "✕") : null);
        }),
          h("span", { class: "hint" }, ms.length === 1 ? "1 jäsen" : `${ms.length} jäsentä`),
          many ? h("button", { class: "ghost danger", type: "button", onclick: leaveHousehold }, "Poistu ruokakunnasta") : null);
        pendingBox.replaceChildren(...ps.map((p) => h("div", { class: "member" },
          h("span", null, "⏳"), h("span", { class: "em" }, p.email), h("span", { class: "me" }, "liittyy kirjautuessaan"),
          h("button", { class: "del", type: "button", "aria-label": `Peruuta: ${p.email}`, onclick: async () => {
            try { await api.removePending(p.email); } catch (e) { console.error(e); toast("Peruutus epäonnistui"); }
            refreshMembers(); } }, "✕"))));
      } catch (e) { console.error(e); membersBox.replaceChildren(h("span", { class: "hint" }, "Jäsenten lataus epäonnistui")); }
    };
    const submitAdd = async (e) => {
      e.preventDefault();
      const email = addEmail.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { addMsg.textContent = "Tarkista sähköpostiosoite"; return; }
      addMsg.textContent = "Lisätään…";
      try {
        await api.addMember(email); addEmail.value = "";
        addMsg.textContent = "Lisätty. Jos henkilöllä ei ole vielä tunnusta, hän liittyy automaattisesti kirjautuessaan tällä osoitteella.";
        await refreshMembers();
      } catch (err) { console.error(err); addMsg.textContent = "Lisääminen epäonnistui"; }
    };
    root.append(
      h("div", { class: "field" }, h("label", null, "Kirjautunut käyttäjä"),
        h("div", { class: "member" }, h("span", null, "👤"), h("span", { class: "em" }, userLabel() || "tuntematon"))),
      h("div", { class: "field" }, h("label", null, "Ruokakunnan jäsenet"), membersBox, pendingBox),
      h("form", { class: "field", onsubmit: submitAdd },
        h("label", null, "Lisää jäsen sähköpostilla (ei kutsua)"),
        h("div", { class: "copyrow" }, addEmail, h("button", { class: "ghost", type: "submit" }, "Lisää")),
        addMsg),
      h("div", { class: "field" }, h("label", null, "Ruokakunnan nimi"),
        h("div", { class: "copyrow" }, rename, h("button", { class: "ghost", type: "button", onclick: async () => {
          const n = cleanName(rename.value); if (!n) return; S.hh.name = n; render(); await run(() => api.renameHousehold(n)); toast("Nimi tallennettu"); } }, "Tallenna"))),
      h("div", { class: "field" }, h("label", null, "Kutsu perheenjäsen (kutsulinkki)"),
        h("div", { class: "copyrow" }, h("input", { value: link, readonly: true, onfocus: (e) => e.target.select() }),
          h("button", { class: "ghost", type: "button", onclick: () => copy(link) }, "Kopioi")),
        h("span", { class: "hint" }, `Tai kutsukoodi: ${S.hh.invite_code}`)),
      h("div", { class: "field" }, h("label", null, "✉️ Sähköpostilaatikko, lähetä tuotteet listalle"),
        inbox ? h("div", { class: "copyrow" }, h("input", { value: inbox, readonly: true, onfocus: (e) => e.target.select() }),
            h("button", { class: "ghost", type: "button", onclick: () => copy(inbox) }, "Kopioi"))
          : h("span", { class: "hint" }, api.demo ? "Ei käytössä demotilassa." : "Aseta INBOX_DOMAIN tiedostoon config.js (ks. README)."),
        h("span", { class: "hint" }, "Yksi tuote per rivi (tai pilkulla erotettuna) viestin tekstissä. Jos teksti on tyhjä, käytetään otsikkoa.")),
      h("button", { class: "ghost danger", type: "button", onclick: async () => { ctx.close(); await api.signOut(); location.reload(); } }, api.demo ? "Tyhjennä demotiedot" : "Kirjaudu ulos"));
    if (!api.demo && !S.user?.user_metadata?.guest) {
      const pw = h("input", { type: "password", placeholder: "Uusi salasana (vähintään 8 merkkiä)", autocomplete: "new-password" });
      const pwMsg = h("span", { class: "hint" });
      const pwForm = h("form", { class: "field", onsubmit: async (e) => {
        e.preventDefault();
        if (pw.value.length < 8) { pwMsg.textContent = "Salasanassa on oltava vähintään 8 merkkiä"; return; }
        pwMsg.textContent = "Tallennetaan…";
        try { await api.setPassword(pw.value); pw.value = ""; pwMsg.textContent = "Salasana tallennettu. Voit nyt kirjautua sähköpostilla ja salasanalla."; }
        catch (err) { console.error(err); pwMsg.textContent = /same|different/i.test(err.message || "") ? "Uuden salasanan pitää poiketa vanhasta" : "Salasanan tallennus epäonnistui. Kirjaudu uudelleen ja yritä sitten."; }
      } },
        h("label", null, "Salasana (aseta tai vaihda)"),
        h("div", { class: "copyrow" }, pw, h("button", { class: "ghost", type: "submit" }, "Tallenna")),
        pwMsg);
      root.children[0].after(pwForm);
    }
    refreshMembers();
  });
}

/* ------------------------------------------------------- login / onboarding */
function showScreen(...kids) {
  $("#app").hidden = true; const s = $("#screen"); s.hidden = false;
  s.replaceChildren(h("div", { class: "panel" }, ...kids));
}
function loginScreen() {
  const err = h("div", { class: "err" }), note = h("div", { class: "hint" });
  const email = h("input", { type: "email", placeholder: "sähköpostiosoite", autocomplete: "email", inputmode: "email" });
  const password = h("input", { type: "password", placeholder: "salasana (vähintään 8 merkkiä)", autocomplete: "current-password" });
  const hhName = h("input", { placeholder: "Ruokakunnan nimi (kun luot uuden)", maxlength: 40, autocomplete: "off" });
  const authErr = (m = "") => {
    if (/invalid login credentials/i.test(m)) return "Väärä sähköposti tai salasana";
    if (/email not confirmed/i.test(m)) return "Vahvista ensin sähköpostisi: avaa viestissä oleva linkki ja kirjaudu sitten.";
    if (/rate limit/i.test(m)) return "Sähköpostien lähetysraja on täynnä. Yritä myöhemmin uudelleen tai jatka alla ilman sähköpostia.";
    if (/email_taken|already registered|already been registered/i.test(m)) return "Tällä sähköpostilla on jo tunnus. Kirjaudu sisään tai käytä sähköpostikoodia.";
    if (/too_many_requests/.test(m)) return "Liian monta uutta tunnusta juuri nyt. Yritä myöhemmin uudelleen.";
    if (/invalid_email/.test(m)) return "Tarkista sähköpostiosoite";
    if (/invalid_password/.test(m)) return "Salasanassa on oltava 8–72 merkkiä";
    if (/signup_failed|create_failed/.test(m)) return "Ruokakunnan luonti epäonnistui. Yritä uudelleen.";
    if (/password/i.test(m) && /(short|least|weak|character)/i.test(m)) return "Salasana on liian lyhyt tai heikko";
    return m || "Jokin meni pieleen";
  };
  const go = async (fn) => { err.textContent = ""; note.textContent = ""; try { await fn(); } catch (e) { err.textContent = authErr(e.message || String(e)); } };
  const needCreds = () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) { err.textContent = "Tarkista sähköpostiosoite"; return false; }
    if (password.value.length < 8) { err.textContent = "Salasanassa on oltava vähintään 8 merkkiä"; return false; }
    return true;
  };
  const stepCode = (addr) => {
    const code = h("input", { placeholder: "Koodi sähköpostista", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 10 });
    showScreen(h("div", { class: "logo" }, "📬"), h("h1", null, "Syötä koodi"), h("p", { class: "hint" }, `Lähetimme kirjautumiskoodin osoitteeseen ${addr}.`), code,
      h("button", { class: "primary", type: "button", onclick: () => go(async () => { await api.verify(addr, code.value.trim()); await boot(); }) }, "Kirjaudu"), err,
      h("button", { class: "linkish", type: "button", onclick: loginScreen }, "← Vaihda osoite"));
    code.focus();
  };
  const code = h("input", { placeholder: "Kutsukoodi", autocapitalize: "none", autocomplete: "off", value: localStorage.getItem("pendingJoin") || "" });
  const guestName = h("input", { placeholder: "Nimesi (valinnainen)", maxlength: 40, autocomplete: "nickname" });
  const joinErr = {
    invalid_code: "Kutsukoodi ei kelpaa",
    too_many_guests: "Ruokakunnassa on jo liian monta ilman sähköpostia liittynyttä",
    too_many_requests: "Liian monta uutta tunnusta juuri nyt. Yritä myöhemmin uudelleen.",
  };
  const goCode = async () => {
    err.textContent = ""; if (!code.value.trim()) { err.textContent = "Kirjoita kutsukoodi"; return; }
    try { await api.joinWithCode(code.value, guestName.value); localStorage.removeItem("pendingJoin"); await boot(); }
    catch (e) { err.textContent = joinErr[e.message] || "Kirjautuminen kutsukoodilla epäonnistui"; }
  };
  const form = h("form", { onsubmit: (e) => { e.preventDefault(); signIn(); } });
  const signIn = () => go(async () => { if (!needCreds()) return; await api.signInPassword(email.value.trim(), password.value); await boot(); });
  const signUp = () => go(async () => {
    if (!needCreds()) return;
    await api.signUp(email.value.trim(), password.value, hhName.value);
    await boot();
  });
  form.append(email, password, hhName,
    h("button", { class: "primary", type: "submit" }, "Kirjaudu"),
    h("button", { class: "ghost", type: "button", onclick: signUp }, "Luo ruokakunta"));
  showScreen(h("img", { class: "logo", src: "icon.svg", alt: "" }), h("h1", null, "Ostoslista"), h("p", { class: "hint" }, "Kirjaudu sähköpostilla ja salasanalla tai luo uusi ruokakunta."), form, note, err,
    h("div", { class: "or" }, "tai ilman salasanaa"),
    h("button", { class: "ghost", type: "button", onclick: () => go(async () => { const a = email.value.trim(); if (!a) { err.textContent = "Kirjoita sähköpostiosoite ylös"; return; } await api.sendCode(a); stepCode(a); }) }, "Lähetä kirjautumiskoodi sähköpostiin"),
    h("p", { class: "hint" }, "Unohtuiko salasana? Kirjaudu koodilla ja aseta uusi salasana asetuksissa (⚙️)."),
    h("div", { class: "or" }, "tai ilman sähköpostia"), guestName,
    code, h("button", { class: "ghost", type: "button", onclick: goCode }, "Jatka kutsukoodilla"),
    h("p", { class: "hint" }, "Ilman sähköpostia kirjautuminen säilyy vain tällä laitteella. Jos selaimen tiedot tyhjenevät, takaisin pääsee vain ruokakunnan kutsukoodilla."));
}
function setupScreen() {
  const err = h("div", { class: "err" });
  const name = h("input", { placeholder: "Esim. Virtasen perhe", maxlength: 40 });
  const code = h("input", { placeholder: "Kutsukoodi", autocapitalize: "none", value: localStorage.getItem("pendingJoin") || "" });
  const go = async (fn) => { err.textContent = ""; try { S.hh = await fn(); localStorage.removeItem("pendingJoin"); await start(); } catch (e) { err.textContent = /invalid invite/.test(e.message) ? "Kutsukoodi ei kelpaa" : e.message; } };
  showScreen(h("div", { class: "logo" }, "🏠"), h("h1", null, "Ruokakunta"), h("p", { class: "hint" }, "Lista jaetaan ruokakunnan jäsenten kesken."),
    code, h("button", { class: "primary", type: "button", onclick: () => go(() => api.joinHousehold(code.value)) }, "Liity kutsukoodilla"),
    h("div", { class: "or" }, "tai"), name,
    h("button", { class: "ghost", type: "button", onclick: () => go(() => api.createHousehold(name.value)) }, "Luo uusi ruokakunta"), err);
}

/* -------------------------------------------------------------------- boot */
async function start() {
  $("#screen").hidden = true; $("#app").hidden = false; $("#demoBanner").hidden = !api.demo;
  await reload(); api.subscribe(scheduleReload);
}
async function boot() {
  try {
    if (!api) api = cfg.SUPABASE_URL ? await makeSupabase(cfg) : makeLocal();
    const user = await api.user();
    if (!user) return loginScreen();
    S.user = user;
    // Kutsulinkki liittää aina, myös jos käyttäjällä on jo toinen ruokakunta.
    const join = localStorage.getItem("pendingJoin");
    if (join) { try { S.hh = await api.joinHousehold(join); } catch (e) { console.error(e); } localStorage.removeItem("pendingJoin"); }
    if (!S.hh) S.hh = await api.household();
    if (!S.hh) return setupScreen();
    await start();
  } catch (e) {
    console.error(e); showScreen(h("h1", null, "Hups"), h("p", null, "Yhteys taustapalveluun epäonnistui: " + (e.message || e)),
      h("button", { class: "primary", type: "button", onclick: () => location.reload() }, "Yritä uudelleen"));
  }
}

/* ------------------------------------------------------------------ wiring */
const joinParam = new URLSearchParams(location.search).get("join");
if (joinParam) { localStorage.setItem("pendingJoin", joinParam); history.replaceState(null, "", location.pathname); }

$("#addForm").addEventListener("submit", (e) => {
  e.preventDefault(); const i = $("#addInput");
  const names = i.value.split(/[,;\n]/); i.value = ""; renderSuggest(); addNames(names); i.focus();
});
$("#addInput").addEventListener("input", renderSuggest);
$("#pastSearch").addEventListener("input", renderPast);
$("#pastEdit").onclick = () => { S.pastEdit = !S.pastEdit; renderPast(); };
$("#hhName").onclick = openHouseholds;
$("#layoutBtn").onclick = () => openLayouts();
$("#historyBtn").onclick = () => openHistory();
$("#listName").addEventListener("change", renameActiveList);
$("#listName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); e.target.blur(); }
  else if (e.key === "Escape") { e.target.value = S.list?.name || DEFAULT_LIST; e.target.blur(); }
});
$("#listName").addEventListener("focus", (e) => e.target.select());
$("#settingsBtn").onclick = openSettings;
$("#finishBtn").onclick = finishShopping;
const setTab = (t) => { S.tab = t; $("#main").dataset.tab = t; $("#tabList").classList.toggle("on", t === "list"); $("#tabPast").classList.toggle("on", t === "past"); };
$("#tabList").onclick = () => setTab("list");
$("#tabPast").onclick = () => setTab("past");
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.hh && !pending) reload().catch(console.error); });

if ("serviceWorker" in navigator && location.protocol.startsWith("http") && location.hostname !== "localhost") navigator.serviceWorker.register("sw.js").catch(() => {});
boot();
