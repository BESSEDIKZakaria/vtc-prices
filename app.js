const $ = (s) => document.querySelector(s);
const state = { devices: [], selDevices: new Set(), apps: [], selApps: new Set(), job: null, logCount: 0, timer: null };

const STATUS_AR = {
  waiting: "Waiting", opening: "Opening app…", typing: "Typing places…",
  "waiting price": "Getting price…", "reading price": "Reading price…", "lowest price": "Finding lowest price…",
  done: "Done", error: "Failed", queued: "Waiting", new: "",
};

function load(key, def) { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } }
function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function fmt(v) { return v == null ? "" : Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 }); }

// "site" = the public page (GitHub Pages): it talks to the agent running on this computer
const SITE = (document.querySelector('meta[name="vtc-mode"]') || {}).content === "site";
const API = SITE ? `http://127.0.0.1:${new URLSearchParams(location.search).get("port") || 5050}` : "";

async function api(url, opts = {}) {
  const r = await fetch(API + url, { headers: { "Content-Type": "application/json" }, ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

// ------------------------------------------------------------ phones (setup checklist)
const GUIDES = {
  xiaomi: ["Settings → About phone → tap \"HyperOS version\" or \"MIUI version\" 7 times.",
           "Settings → Additional settings → Developer options.",
           "Turn on: \"USB debugging\" + \"Install via USB\" + \"USB debugging (Security settings)\". The last one needs a Mi account, a SIM card and internet."],
  samsung: ["Settings → About phone → Software information → tap \"Build number\" 7 times.",
            "Settings → Developer options → turn on \"USB debugging\"."],
  oppo: ["Settings → About device → Version → tap \"Build number\" 7 times.",
         "Settings → Additional settings → Developer options → turn on \"USB debugging\" and \"Disable permission monitoring\"."],
  huawei: ["Settings → About phone → tap \"Build number\" 7 times.",
           "Settings → System & updates → Developer options → turn on \"USB debugging\"."],
  other: ["Settings → About phone → tap \"Build number\" 7 times.",
          "Settings → System → Developer options → turn on \"USB debugging\"."],
};
const BRANDS = { xiaomi: "Xiaomi / Redmi / POCO", samsung: "Samsung", oppo: "Oppo / Realme / OnePlus", huawei: "Huawei / Honor", other: "Other" };
let guideBrand = load("guideBrand", "xiaomi");
let lastPhonesJson = "";

async function loadDevices() {
  const j = await api("/api/phones");
  $("#demo").classList.toggle("hidden", !(await api("/api/devices")).demo);
  if (j.phones) applyPhones(j.phones, true);
  await loadApps();
}

function applyPhones(phones, first = false) {
  const json = JSON.stringify(phones);
  if (json === lastPhonesJson && !first) return;
  const before = state.devices.map((d) => d.serial).join();
  lastPhonesJson = json;
  state.phones = phones;
  state.devices = phones.filter((p) => p.state === "device").map((p) => ({ serial: p.serial, model: p.model, ready: p.ready }));
  const saved = new Set(load("devices", []));
  for (const d of state.devices) {
    if (first || !before.includes(d.serial)) {
      if (d.ready && (saved.size === 0 || saved.has(d.serial) || !before.includes(d.serial))) state.selDevices.add(d.serial);
    }
  }
  for (const s of [...state.selDevices]) if (!state.devices.some((d) => d.serial === s)) state.selDevices.delete(s);
  renderPhones();
  if (!first && before !== state.devices.map((d) => d.serial).join()) loadApps(true);
  autoSetup(phones);
}

// a phone with missing automatic steps: fix them by itself, once per phone (no button needed)
const autoDone = new Set();
async function autoSetup(phones) {
  for (const p of phones) {
    if (p.state !== "device" || autoDone.has(p.serial) || isRunning()) continue;
    if (!p.items.some((i) => !i.ok && i.how === "auto")) continue;
    autoDone.add(p.serial);
    toast(`⚙ Setting up ${p.model}…`);
    try {
      await api(`/api/phones/${encodeURIComponent(p.serial)}/fix`, { method: "POST", body: JSON.stringify({ what: "all" }) });
      toast(`✓ ${p.model} is set up`);
    } catch (e) { toast("Error: " + e.message); }
    pollPhones(true);
  }
}

function renderPhones() {
  const box = $("#devices");
  const phones = state.phones || [];
  if (!phones.length) {
    box.innerHTML = `<div class="guide"><b>No phone connected.</b> Turn on "USB debugging" once on the phone (Android does not allow doing this from the computer); everything else is done for you:
      <div class="brands">${Object.entries(BRANDS).map(([k, v]) => `<button class="ghost${k === guideBrand ? " on" : ""}" data-brand="${k}">${v}</button>`).join("")}</div>
      <ol>${GUIDES[guideBrand].map((x) => `<li>${esc(x)}</li>`).join("")}
        <li>Plug the phone in with a USB cable (a data cable, not charge-only). If the phone asks for a USB mode, choose "File transfer".</li>
        <li>Tap "Allow" in the message on the phone, and tick "Always allow from this computer".</li></ol>
      <span class="muted"><span class="spin"></span> Waiting for a phone… it shows here by itself when plugged in.</span></div>`;
    $("#devHint").textContent = "";
    return;
  }
  box.innerHTML = phones.map((p) => {
    if (p.state === "unauthorized") return `<div class="phone wait"><b>📱 New phone waiting for your OK</b>
      <p>Look at the phone screen and tap <b>"Allow"</b>, and tick "Always allow from this computer". If the message does not show, unplug the cable and plug it back.</p></div>`;
    if (p.state !== "device") return `<div class="phone wait"><b>📱 ${esc(p.serial)}</b><p>Phone not stable (${esc(p.state)}). Unplug the cable and plug it back.</p></div>`;
    const sel = state.selDevices.has(p.serial);
    const missingAuto = p.items.some((i) => !i.ok && i.how === "auto");
    const rows = p.items.map((i) => `<li class="${i.ok ? "ok" : "no"}"><span>${i.ok ? "✓" : "✗"}</span> ${esc(i.title)}
      ${i.ok ? "" : `${i.how === "auto" ? `<button class="ghost fix" data-s="${esc(p.serial)}" data-w="${i.id}">Fix</button>`
        : i.how === "open" ? `<button class="ghost fix" data-s="${esc(p.serial)}" data-w="${i.id}">Open the setting on the phone</button>` : ""}
        <small>${esc(i.hint)}</small>`}</li>`).join("");
    const apps = p.apps.map((a) => a.installed ? `<span class="app ok">${esc(a.name)} ✓</span>`
      : `<button class="ghost app fix" data-s="${esc(p.serial)}" data-w="store" data-a="${esc(a.package)}" title="Opens Play Store on the phone">${esc(a.name)} ⬇</button>`).join("");
    return `<div class="phone ${p.ready ? "ready" : "todo"}">
      <div class="ph-head"><label><input type="checkbox" class="use" data-s="${esc(p.serial)}" ${sel ? "checked" : ""} ${p.ready ? "" : "disabled"}>
        📱 <b>${esc(p.model)}</b> <small>${esc(p.brand)} · Android ${esc(p.android)}</small></label>
        <span class="badge2 ${p.ready ? "ok" : "no"}">${p.ready ? "Ready ✓" : "Steps missing"}</span></div>
      ${missingAuto ? `<button class="primary fix all" data-s="${esc(p.serial)}" data-w="all">⚙ Auto setup</button>` : ""}
      <ul class="checks">${rows}</ul>
      <div class="apps-row"><small>Apps:</small> ${apps}</div></div>`;
  }).join("");
  $("#devHint").textContent = state.devices.length > 1 ? "Several phones: the apps are spread over them and run at the same time." : "";
}

$("#devices").addEventListener("click", async (e) => {
  const brand = e.target.closest("[data-brand]");
  if (brand) { guideBrand = brand.dataset.brand; save("guideBrand", guideBrand); return renderPhones(); }
  const b = e.target.closest("button.fix");
  if (!b) return;
  b.disabled = true; const old = b.textContent; b.textContent = "…";
  try {
    const j = await api(`/api/phones/${encodeURIComponent(b.dataset.s)}/fix`, { method: "POST",
      body: JSON.stringify({ what: b.dataset.w, arg: b.dataset.a || "" }) });
    toast(j.message || "Done");
  } catch (err) { toast("Error: " + err.message); }
  b.textContent = old; b.disabled = false;
  pollPhones(true);
});
$("#devices").addEventListener("change", (e) => {
  if (!e.target.classList.contains("use")) return;
  const s = e.target.dataset.s;
  e.target.checked ? state.selDevices.add(s) : state.selDevices.delete(s);
  save("devices", [...state.selDevices]);
  loadApps();
});

// re-check the phones every few seconds (new phone plugged, a setting turned on...), never during a search
async function pollPhones(once = false) {
  clearTimeout(pollPhones.t);
  if (!document.hidden && !isRunning()) {
    try { const j = await api("/api/phones"); if (j.phones) applyPhones(j.phones); } catch {}
  }
  if (!once) pollPhones.t = setTimeout(pollPhones, 4000);
  else pollPhones.t = setTimeout(pollPhones, 4000);
}

// ------------------------------------------------------------ apps
async function loadApps(refresh = false) {
  const serials = [...state.selDevices].join(",");
  state.apps = await api(`/api/apps?serials=${encodeURIComponent(serials)}${refresh ? "&refresh=1" : ""}`);
  const saved = load("apps", null);
  state.selApps = new Set(saved ?? state.apps.filter((a) => isInstalled(a)).map((a) => a.id));
  renderApps();
}

function isInstalled(a) { return Object.values(a.installed || {}).some(Boolean); }

function renderApps() {
  const box = $("#apps");
  box.innerHTML = "";
  const anyDev = state.selDevices.size > 0;
  for (const a of state.apps) {
    const inst = isInstalled(a);
    const el = document.createElement("div");
    el.className = "chip" + (state.selApps.has(a.id) ? " on" : "") + (anyDev && !inst ? " off" : "");
    el.innerHTML = `<span class="dot" style="background:${esc(a.color)}"></span>${esc(a.name)}
      <small>${!anyDev ? "" : inst ? "installed" : "not installed"}</small>${a.custom ? '<span class="x" title="Remove">✕</span>' : ""}`;
    el.onclick = async (e) => {
      if (e.target.classList.contains("x")) {
        await api(`/api/apps/custom/${encodeURIComponent(a.id)}`, { method: "DELETE" });
        return loadApps();
      }
      state.selApps.has(a.id) ? state.selApps.delete(a.id) : state.selApps.add(a.id);
      save("apps", [...state.selApps]);
      renderApps();
      if (typeof renderRows === "function") renderRows();
    };
    box.appendChild(el);
  }
}

$("#addCustomBtn").onclick = async () => {
  const box = $("#customBox");
  box.classList.toggle("hidden");
  if (box.classList.contains("hidden")) return;
  const serial = [...state.selDevices][0];
  const sel = $("#pkgSelect");
  if (!serial) { sel.innerHTML = "<option>Plug in a phone first</option>"; return; }
  sel.innerHTML = "<option>…</option>";
  const pk = await api(`/api/packages?serial=${encodeURIComponent(serial)}`);
  sel.innerHTML = pk.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
};
$("#addCustom").onclick = async () => {
  const pkg = $("#pkgSelect").value;
  const name = $("#pkgName").value.trim() || pkg.split(".").pop();
  try {
    await api("/api/apps/custom", { method: "POST", body: JSON.stringify({ package: pkg, name }) });
    const sel = load("apps", null);
    if (sel) save("apps", [...sel, pkg]);
    $("#customBox").classList.add("hidden");
    $("#pkgName").value = "";
    loadApps(true);
  } catch (e) { $("#err").textContent = e.message; }
};

// ------------------------------------------------------------ trips table
// row = { key, pickup, dropoff, status: "new" | "queued" | "done", job, results: { appName: result } }
let rows = load("rows", null) || [{ key: newKey(), pickup: "", dropoff: "", status: "new", results: {} }];
function newKey() { return Math.random().toString(36).slice(2, 10); }
function saveRows() { save("rows", rows); }

function selectedAppNames() {
  return state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.name);
}
function rowAppNames() {
  const names = new Set(selectedAppNames());
  rows.forEach((r) => Object.keys(r.results || {}).forEach((n) => names.add(n)));
  return [...names];
}

function cellHtml(r, res, best, progress, app) {
  if (res && res.min != null) {
    const inter = res.prices.some((p) => isInter(p));
    const low = res.lowest != null ? `<span class="low">Lowest: ${fmt(res.lowest)}</span>` : "";
    return `<td class="cell${res.min === best ? " best" : ""}" title="${esc(res.prices.map((p) => `${p.option || "-"}: ${p.raw}`).join("\n"))}">
      <b>${fmt(res.min)} ${esc(res.currency)}</b>${low}${inter ? '<span class="st">intercity</span>' : ""}</td>`;
  }
  if (res) return `<td class="cell"><span class="err" title="${esc(res.error || "")}">Failed</span><span class="st">${esc((res.error || "").slice(0, 40))}</span></td>`;
  if (r.status === "queued") {
    const st = progress || "waiting";
    const old = r.prev && r.prev[app] && r.prev[app].min != null ? `<b class="prev" title="last round">${fmt(r.prev[app].min)}</b>` : "";
    return `<td class="cell">${old}<span class="st"><span class="spin"></span> ${esc(STATUS_AR[st] || st)}</span></td>`;
  }
  return '<td class="cell"></td>';
}

function renderRows(progress = {}) {
  const apps = rowAppNames();
  const done = searchedRows().map(latest);
  $("#trips thead").innerHTML = `<tr><th></th><th>Pickup</th><th>Dropoff</th>${apps.map((a) => `<th>${colHead(a, done)}</th>`).join("")}<th></th></tr>`;
  const appIdByName = Object.fromEntries(state.apps.map((a) => [a.name, a.id]));
  $("#trips tbody").innerHTML = rows.map((r, i) => {
    const ok = apps.map((a) => r.results[a]).filter((x) => x && x.min != null);
    const best = ok.length > 1 ? Math.min(...ok.map((x) => x.min)) : null;
    const locked = r.status !== "new";
    const cells = apps.map((a) => cellHtml(r, r.results[a], best, progress[`${r.job}:${r.tripId}:${appIdByName[a]}`], a)
      .replace('<td class="cell', `<td data-app="${esc(a)}" class="cell`)).join("");
    return `<tr class="${r.status}" data-i="${i}">
      <td class="num">${i + 1}</td>
      <td><input data-f="pickup" value="${esc(r.pickup)}" placeholder="e.g. Bab Ezzouar, Alger" ${locked ? "readonly" : ""}></td>
      <td><input data-f="dropoff" value="${esc(r.dropoff)}" placeholder="e.g. Hydra, Alger" ${locked ? "readonly" : ""}></td>
      ${cells}
      <td>${r.status === "done" ? `<button class="x copy" title="Copy">📋</button>` : ""}<button class="x del" title="Remove">✕</button></td></tr>`;
  }).join("");
  updateStartButton();
}

$("#trips").addEventListener("input", (e) => {
  const tr = e.target.closest("tr");
  if (!tr || !e.target.dataset.f) return;
  rows[+tr.dataset.i][e.target.dataset.f] = e.target.value;
  saveRows();
  updateStartButton();
});
$("#trips").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !e.target.dataset.f) return;
  const tr = e.target.closest("tr");
  if (e.target.dataset.f === "pickup") return tr.querySelector('[data-f="dropoff"]').focus();
  addRow();
});
$("#trips").addEventListener("click", (e) => {
  const cc = e.target.closest("button.colcopy");
  if (cc) return copyColumn(searchedRows().map(latest), cc.dataset.app, cc.dataset.kind);
  const tr = e.target.closest("tr");
  if (!tr || tr.dataset.i == null) return;
  const r = rows[+tr.dataset.i];
  if (e.target.classList.contains("del")) {
    if (state.repeat.on) api("/api/repeat/remove", { method: "POST", body: JSON.stringify({ key: r.key }) }).then((x) => { state.repeat = x; renderRepeat(); });
    rows.splice(+tr.dataset.i, 1);
    if (!rows.length) rows.push({ key: newKey(), pickup: "", dropoff: "", status: "new", results: {} });
    saveRows(); renderRows();
  } else if (e.target.classList.contains("copy")) {
    copyText(tripLine({ pickup: r.pickup, dropoff: r.dropoff, byApp: r.results }, rowAppNames()));
  }
});

// split pasted text into places: Excel (2 columns -> TAB), "A | B", "A -> B", or one place per line
function parsePlaces(text) {
  return text.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(/\t+|\s*\|\s*|\s+->\s+|\s+=>\s+|\s*←\s*|\s*→\s*/).map((x) => x.trim()).filter(Boolean));
}

// paste several lines into any cell: 2 columns -> new rows, 1 column -> fills that column downwards
$("#trips").addEventListener("paste", (e) => {
  const f = e.target.dataset && e.target.dataset.f;
  if (!f) return;
  const text = (e.clipboardData || window.clipboardData).getData("text");
  const items = parsePlaces(text);
  if (items.length < 2 && !(items[0] && items[0].length >= 2)) return; // a single name: normal paste
  e.preventDefault();
  let i = +e.target.closest("tr").dataset.i;
  for (const parts of items) {
    // full trips (2 columns) never overwrite a filled row; one column fills that column downwards
    const busy = (r) => r.status !== "new" || (parts.length >= 2 && r.pickup.trim() && r.dropoff.trim());
    while (i < rows.length && busy(rows[i])) i++;
    if (i >= rows.length) rows.push({ key: newKey(), pickup: "", dropoff: "", status: "new", results: {} });
    const r = rows[i];
    if (parts.length >= 2) { r.pickup = parts[0]; r.dropoff = parts[1]; }
    else r[f] = parts[0];
    i++;
  }
  saveRows(); renderRows();
  $("#err").textContent = "";
  toast(`${items.length} places added`);
});

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add("hidden"), 1600);
}

function addRow(pickup = "", dropoff = "", focus = true) {
  rows.push({ key: newKey(), pickup, dropoff, status: "new", results: {} });
  saveRows(); renderRows();
  if (focus) $("#trips tbody tr:last-child input").focus();
}
$("#addRow").onclick = () => addRow();
$("#pasteBtn").onclick = () => $("#pasteBox").classList.toggle("hidden");
$("#pasteAdd").onclick = () => {
  const items = parsePlaces($("#batchText").value);
  rows = rows.filter((r) => r.status !== "new" || r.pickup.trim() || r.dropoff.trim());
  items.forEach((p) => rows.push({ key: newKey(), pickup: p[0], dropoff: p[1] || "", status: "new", results: {} }));
  if (items.some((p) => p.length < 2)) toast("Fill in the dropoff (or paste the dropoff column into the first dropoff cell)");
  $("#batchText").value = "";
  $("#pasteBox").classList.add("hidden");
  saveRows(); renderRows();
};
$("#clearDone").onclick = () => {
  if (state.repeat.on) rows.filter((r) => r.status === "done").forEach((r) =>
    api("/api/repeat/remove", { method: "POST", body: JSON.stringify({ key: r.key }) }).then((x) => { state.repeat = x; renderRepeat(); }));
  rows = rows.filter((r) => r.status !== "done");
  if (!rows.length) rows.push({ key: newKey(), pickup: "", dropoff: "", status: "new", results: {} });
  saveRows(); renderRows();
};

function pendingRows() { return rows.filter((r) => r.status === "new" && r.pickup.trim() && r.dropoff.trim()); }
function isRunning() { return state.lastJob && state.lastJob.status === "running"; }

function updateStartButton() {
  const n = pendingRows().length;
  const b = $("#start");
  if (isRunning()) {
    b.disabled = n === 0;
    b.textContent = n ? `Add ${n} to the running search` : "Searching…";
  } else if (state.repeat && state.repeat.on) {
    b.disabled = n === 0;
    b.textContent = n ? `Add ${n} to the repeat` : "Repeating…";
  } else {
    b.disabled = false;
    const rep = $("#repeatOn").checked ? ` · every ${$("#repeatEvery").value} min` : "";
    b.textContent = (n > 1 ? `Start search (${n} trips)` : "Start search") + rep;
  }
  $("#stop").classList.toggle("hidden", !isRunning());
}

// ------------------------------------------------------------ run
$("#start").onclick = async () => {
  $("#err").textContent = "";
  const todo = pendingRows();
  const trip = (r) => ({ key: r.key, pickup: r.pickup.trim(), dropoff: r.dropoff.trim() });
  const payload = todo.map(trip);
  try {
    if (state.repeat.on) { // repeating: new places join this round (if it is still running) and every next round
      if (!todo.length) return;
      const j = await api("/api/repeat/trips", { method: "POST", body: JSON.stringify({ trips: payload }) });
      if (j.job) attach(j.trips, j.job);
      else { todo.forEach((r) => { r.status = "queued"; r.job = null; }); saveRows(); renderRows(); }
      state.repeat = await api("/api/repeat"); renderRepeat();
      return toast(`${todo.length} place(s) added to the repeat`);
    }
    if (!isRunning() && $("#repeatOn").checked) return startRepeat(rows.filter((r) => r.pickup.trim() && r.dropoff.trim()).map(trip));
    if (!todo.length) return ($("#err").textContent = "Enter a pickup and a dropoff.");
    if (isRunning()) {
      try {
        const j = await api(`/api/jobs/${state.job}/trips`, { method: "POST", body: JSON.stringify({ trips: payload }) });
        attach(j.trips, state.job);
        return;
      } catch (e) { if (!/finished/.test(e.message)) throw e; } // search just ended: start a new one
    }
    if (!state.selDevices.size) return ($("#err").textContent = "No phone selected.");
    const apps = state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.id);
    if (!apps.length) return ($("#err").textContent = "Choose at least one app.");
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const j = await api("/api/jobs", { method: "POST", body: JSON.stringify({
      trips: payload, apps, mode, serials: [...state.selDevices], lowest: $("#lowest").checked }) });
    if (j.joined) { // the phone was busy: our places were queued in the running search
      if (state.job !== j.id) { state.job = j.id; state.logCount = 0; }
      attach(j.trips, j.id);
      toast("The phone is busy: your places were added to the running search");
      poll();
      return;
    }
    state.job = j.id; state.logCount = 0; state.lastJob = { status: "running", results: [] };
    $("#log").textContent = "";
    attach(payload.map((t, i) => ({ ...t, id: i })), j.id);
    poll();
  } catch (e) { $("#err").textContent = e.message; }
};
async function startRepeat(trips) {
  if (!trips.length) return ($("#err").textContent = "Enter a pickup and a dropoff.");
  if (!state.selDevices.size) return ($("#err").textContent = "No phone selected.");
  const apps = state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.id);
  if (!apps.length) return ($("#err").textContent = "Choose at least one app.");
  const every = Math.max(1, +$("#repeatEvery").value || 5);
  state.repeat = await api("/api/repeat", { method: "POST", body: JSON.stringify({
    trips, apps, every, mode: document.querySelector('input[name="mode"]:checked').value,
    serials: [...state.selDevices], lowest: $("#lowest").checked }) });
  state.lastJob = { status: "running", results: [] };
  followRound(state.repeat);
  if (!state.repeat.job) state.lastJob = null; // phone busy with another search: the first round starts after it
  renderRepeat(); updateStartButton();
  toast(`🔁 Searching every ${every} min`);
}
$("#stop").onclick = () => state.job && api(`/api/jobs/${state.job}/stop`, { method: "POST" });

function attach(trips, jobId) {
  for (const t of trips) {
    const r = rows.find((x) => x.key === t.key);
    if (r) { r.status = "queued"; r.job = jobId; r.tripId = t.id; }
  }
  saveRows(); renderRows();
}

async function poll() {
  clearTimeout(state.timer);
  if (!state.job) return;
  let j;
  try { j = await api(`/api/jobs/${state.job}?since=${state.logCount}`); } catch { state.timer = setTimeout(poll, 1500); return; }
  if (j.logs.length) {
    const pre = $("#log");
    pre.textContent += j.logs.join("\n") + "\n";
    pre.scrollTop = pre.scrollHeight;
  }
  state.logCount = j.log_count;
  const newResult = !state.lastJob || (state.lastJob.results || []).length !== j.results.length;
  state.lastJob = j;
  for (const res of j.results) {
    const r = rows.find((x) => x.key === res.key && x.job === j.id) || rows.find((x) => x.job === j.id && x.tripId === res.trip_id);
    if (r) r.results[res.app_name] = res;
  }
  for (const r of rows) {
    if (r.job !== j.id || r.status !== "queued") continue;
    const got = Object.keys(r.results).length;
    if (got >= j.apps.length || j.status !== "running") r.status = "done";
  }
  const progress = {};
  for (const [k, v] of Object.entries(j.progress)) progress[`${j.id}:${k}`] = v;
  saveRows(); renderRows(progress);
  $("#elapsed").textContent = `${j.elapsed} s` + (j.status === "running" ? "" : j.status === "done" ? " — finished" : ` — ${j.status}`);
  if (newResult) loadHistory();
  if (j.status === "running") state.timer = setTimeout(poll, 900);
  else { updateStartButton(); loadHistory(); }
}

// ------------------------------------------------------------ copy helpers
function priceText(r) {
  if (!r || r.min == null) return "";
  const intercity = r.prices.some((p) => isInter(p));
  return `${fmt(r.min)} ${r.currency}${r.lowest != null ? ` (lowest ${fmt(r.lowest)})` : ""}${intercity ? " (intercity)" : ""}`;
}

async function copyText(text, msg = "Copied ✓") {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea");
    t.value = text; document.body.appendChild(t); t.select();
    document.execCommand("copy"); t.remove();
  }
  toast(msg);
}

// ---- copy for Excel: one price per line (= one per cell); a trip without a price gives an empty cell, so rows stay aligned
function isInter(p) { return /intercity|بين الولايات/.test(p.option || ""); }
// newest price of each app: this round's, else the last round's (still shown faded)
function latest(r) { return { ...(r.prev || {}), ...r.results }; }
function searchedRows() { return rows.filter((r) => r.status !== "new"); }
function plainNum(v) { return v == null ? "" : String(Math.round(v * 100) / 100); } // 1530, not "1 530": Excel reads it as a number
function cellValue(byApp, app, kind) {
  const r = byApp[app];
  return r && r.min != null ? plainNum(kind === "low" ? r.lowest : r.min) : "";
}
function hasLowest(list, app) { return list.some((b) => b[app] && b[app].lowest != null); }
function colHead(app, list) {
  const n = list.filter((b) => b[app] && b[app].min != null).length;
  if (!n) return esc(app);
  return `${esc(app)} <button class="colcopy" data-app="${esc(app)}" data-kind="price" title="Copy ${esc(app)} prices (one per cell)">📋</button>${
    hasLowest(list, app) ? `<button class="colcopy" data-app="${esc(app)}" data-kind="low" title="Copy ${esc(app)} lowest prices">📋 lowest</button>` : ""}`;
}
function copyColumn(list, app, kind) {
  const vals = list.map((b) => cellValue(b, app, kind));
  const n = vals.filter(Boolean).length;
  if (!n) return toast("No prices yet");
  copyText(vals.join("\n"), `✓ ${n} ${app}${kind === "low" ? " lowest" : ""} prices copied: in Excel click a cell and press Ctrl+V`);
}
// all apps side by side (a column per app, plus "lowest" columns), only numbers
function copyGrid(list, apps) {
  apps = apps.filter((a) => list.some((b) => b[a] && b[a].min != null));
  if (!apps.length) return toast("No prices yet");
  const cols = apps.flatMap((a) => (hasLowest(list, a) ? [[a, "price"], [a, "low"]] : [[a, "price"]]));
  const text = list.map((b) => cols.map(([a, k]) => cellValue(b, a, k)).join("\t")).join("\n");
  copyText(text, `✓ Copied (${cols.map(([a, k]) => (k === "low" ? `${a} lowest` : a)).join(", ")}): in Excel click a cell and press Ctrl+V`);
}

function groupTrips(results) {
  const groups = new Map();
  for (const r of results) {
    const key = r.job != null ? `${r.job}:${r.trip_id}` : `${(r.time || "").slice(0, 16)}|${r.pickup}|${r.dropoff}`;
    if (!groups.has(key)) groups.set(key, { key, time: r.time, pickup: r.pickup, dropoff: r.dropoff, source: r.source || "", byApp: {} });
    const g = groups.get(key);
    if (r.time < g.time) g.time = r.time;
    g.byApp[r.app_name] = r;
  }
  return [...groups.values()];
}

function tripLine(g, apps) {
  const parts = apps.filter((a) => g.byApp[a] && g.byApp[a].min != null).map((a) => `${a}: ${priceText(g.byApp[a])}`);
  return `${g.pickup} → ${g.dropoff} | ${parts.join(" | ") || "no price"}`;
}

function tripsToTSV(groups, apps) {
  const lowApps = apps.filter((a) => groups.some((g) => g.byApp[a] && g.byApp[a].lowest != null));
  const head = ["Time", "Pickup", "Dropoff", ...apps.flatMap((a) => (lowApps.includes(a) ? [a, `${a} lowest`] : [a])), "Cheapest"].join("\t");
  const rowsTxt = groups.map((g) => {
    const vals = apps.flatMap((a) => {
      const r = g.byApp[a];
      const v = r && r.min != null ? r.min : "";
      return lowApps.includes(a) ? [v, r && r.lowest != null ? r.lowest : ""] : [v];
    });
    const ok = apps.filter((a) => g.byApp[a] && g.byApp[a].min != null);
    const best = ok.length ? ok.reduce((x, y) => (g.byApp[y].min < g.byApp[x].min ? y : x)) : "";
    return [g.time, g.pickup, g.dropoff, ...vals, best].join("\t");
  });
  return [head, ...rowsTxt].join("\n");
}

// ------------------------------------------------------------ history
let histGroups = [], histApps = [];

async function loadHistory() {
  const h = await api("/api/history");
  histGroups = groupTrips(h);
  histApps = [...new Set(h.map((r) => r.app_name))];
  const color = Object.fromEntries(state.apps.map((a) => [a.name, a.color]));
  const list = histGroups.map((g) => g.byApp);
  $("#hist thead").innerHTML = `<tr><th></th><th>Time</th><th>Pickup</th><th>Dropoff</th>${histApps
    .map((a) => `<th><span class="dot" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${esc(color[a] || "#888")}"></span> ${colHead(a, list)}</th>`)
    .join("")}</tr>`;
  $("#hist tbody").innerHTML = histGroups.map((g, i) => {
    const ok = histApps.filter((a) => g.byApp[a] && g.byApp[a].min != null);
    const best = ok.length > 1 ? Math.min(...ok.map((a) => g.byApp[a].min)) : null;
    const cells = histApps.map((a) => {
      const r = g.byApp[a];
      if (!r) return "<td></td>";
      if (r.min == null) return `<td><span class="err" title="${esc(r.error || "")}">Failed</span></td>`;
      const inter = r.prices.some((p) => isInter(p));
      return `<td class="price${r.min === best ? " best" : ""}">${fmt(r.min)} ${esc(r.currency)}${
        r.lowest != null ? `<span class="low">Lowest: ${fmt(r.lowest)}</span>` : ""}${inter ? "<small>intercity</small>" : ""}</td>`;
    }).join("");
    return `<tr><td><button class="ghost copy" data-i="${i}" title="Copy this trip">📋</button></td>
      <td>${g.source ? `<span title="${esc(g.source)}">${/repeat/.test(g.source) ? "🔁" : "⏰"}</span> ` : ""}${esc((g.time || "").slice(5, 16))}</td><td>${esc(g.pickup)}</td><td>${esc(g.dropoff)}</td>${cells}</tr>`;
  }).join("") || `<tr><td colspan="${4 + histApps.length}" class="muted">Empty</td></tr>`;
}

$("#hist").addEventListener("click", (e) => {
  const cc = e.target.closest("button.colcopy");
  if (cc) return copyColumn(histGroups.map((g) => g.byApp), cc.dataset.app, cc.dataset.kind);
  const b = e.target.closest("button.copy");
  if (b) copyText(tripLine(histGroups[+b.dataset.i], histApps));
});
$("#copyAll").onclick = () => histGroups.length && copyText(tripsToTSV(histGroups, histApps));
$("#copyHistPrices").onclick = () => copyGrid(histGroups.map((g) => g.byApp), histApps);
$("#copyPrices").onclick = () => copyGrid(searchedRows().map(latest), rowAppNames());
$("#clearHist").onclick = async () => { if (confirm("Clear the whole history?")) { await api("/api/history", { method: "DELETE" }); loadHistory(); } };
$("#refreshDevices").onclick = () => { lastPhonesJson = ""; loadDevices().then(() => loadApps(true)); };
$("#lowest").checked = load("lowest", true);
$("#lowest").onchange = (e) => save("lowest", e.target.checked);

// ------------------------------------------------------------ repeat every N minutes
// the program on the PC runs the rounds (even with the page closed); the page only shows them
state.repeat = { on: false };
$("#repeatOn").checked = load("repeatOn", false);
$("#repeatEvery").value = load("repeatEvery", 5);
$("#repeatOn").onchange = (e) => { save("repeatOn", e.target.checked); updateStartButton(); };
$("#repeatEvery").onchange = (e) => { save("repeatEvery", Math.max(1, +e.target.value || 5)); updateStartButton(); };

function clock(iso) { return iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"; }
function renderRepeat() {
  const r = state.repeat;
  $("#repeatBar").classList.toggle("hidden", !r.on);
  if (!r.on) return;
  let next = "";
  if (isRunning()) next = "searching now…";
  else if (r.next_run) {
    const s = Math.max(0, Math.round((new Date(r.next_run) - Date.now()) / 1000));
    next = s ? `next round at ${clock(r.next_run)} (in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})` : "next round starting…";
  }
  $("#repeatText").textContent = `🔁 Repeating every ${r.every} min · ${r.trips.length} trip(s) · round ${r.round} · ${next}${
    /Error/.test(r.last_status || "") ? ` · ${r.last_status}` : ""}`;
}

// a new round started: its rows wait for new prices, the old prices stay visible (faded) until then
function followRound(r) {
  if (!r.on || !r.job || r.job === state.job) return;
  const keys = (r.trips || []).map((t) => t.key);
  // opened on another device: show the repeated places here too
  const missing = (r.trips || []).filter((t) => !rows.some((x) => x.key === t.key));
  if (missing.length) {
    rows = rows.filter((x) => x.status !== "new" || x.pickup.trim() || x.dropoff.trim());
    missing.forEach((t) => rows.push({ key: t.key, pickup: t.pickup, dropoff: t.dropoff, status: "new", results: {} }));
  }
  for (const row of rows) {
    const i = keys.indexOf(row.key);
    if (i < 0) continue;
    if (Object.keys(row.results || {}).length) row.prev = row.results;
    row.results = {}; row.status = "queued"; row.job = r.job; row.tripId = i;
  }
  state.job = r.job; state.logCount = 0;
  $("#log").textContent = "";
  saveRows(); renderRows(); poll();
}

async function loadRepeat() {
  try { state.repeat = await api("/api/repeat"); } catch { return; }
  $("#repeatOn").checked = state.repeat.on || $("#repeatOn").checked;
  if (state.repeat.on) { $("#repeatEvery").value = state.repeat.every; followRound(state.repeat); }
  renderRepeat(); updateStartButton();
}
setInterval(() => { if (!document.hidden) { if (state.repeat.on) loadRepeat(); else if (!isRunning()) joinRunning(); } }, 3000);
setInterval(renderRepeat, 1000);

$("#repeatStop").onclick = async () => {
  const now = isRunning() && confirm("Stop the current round too?\n\nOK = stop now · Cancel = let this round finish");
  state.repeat = await api("/api/repeat/stop", { method: "POST", body: JSON.stringify({ now }) });
  $("#repeatOn").checked = false; save("repeatOn", false);
  renderRepeat(); updateStartButton();
  toast("Repeating stopped");
};

// ------------------------------------------------------------ share link (internet)
async function loadShare() {
  let j;
  try { j = await api("/api/share"); } catch { return; }
  const box = $("#share");
  if (j.public) {
    box.classList.remove("hidden");
    $("#shareLink").value = j.public;
  } else if (j.online) {
    box.classList.remove("hidden");
    $("#shareLink").value = "Preparing the link…";
    setTimeout(loadShare, 3000);
  }
}
$("#copyShare").onclick = () => copyText($("#shareLink").value);

async function joinRunning() {
  try {
    const c = await api("/api/current");
    if (c.id && c.id !== state.job) { state.job = c.id; state.logCount = 0; poll(); }
  } catch {}
}

// rows that were running when the page was closed: mark them done (their prices are in the history)
rows.forEach((r) => { if (r.status === "queued") r.status = "done"; });
function boot() {
  loadDevices().catch((e) => ($("#err").textContent = e.message)).finally(() => { renderRows(); loadHistory(); joinRunning(); pollPhones(); });
  loadShare();
  loadRepeat();
}

// ------------------------------------------------------------ public site: find the agent on this computer
async function findAgent() {
  try {
    // long timeout: the browser may be showing "allow access to local network" and waits for the user
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(API + "/api/ping", { signal: ctl.signal });
    const j = await r.json();
    return j.agent === "vtc" ? j : null;
  } catch { return null; }
}

async function waitAgent() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $("#iosNote").classList.toggle("hidden", !ios);
  const j = await findAgent();
  if (j) {
    $("#setup").classList.add("hidden");
    $("main").classList.remove("hidden");
    boot();
    return;
  }
  $("#setup").classList.remove("hidden");
  $("main").classList.add("hidden");
  setTimeout(waitAgent, 2000);
}

if (SITE) {
  document.querySelectorAll('a[href^="/api/"]').forEach((a) => (a.href = API + a.getAttribute("href")));
  waitAgent();
} else boot();
