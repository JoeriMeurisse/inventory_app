"use strict";

// ---------- config (stored on device) ----------
const CFG = {
  get url() { return localStorage.getItem("pantry.url") || ""; },
  set url(v) { localStorage.setItem("pantry.url", v); },
  get secret() { return localStorage.getItem("pantry.secret") || ""; },
  set secret(v) { localStorage.setItem("pantry.secret", v); },
  get ok() { return this.url && this.secret; },
};

let state = { items: [], categories: [], shopping_list: [], putaway: [] };
let currentTab = "dashboard";

// ---------- API ----------
async function call(op, payload = {}) {
  const res = await fetch(CFG.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + CFG.secret },
    body: JSON.stringify({ op, ...payload }),
  });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return res.json();
}

// A tap action goes through the SAME engine the voice path uses.
async function apply(action) {
  const r = await call("apply", { actions: [action] });
  await refresh();
  return r;
}

// ---------- toast ----------
let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 3200);
}

// ---------- helpers ----------
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const JARS = [
  ["full", "Full"], ["three_quarter", "¾"], ["half", "Half"],
  ["quarter", "¼"], ["low", "Low"], ["empty", "Empty"],
];
const jarLabel = (j) => (JARS.find((x) => x[0] === j) || ["", "—"])[1];
const STATUS_LABEL = { in_stock: "In stock", low: "Low", out: "Out" };
const LOC = [
  ["pantry", "Pantry"], ["fridge", "Fridge"], ["freezer", "Freezer"],
  ["bathroom", "Bathroom"], ["household", "Household"], ["other", "Other"],
];
const locLabel = (v) => (LOC.find((x) => x[0] === v) || [v, v])[1];
const RULES = [["low", "When low"], ["out", "When out"], ["never", "Never (I decide)"]];
const ruleLabel = (v) => (RULES.find((x) => x[0] === v) || [v, v])[1];
const catName = (id) => { const c = state.categories.find((c) => c.id === id); return c ? c.name : ""; };
const ageText = (d) => d == null ? "" : d === 0 ? "checked today" : `checked ${d} day${d === 1 ? "" : "s"} ago`;

// ---------- data refresh ----------
async function refresh() {
  try { state = await call("state"); render(); }
  catch (e) { toast("Couldn't reach the server. Check your connection."); console.error(e); }
}

// ---------- rendering ----------
function render() {
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("active", t.dataset.tab === currentTab));
  $("#screen-title").textContent =
    { dashboard: "Dashboard", inventory: "Inventory", shopping: "Shopping", items: "Items" }[currentTab];
  const el = $("#screen");
  if (currentTab === "dashboard") el.innerHTML = viewDashboard();
  else if (currentTab === "inventory") el.innerHTML = viewInventory();
  else if (currentTab === "shopping") el.innerHTML = viewShopping();
  else if (currentTab === "items") el.innerHTML = viewItems();
}

function viewDashboard() {
  const out = state.items.filter((i) => i.status === "out");
  const low = state.items.filter((i) => i.status === "low");
  const stale = state.items.filter((i) => i.is_stale);
  const toBuy = state.shopping_list.filter((s) => !s.checked).length;
  const pa = state.putaway.length;

  let h = "";
  if (pa > 0) {
    h += `<button class="big-card" data-act="open-putaway">
      <span>Put away groceries<br><span class="muted" style="color:#dcfce7">Tell me how much you added</span></span>
      <span class="count">${pa}</span></button>`;
  }
  h += `<div class="stat-row">
    <div class="stat out"><div class="n">${out.length}</div><div class="l">Out</div></div>
    <div class="stat low"><div class="n">${low.length}</div><div class="l">Low</div></div>
    <div class="stat"><div class="n">${toBuy}</div><div class="l">To buy</div></div>
  </div>`;

  if (stale.length) {
    h += `<div class="section-title">Check these levels (${stale.length})</div>`;
    h += `<p class="muted" style="margin:0 4px 8px">These haven't been updated in a while — confirm they're still right.</p>`;
    h += stale.map((i) => inventoryRow(i, true)).join("");
  }
  if (out.length) {
    h += `<div class="section-title">Out of stock</div>`;
    h += out.map(simpleStatusRow).join("");
  }
  if (low.length) {
    h += `<div class="section-title">Running low</div>`;
    h += low.map(simpleStatusRow).join("");
  }
  if (!out.length && !low.length && !stale.length && pa === 0) {
    h += `<div class="empty">Everything's stocked up and up to date. 🎉</div>`;
  }
  return h;
}

function simpleStatusRow(i) {
  return `<div class="row">
    <div class="row-head">
      <div><div class="row-name">${esc(i.name)}</div>
        <div class="row-sub">${locLabel(i.location)}${i.tracking_type === "bulk" ? " · " + jarLabel(i.jar_level) : ""}</div></div>
      <span class="pill ${i.status}">${STATUS_LABEL[i.status]}</span>
    </div>
    <div class="controls">
      <button class="btn sm" data-set-status="in_stock" data-id="${i.id}">Got it</button>
      <button class="btn sm" data-add-list data-id="${i.id}">Add to list</button>
    </div>
  </div>`;
}

function viewInventory() {
  let h = "";
  for (const [loc] of LOC) {
    const items = state.items.filter((i) => i.location === loc);
    if (!items.length) continue;
    h += `<div class="section-title">${locLabel(loc)}</div>`;
    h += items.map((i) => inventoryRow(i)).join("");
  }
  if (!state.items.length) h += `<div class="empty">No items yet. Add some on the Items tab or by voice.</div>`;
  return h;
}

// `stale` adds the "last checked" note + a Still-accurate button.
function inventoryRow(i, stale = false) {
  const cat = catName(i.category_id);
  let body = `<div class="row-head">
    <div><div class="row-name">${esc(i.name)}</div>
      <div class="row-sub">${locLabel(i.location)}${cat ? " · " + esc(cat) : ""}${stale && i.days_since != null ? " · " + ageText(i.days_since) : ""}</div></div>
    <span class="pill ${i.status}">${STATUS_LABEL[i.status]}</span>
  </div>`;

  if (i.tracking_type === "bulk") {
    const seg = JARS.map(([v, lbl]) =>
      `<button class="${i.jar_level === v ? "active" : ""}" data-jar="${v}" data-id="${i.id}">${lbl}</button>`).join("");
    body += `<div class="row-sub" style="margin-top:10px">Jar level</div><div class="seg">${seg}</div>`;
    body += `<div class="controls" style="align-items:center">
      <span class="row-sub">Sealed packs${i.package_size ? " (" + esc(i.package_size) + ")" : ""}:</span>
      <span class="stepper">
        <button data-pack="-1" data-id="${i.id}">−</button>
        <span class="val">${i.package_count ?? 0}</span>
        <button data-pack="1" data-id="${i.id}">+</button>
      </span></div>`;
  } else {
    body += `<div class="controls" style="align-items:center">
      <span class="row-sub">On hand:</span>
      <span class="stepper">
        <button data-count="-1" data-id="${i.id}">−</button>
        <span class="val">${i.unit_count ?? 0}</span>
        <button data-count="1" data-id="${i.id}">+</button>
      </span></div>`;
  }

  body += `<div class="controls">
    <button class="btn sm ${i.status === "in_stock" ? "active" : ""}" data-set-status="in_stock" data-id="${i.id}">In stock</button>
    <button class="btn sm amber ${i.status === "low" ? "active" : ""}" data-set-status="low" data-id="${i.id}">Low</button>
    <button class="btn sm red ${i.status === "out" ? "active" : ""}" data-set-status="out" data-id="${i.id}">Out</button>
    ${stale ? `<button class="btn sm" data-confirm-level="${i.id}">✓ Still accurate</button>` : ""}
  </div>`;
  return `<div class="row">${body}</div>`;
}

function viewShopping() {
  const unchecked = state.shopping_list.filter((s) => !s.checked);
  const checked = state.shopping_list.filter((s) => s.checked);
  let h = `<div class="card">
    <div class="field"><label>Add to shopping list</label>
    <input id="add-shop-input" type="text" placeholder="e.g. Olive oil" /></div>
    <button class="btn primary" data-act="add-shop">Add</button></div>`;

  h += `<div class="section-title">To buy (${unchecked.length})</div>`;
  h += unchecked.length ? unchecked.map(shopRow).join("") : `<div class="empty">Nothing to buy right now.</div>`;

  if (checked.length) {
    h += `<div class="section-title">In the basket (${checked.length})</div>`;
    h += checked.map(shopRow).join("");
    h += `<button class="btn danger" style="width:100%;margin-top:6px" data-act="clear-checked">Clear basket</button>`;
  }
  return h;
}

function shopRow(s) {
  return `<div class="row"><div class="row-head">
    <label style="display:flex;align-items:center;gap:10px;flex:1">
      <input type="checkbox" ${s.checked ? "checked" : ""} data-shop-check="${s.id}" style="width:24px;height:24px" />
      <span class="row-name" style="${s.checked ? "text-decoration:line-through;color:var(--muted)" : ""}">${esc(s.name)}${s.qty_hint ? ' <span class="row-sub">· ' + esc(s.qty_hint) + "</span>" : ""}</span>
    </label>
    <button class="btn sm danger" data-shop-del="${s.id}">✕</button>
  </div></div>`;
}

function viewItems() {
  const catOpts = state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  const locOpts = LOC.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  let h = `<div class="card">
    <div class="field"><label>New item name</label><input id="ni-name" type="text" placeholder="e.g. Cling film" /></div>
    <div class="field"><label>Category</label><select id="ni-cat">${catOpts}</select></div>
    <div class="field"><label>Location</label><select id="ni-loc">${locOpts}</select></div>
    <div class="field"><label>Type</label>
      <select id="ni-type"><option value="simple">Simple (counted units)</option><option value="bulk">Bulk (jar + sealed packs)</option></select></div>
    <div class="field" id="ni-size-wrap" style="display:none"><label>Pack size</label><input id="ni-size" type="text" placeholder="e.g. 1 kg" /></div>
    <button class="btn primary" data-act="create-item">Add item</button>
  </div>`;
  h += `<button class="btn" style="width:100%" data-act="manage-cats">⚙︎ Manage categories</button>`;
  h += `<div class="section-title">All items (${state.items.length})</div>`;
  h += state.items.map((i) => `<div class="row"><div class="row-head">
      <div><div class="row-name">${esc(i.name)}</div>
        <div class="row-sub">${locLabel(i.location)} · ${esc(catName(i.category_id) || i.tracking_type)}${i.package_size ? " · " + esc(i.package_size) : ""}</div></div>
      <button class="btn sm danger" data-item-del="${i.id}">Delete</button>
    </div></div>`).join("");
  return h;
}

// ---------- category manager ----------
function ruleOptions(sel) {
  return RULES.map(([v, l]) => `<option value="${v}" ${v === sel ? "selected" : ""}>${l}</option>`).join("");
}
function openCategories() {
  const rows = state.categories.map((c) => `
    <div class="row" data-cat-row="${c.id}">
      <input class="cat-name" value="${esc(c.name)}" style="width:100%" />
      <div class="controls" style="align-items:center;margin-top:8px">
        <span class="row-sub">Add to list:</span>
        <select class="cat-rule">${ruleOptions(c.restock_rule)}</select>
        <span class="row-sub">re-check after</span>
        <input class="cat-days" type="number" inputmode="numeric" value="${c.stale_after_days}" style="width:60px" />
        <span class="row-sub">days</span>
      </div>
      <div class="controls">
        <button class="btn sm" data-cat-save="${c.id}">Save</button>
        <button class="btn sm danger" data-cat-del="${c.id}">Delete</button>
      </div>
    </div>`).join("");

  showModal(`<h2>Categories</h2>
    <p class="muted">"Add to list" decides when an item auto-joins the shopping list. "Re-check after" sets how long before the app asks you to confirm the level is still right.</p>
    ${rows}
    <div class="row">
      <input id="newcat-name" placeholder="New category name" style="width:100%" />
      <div class="controls" style="align-items:center;margin-top:8px">
        <select id="newcat-rule">${ruleOptions("low")}</select>
        <input id="newcat-days" type="number" value="30" style="width:60px" />
        <span class="row-sub">days</span>
        <button class="btn sm primary" style="width:auto;margin:0" id="newcat-add">Add</button>
      </div>
    </div>
    <div class="modal-actions"><button class="btn" data-close>Done</button></div>`);

  const modal = $(".modal");
  modal.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.hasAttribute("data-close")) return closeModal();
    if (t.dataset.catSave) {
      const row = t.closest("[data-cat-row]");
      await call("save_category", {
        id: t.dataset.catSave,
        name: $(".cat-name", row).value.trim(),
        restock_rule: $(".cat-rule", row).value,
        stale_after_days: parseInt($(".cat-days", row).value, 10),
      });
      await refresh(); openCategories(); toast("Category saved");
    } else if (t.dataset.catDel) {
      await call("delete_category", { id: t.dataset.catDel });
      await refresh(); openCategories();
    } else if (t.id === "newcat-add") {
      const name = $("#newcat-name").value.trim();
      if (!name) return;
      await call("save_category", {
        name, restock_rule: $("#newcat-rule").value,
        stale_after_days: parseInt($("#newcat-days").value, 10),
      });
      await refresh(); openCategories();
    }
  });
}

// ---------- put-away flow (deferred quantity) ----------
function openPutaway() {
  const queue = state.putaway.slice();
  if (queue.length) stepPutaway(queue, 0);
}
function stepPutaway(queue, idx) {
  if (idx >= queue.length) { closeModal(); refresh(); toast("All put away!"); return; }
  const q = queue[idx];
  const item = state.items.find((i) => i.id === q.item_id);
  const isBulk = item && item.tracking_type === "bulk";

  let fields = "";
  if (isBulk) {
    fields += `<div class="field"><label>How many sealed packs do you have now?${item.package_size ? " (" + esc(item.package_size) + ")" : ""}</label>
      <input id="pa-packs" type="number" inputmode="numeric" value="${item.package_count ?? 0}" /></div>`;
    fields += `<div class="row-sub" style="margin-top:12px">Jar level now</div>
      <div class="seg" id="pa-jar">${JARS.map(([v, l]) =>
        `<button data-pajar="${v}" class="${item.jar_level === v ? "active" : ""}">${l}</button>`).join("")}</div>`;
  } else {
    const cur = item ? (item.unit_count ?? 0) : 0;
    fields += `<div class="field"><label>How many do you have now?</label>
      <input id="pa-count" type="number" inputmode="numeric" value="${cur + 1}" /></div>`;
  }

  showModal(`<h2>Put away: ${esc(q.name)}</h2>
    <p class="muted">Item ${idx + 1} of ${queue.length}</p>${fields}
    <div class="modal-actions">
      <button class="btn" data-pa-skip>Skip</button>
      <button class="btn primary" style="margin:0" data-pa-save>Save</button>
    </div>`);

  let chosenJar = isBulk ? item.jar_level : null;
  if (isBulk) {
    $("#pa-jar").addEventListener("click", (e) => {
      const b = e.target.closest("[data-pajar]"); if (!b) return;
      chosenJar = b.dataset.pajar;
      $("#pa-jar").querySelectorAll("button").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
    });
  }
  $("[data-pa-skip]").addEventListener("click", async () => {
    await call("skip_putaway", { id: q.id }); stepPutaway(queue, idx + 1);
  });
  $("[data-pa-save]").addEventListener("click", async () => {
    const payload = { id: q.id };
    if (isBulk) {
      payload.package_count = parseInt($("#pa-packs").value, 10);
      if (chosenJar) payload.jar_level = chosenJar;
    } else {
      payload.unit_count = parseInt($("#pa-count").value, 10);
    }
    await call("resolve_putaway", payload); stepPutaway(queue, idx + 1);
  });
}

// ---------- modal ----------
function showModal(html) {
  const root = $("#modal-root");
  root.innerHTML = `<div class="modal-bg"><div class="modal">${html}</div></div>`;
  root.querySelector(".modal-bg").addEventListener("click", (e) => {
    if (e.target.classList.contains("modal-bg")) closeModal();
  });
}
function closeModal() { $("#modal-root").innerHTML = ""; }

// ---------- voice / command bar ----------
async function sendCommand(text) {
  if (!text.trim()) return;
  $("#cmd-input").value = "";
  toast("…");
  try { const r = await call("voice", { text }); toast(r.spoken || "Done"); await refresh(); }
  catch (e) { toast("Sorry, that didn't work."); console.error(e); }
}
function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = $("#mic-btn");
  if (!SR) { micBtn.title = "Voice not supported here — type instead"; return; }
  const rec = new SR();
  rec.lang = "en-US"; rec.interimResults = false; rec.maxAlternatives = 1;
  micBtn.addEventListener("click", () => {
    try { rec.start(); micBtn.classList.add("listening"); } catch { /* already started */ }
  });
  rec.onresult = (e) => { const text = e.results[0][0].transcript; $("#cmd-input").value = text; sendCommand(text); };
  rec.onerror = () => micBtn.classList.remove("listening");
  rec.onend = () => micBtn.classList.remove("listening");
}

// ---------- event delegation ----------
function wireEvents() {
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => { currentTab = t.dataset.tab; render(); }));
  $("#refresh-btn").addEventListener("click", refresh);
  $("#cmd-send").addEventListener("click", () => sendCommand($("#cmd-input").value));
  $("#cmd-input").addEventListener("keydown", (e) => { if (e.key === "Enter") sendCommand($("#cmd-input").value); });
  $("#screen").addEventListener("click", onScreenClick);
  $("#screen").addEventListener("change", onScreenChange);
}

async function onScreenClick(e) {
  const t = e.target.closest("button, [data-act]");
  if (!t) return;
  const id = t.dataset.id;

  if (t.dataset.act === "open-putaway") return openPutaway();
  if (t.dataset.act === "manage-cats") return openCategories();

  if (t.dataset.setStatus) return void apply({ action: t.dataset.setStatus, item_id: id });
  if (t.hasAttribute("data-add-list")) return void apply({ action: "add_to_list", item_id: id }).then((r) => toast(r.spoken));
  if (t.dataset.jar) return void apply({ action: "set_jar_level", item_id: id, jar_level: t.dataset.jar });
  if (t.dataset.confirmLevel) { await call("confirm_level", { id: t.dataset.confirmLevel }); toast("Thanks — marked as up to date"); return refresh(); }

  if (t.dataset.count) {
    const item = state.items.find((i) => i.id === id);
    const next = Math.max(0, (item.unit_count ?? 0) + parseInt(t.dataset.count, 10));
    return void apply({ action: "set_count", item_id: id, count: next });
  }
  if (t.dataset.pack) {
    const item = state.items.find((i) => i.id === id);
    const next = Math.max(0, (item.package_count ?? 0) + parseInt(t.dataset.pack, 10));
    return void apply({ action: "set_packages", item_id: id, packages: next });
  }
  if (t.dataset.shopDel) { await call("delete_shopping", { id: t.dataset.shopDel }); return refresh(); }
  if (t.dataset.itemDel) { await call("delete_item", { id: t.dataset.itemDel }); return refresh(); }

  if (t.dataset.act === "add-shop") {
    const v = $("#add-shop-input").value.trim();
    if (v) await apply({ action: "add_to_list", item: v });
    return;
  }
  if (t.dataset.act === "clear-checked") { await call("clear_checked"); return refresh(); }
  if (t.dataset.act === "create-item") {
    const name = $("#ni-name").value.trim();
    if (!name) return;
    const action = {
      action: "create_item", item: name,
      category_id: $("#ni-cat").value || null,
      location: $("#ni-loc").value,
      tracking_type: $("#ni-type").value,
    };
    if (action.tracking_type === "bulk") action.package_size = $("#ni-size").value.trim();
    await apply(action);
    return;
  }
}

async function onScreenChange(e) {
  const cb = e.target.closest("[data-shop-check]");
  if (cb) {
    const id = cb.getAttribute("data-shop-check");
    if (cb.checked) await call("check_shopping", { id });
    else await call("uncheck_shopping", { id });
    return refresh();
  }
  if (e.target.id === "ni-type") {
    $("#ni-size-wrap").style.display = e.target.value === "bulk" ? "block" : "none";
  }
}

// ---------- setup screen ----------
function showSetup() {
  $("#app").classList.add("hidden");
  $("#setup").classList.remove("hidden");
  $("#cfg-url").value = CFG.url;
  $("#cfg-save").addEventListener("click", async () => {
    const url = $("#cfg-url").value.trim();
    const secret = $("#cfg-secret").value.trim();
    if (!url || !secret) { $("#cfg-error").textContent = "Both fields are required."; return; }
    CFG.url = url; CFG.secret = secret;
    $("#cfg-error").textContent = "Connecting…";
    try { await call("state"); $("#setup").classList.add("hidden"); start(); }
    catch { $("#cfg-error").textContent = "Couldn't connect — check the URL and secret."; }
  });
}

function start() {
  $("#app").classList.remove("hidden");
  wireEvents(); setupMic(); refresh();
}

// ---------- boot ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (CFG.ok) start();
else showSetup();
