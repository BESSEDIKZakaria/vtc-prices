const $ = (s) => document.querySelector(s);
const state = { devices: [], selDevices: new Set(), apps: [], selApps: new Set(), job: null, logCount: 0, timer: null };

const STATUS_AR = {
  waiting: "في الانتظار", opening: "فتح التطبيق…", typing: "كتابة الأماكن…",
  "waiting price": "حساب السعر…", "reading price": "قراءة السعر…", "lowest price": "البحث عن أقل سعر…",
  done: "تم", error: "فشل", queued: "في الانتظار", new: "",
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
  xiaomi: ["الإعدادات ← حول الهاتف ← اضغط 7 مرات على «إصدار HyperOS» أو «إصدار MIUI».",
           "الإعدادات ← إعدادات إضافية ← خيارات المطور.",
           "فعّل: «تصحيح أخطاء USB» + «التثبيت عبر USB» + «تصحيح أخطاء USB (إعدادات الأمان)». الأخير يحتاج حساب Mi وشريحة SIM والإنترنت."],
  samsung: ["الإعدادات ← حول الهاتف ← معلومات البرنامج ← اضغط 7 مرات على «رقم الإصدار».",
            "الإعدادات ← خيارات المطور ← فعّل «تصحيح أخطاء USB»."],
  oppo: ["الإعدادات ← حول الجهاز ← الإصدار ← اضغط 7 مرات على «رقم الإصدار».",
         "الإعدادات ← إعدادات إضافية ← خيارات المطور ← فعّل «تصحيح أخطاء USB» و«تعطيل مراقبة الأذونات»."],
  huawei: ["الإعدادات ← حول الهاتف ← اضغط 7 مرات على «رقم الإصدار».",
           "الإعدادات ← النظام والتحديثات ← خيارات المطور ← فعّل «تصحيح أخطاء USB»."],
  other: ["الإعدادات ← حول الهاتف ← اضغط 7 مرات على «رقم الإصدار» (Build number).",
          "الإعدادات ← النظام ← خيارات المطور ← فعّل «تصحيح أخطاء USB»."],
};
const BRANDS = { xiaomi: "Xiaomi / Redmi / POCO", samsung: "Samsung", oppo: "Oppo / Realme / OnePlus", huawei: "Huawei / Honor", other: "أخرى" };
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
    toast(`⚙ إعداد ${p.model} تلقائياً…`);
    try {
      await api(`/api/phones/${encodeURIComponent(p.serial)}/fix`, { method: "POST", body: JSON.stringify({ what: "all" }) });
      toast(`✓ تم إعداد ${p.model}`);
    } catch (e) { toast("خطأ: " + e.message); }
    pollPhones(true);
  }
}

function renderPhones() {
  const box = $("#devices");
  const phones = state.phones || [];
  if (!phones.length) {
    box.innerHTML = `<div class="guide"><b>لا يوجد هاتف متصل.</b> فعّل «تصحيح أخطاء USB» مرة واحدة في الهاتف (Android لا يسمح بفعل ذلك من الكمبيوتر)، والباقي يتم وحده:
      <div class="brands">${Object.entries(BRANDS).map(([k, v]) => `<button class="ghost${k === guideBrand ? " on" : ""}" data-brand="${k}">${v}</button>`).join("")}</div>
      <ol>${GUIDES[guideBrand].map((x) => `<li>${esc(x)}</li>`).join("")}
        <li>وصّل الهاتف بكابل USB (يجب أن يكون كابل بيانات وليس شحن فقط). إذا سألك الهاتف عن وضع USB اختر «نقل الملفات».</li>
        <li>اضغط «سماح» في رسالة الهاتف، وفعّل «السماح دائماً من هذا الكمبيوتر».</li></ol>
      <span class="muted"><span class="spin"></span> أنتظر الهاتف… يظهر هنا وحده عند توصيله.</span></div>`;
    $("#devHint").textContent = "";
    return;
  }
  box.innerHTML = phones.map((p) => {
    if (p.state === "unauthorized") return `<div class="phone wait"><b>📱 هاتف جديد ينتظر موافقتك</b>
      <p>انظر إلى شاشة الهاتف واضغط <b>«سماح»</b>، وفعّل «السماح دائماً من هذا الكمبيوتر». إذا لم تظهر الرسالة افصل الكابل وأعد توصيله.</p></div>`;
    if (p.state !== "device") return `<div class="phone wait"><b>📱 ${esc(p.serial)}</b><p>الهاتف غير مستقر (${esc(p.state)}). افصل الكابل وأعد توصيله.</p></div>`;
    const sel = state.selDevices.has(p.serial);
    const missingAuto = p.items.some((i) => !i.ok && i.how === "auto");
    const rows = p.items.map((i) => `<li class="${i.ok ? "ok" : "no"}"><span>${i.ok ? "✓" : "✗"}</span> ${esc(i.title)}
      ${i.ok ? "" : `${i.how === "auto" ? `<button class="ghost fix" data-s="${esc(p.serial)}" data-w="${i.id}">إصلاح</button>`
        : i.how === "open" ? `<button class="ghost fix" data-s="${esc(p.serial)}" data-w="${i.id}">افتح الإعداد على الهاتف</button>` : ""}
        <small>${esc(i.hint)}</small>`}</li>`).join("");
    const apps = p.apps.map((a) => a.installed ? `<span class="app ok">${esc(a.name)} ✓</span>`
      : `<button class="ghost app fix" data-s="${esc(p.serial)}" data-w="store" data-a="${esc(a.package)}" title="يفتح Play Store على الهاتف">${esc(a.name)} ⬇</button>`).join("");
    return `<div class="phone ${p.ready ? "ready" : "todo"}">
      <div class="ph-head"><label><input type="checkbox" class="use" data-s="${esc(p.serial)}" ${sel ? "checked" : ""} ${p.ready ? "" : "disabled"}>
        📱 <b>${esc(p.model)}</b> <small>${esc(p.brand)} · Android ${esc(p.android)}</small></label>
        <span class="badge2 ${p.ready ? "ok" : "no"}">${p.ready ? "جاهز ✓" : "ينقصه خطوات"}</span></div>
      ${missingAuto ? `<button class="primary fix all" data-s="${esc(p.serial)}" data-w="all">⚙ إعداد تلقائي</button>` : ""}
      <ul class="checks">${rows}</ul>
      <div class="apps-row"><small>التطبيقات:</small> ${apps}</div></div>`;
  }).join("");
  $("#devHint").textContent = state.devices.length > 1 ? "عدة هواتف: التطبيقات ستُوزَّع عليها وتعمل في نفس اللحظة." : "";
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
    toast(j.message || "تم");
  } catch (err) { toast("خطأ: " + err.message); }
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
      <small>${!anyDev ? "" : inst ? "مثبت" : "غير مثبت"}</small>${a.custom ? '<span class="x" title="حذف">✕</span>' : ""}`;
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
  if (!serial) { sel.innerHTML = "<option>وصّل هاتفاً أولاً</option>"; return; }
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

function cellHtml(r, res, best, progress) {
  if (res && res.min != null) {
    const inter = res.prices.some((p) => (p.option || "").includes("بين الولايات"));
    const low = res.lowest != null ? `<span class="low">أدنى: ${fmt(res.lowest)}</span>` : "";
    return `<td class="cell${res.min === best ? " best" : ""}" title="${esc(res.prices.map((p) => `${p.option || "-"}: ${p.raw}`).join("\n"))}">
      <b>${fmt(res.min)} ${esc(res.currency)}</b>${low}${inter ? '<span class="st">بين الولايات</span>' : ""}</td>`;
  }
  if (res) return `<td class="cell"><span class="err" title="${esc(res.error || "")}">فشل</span><span class="st">${esc((res.error || "").slice(0, 40))}</span></td>`;
  if (r.status === "queued") {
    const st = progress || "waiting";
    return `<td class="cell"><span class="st"><span class="spin"></span> ${esc(STATUS_AR[st] || st)}</span></td>`;
  }
  return '<td class="cell"></td>';
}

function renderRows(progress = {}) {
  const apps = rowAppNames();
  $("#trips thead").innerHTML = `<tr><th></th><th>الانطلاق</th><th>الوصول</th>${apps.map((a) => `<th>${esc(a)}</th>`).join("")}<th></th></tr>`;
  const appIdByName = Object.fromEntries(state.apps.map((a) => [a.name, a.id]));
  $("#trips tbody").innerHTML = rows.map((r, i) => {
    const ok = apps.map((a) => r.results[a]).filter((x) => x && x.min != null);
    const best = ok.length > 1 ? Math.min(...ok.map((x) => x.min)) : null;
    const locked = r.status !== "new";
    const cells = apps.map((a) => cellHtml(r, r.results[a], best, progress[`${r.job}:${r.tripId}:${appIdByName[a]}`])
      .replace('<td class="cell', `<td data-app="${esc(a)}" class="cell`)).join("");
    return `<tr class="${r.status}" data-i="${i}">
      <td class="num">${i + 1}</td>
      <td><input data-f="pickup" value="${esc(r.pickup)}" placeholder="مثال: Bab Ezzouar, Alger" ${locked ? "readonly" : ""}></td>
      <td><input data-f="dropoff" value="${esc(r.dropoff)}" placeholder="مثال: Hydra, Alger" ${locked ? "readonly" : ""}></td>
      ${cells}
      <td>${r.status === "done" ? `<button class="x copy" title="نسخ">📋</button>` : ""}<button class="x del" title="حذف">✕</button></td></tr>`;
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
  const tr = e.target.closest("tr");
  if (!tr || tr.dataset.i == null) return;
  const r = rows[+tr.dataset.i];
  if (e.target.classList.contains("del")) {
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
  toast(`تمت إضافة ${items.length} مكان`);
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
  if (items.some((p) => p.length < 2)) toast("أكمل خانة الوصول (أو الصق عمود الوصول في أول خانة وصول)");
  $("#batchText").value = "";
  $("#pasteBox").classList.add("hidden");
  saveRows(); renderRows();
};
$("#clearDone").onclick = () => {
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
    b.textContent = n ? `إضافة ${n} للبحث الجاري` : "جاري البحث…";
  } else {
    b.disabled = false;
    b.textContent = n > 1 ? `ابدأ البحث (${n} رحلات)` : "ابدأ البحث";
  }
  $("#stop").classList.toggle("hidden", !isRunning());
}

// ------------------------------------------------------------ run
$("#start").onclick = async () => {
  $("#err").textContent = "";
  const todo = pendingRows();
  if (!todo.length) return ($("#err").textContent = "اكتب مكان الانطلاق ومكان الوصول.");
  const payload = todo.map((r) => ({ key: r.key, pickup: r.pickup.trim(), dropoff: r.dropoff.trim() }));
  try {
    if (isRunning()) {
      try {
        const j = await api(`/api/jobs/${state.job}/trips`, { method: "POST", body: JSON.stringify({ trips: payload }) });
        attach(j.trips, state.job);
        return;
      } catch (e) { if (!/finished/.test(e.message)) throw e; } // search just ended: start a new one
    }
    if (!state.selDevices.size) return ($("#err").textContent = "لا يوجد هاتف مختار.");
    const apps = state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.id);
    if (!apps.length) return ($("#err").textContent = "اختر تطبيقاً واحداً على الأقل.");
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const j = await api("/api/jobs", { method: "POST", body: JSON.stringify({
      trips: payload, apps, mode, serials: [...state.selDevices], lowest: $("#lowest").checked }) });
    if (j.joined) { // the phone was busy: our places were queued in the running search
      if (state.job !== j.id) { state.job = j.id; state.logCount = 0; }
      attach(j.trips, j.id);
      toast("الهاتف مشغول: أُضيفت أماكنك إلى البحث الجاري");
      poll();
      return;
    }
    state.job = j.id; state.logCount = 0; state.lastJob = { status: "running", results: [] };
    $("#log").textContent = "";
    attach(payload.map((t, i) => ({ ...t, id: i })), j.id);
    poll();
  } catch (e) { $("#err").textContent = e.message; }
};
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
  $("#elapsed").textContent = `${j.elapsed} ث` + (j.status === "running" ? "" : j.status === "done" ? " — انتهى" : ` — ${j.status}`);
  if (newResult) loadHistory();
  if (j.status === "running") state.timer = setTimeout(poll, 900);
  else { updateStartButton(); loadHistory(); }
}

// ------------------------------------------------------------ copy helpers
function priceText(r) {
  if (!r || r.min == null) return "";
  const intercity = r.prices.some((p) => (p.option || "").includes("بين الولايات"));
  return `${fmt(r.min)} ${r.currency}${r.lowest != null ? ` (أدنى ${fmt(r.lowest)})` : ""}${intercity ? " (بين الولايات)" : ""}`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea");
    t.value = text; document.body.appendChild(t); t.select();
    document.execCommand("copy"); t.remove();
  }
  toast("تم النسخ ✓");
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
  return `${g.pickup} ← ${g.dropoff} | ${parts.join(" | ") || "لا يوجد سعر"}`;
}

function tripsToTSV(groups, apps) {
  const lowApps = apps.filter((a) => groups.some((g) => g.byApp[a] && g.byApp[a].lowest != null));
  const head = ["الوقت", "الانطلاق", "الوصول", ...apps.flatMap((a) => (lowApps.includes(a) ? [a, `${a} أدنى`] : [a])), "الأرخص"].join("\t");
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
  $("#hist thead").innerHTML = `<tr><th></th><th>الوقت</th><th>الانطلاق</th><th>الوصول</th>${histApps
    .map((a) => `<th><span class="dot" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${esc(color[a] || "#888")}"></span> ${esc(a)}</th>`)
    .join("")}</tr>`;
  $("#hist tbody").innerHTML = histGroups.map((g, i) => {
    const ok = histApps.filter((a) => g.byApp[a] && g.byApp[a].min != null);
    const best = ok.length > 1 ? Math.min(...ok.map((a) => g.byApp[a].min)) : null;
    const cells = histApps.map((a) => {
      const r = g.byApp[a];
      if (!r) return "<td></td>";
      if (r.min == null) return `<td><span class="err" title="${esc(r.error || "")}">فشل</span></td>`;
      const inter = r.prices.some((p) => (p.option || "").includes("بين الولايات"));
      return `<td class="price${r.min === best ? " best" : ""}">${fmt(r.min)} ${esc(r.currency)}${
        r.lowest != null ? `<span class="low">أدنى: ${fmt(r.lowest)}</span>` : ""}${inter ? "<small>بين الولايات</small>" : ""}</td>`;
    }).join("");
    return `<tr><td><button class="ghost copy" data-i="${i}" title="نسخ هذه الرحلة">📋</button></td>
      <td>${g.source ? `<span title="${esc(g.source)}">⏰</span> ` : ""}${esc((g.time || "").slice(5, 16))}</td><td>${esc(g.pickup)}</td><td>${esc(g.dropoff)}</td>${cells}</tr>`;
  }).join("") || `<tr><td colspan="${4 + histApps.length}" class="muted">فارغ</td></tr>`;
}

$("#hist").addEventListener("click", (e) => {
  const b = e.target.closest("button.copy");
  if (b) copyText(tripLine(histGroups[+b.dataset.i], histApps));
});
$("#copyAll").onclick = () => histGroups.length && copyText(tripsToTSV(histGroups, histApps));
$("#clearHist").onclick = async () => { if (confirm("مسح كل السجل؟")) { await api("/api/history", { method: "DELETE" }); loadHistory(); } };
$("#refreshDevices").onclick = () => { lastPhonesJson = ""; loadDevices().then(() => loadApps(true)); };
$("#lowest").checked = load("lowest", true);
$("#lowest").onchange = (e) => save("lowest", e.target.checked);

// ------------------------------------------------------------ scheduled searches
const DAY_NAMES = ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
$("#sDays").innerHTML = DAY_NAMES.map((d, i) => `<label><input type="checkbox" value="${i}" checked>${d}</label>`).join("");

function schedTrips() {
  return rows.filter((r) => r.pickup.trim() && r.dropoff.trim()).map((r) => ({ pickup: r.pickup.trim(), dropoff: r.dropoff.trim() }));
}
function schedKind() { return document.querySelector('input[name="sKind"]:checked').value; }
function updateSchedForm() {
  const k = schedKind();
  document.querySelectorAll("#schedForm .kind-row").forEach((el) => el.classList.toggle("hidden", el.dataset.k !== k));
  const n = schedTrips().length;
  const apps = state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.name);
  $("#sSummary").textContent = n
    ? `سيبحث عن ${n} رحلة من جدول «الأماكن» في: ${apps.join("، ") || "—"}${$("#lowest").checked ? "، مع أقل سعر" : ""}.`
    : "اكتب الأماكن أولاً في جدول «الأماكن» أعلاه، ثم احفظ الجدولة.";
}
$("#newSched").onclick = () => {
  $("#schedForm").classList.toggle("hidden");
  const d = new Date(Date.now() + 3600e3); d.setSeconds(0, 0);
  $("#sAt").value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  updateSchedForm();
};
$("#cancelSched").onclick = () => $("#schedForm").classList.add("hidden");
document.querySelectorAll('input[name="sKind"]').forEach((r) => (r.onchange = updateSchedForm));

$("#saveSched").onclick = async () => {
  const body = {
    name: $("#sName").value.trim(), kind: schedKind(), time: $("#sTime").value, at: $("#sAt").value,
    every: +$("#sEvery").value, days: [...document.querySelectorAll("#sDays input:checked")].map((x) => +x.value),
    trips: schedTrips(), apps: state.apps.filter((a) => state.selApps.has(a.id)).map((a) => a.id),
    mode: document.querySelector('input[name="mode"]:checked').value, lowest: $("#lowest").checked,
    serials: [...state.selDevices],
  };
  try {
    await api("/api/schedules", { method: "POST", body: JSON.stringify(body) });
    $("#schedForm").classList.add("hidden"); $("#sName").value = "";
    toast("✓ حُفظت الجدولة");
    loadSchedules();
  } catch (e) { toast("خطأ: " + e.message); }
};

function when(iso) {
  if (!iso) return "—";
  const d = new Date(iso), diff = (d - Date.now()) / 6e4;
  const t = d.toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (diff > 0 && diff < 60) return `${t} (بعد ${Math.round(diff)} دقيقة)`;
  if (diff >= 60 && diff < 1440) return `${t} (بعد ${Math.round(diff / 60)} ساعة)`;
  return t;
}

async function loadSchedules() {
  let list;
  try { list = await api("/api/schedules"); } catch { return; }
  const names = Object.fromEntries(state.apps.map((a) => [a.id, a.name]));
  $("#schedList").innerHTML = list.length ? list.map((s) => `<div class="sched ${s.enabled ? "" : "off"}">
      <div class="s-head"><label><input type="checkbox" class="s-on" data-id="${s.id}" ${s.enabled ? "checked" : ""}> <b>${esc(s.name)}</b></label>
        <span class="muted">${esc(s.summary)}</span></div>
      <div class="s-info">${s.trips.length} رحلة · ${esc(s.apps.map((a) => names[a] || a).join("، "))}${s.lowest ? " · أقل سعر" : ""}</div>
      <div class="s-info">التالي: <b>${s.enabled ? when(s.next_run) : "متوقفة"}</b>${s.last_run ? ` · آخر مرة: ${when(s.last_run)} — ${esc(s.last_status)}` : ""}</div>
      <div class="s-actions"><button class="ghost s-run" data-id="${s.id}">▶ شغّل الآن</button><button class="ghost s-del" data-id="${s.id}">حذف</button></div>
    </div>`).join("") : '<p class="muted">لا توجد جدولة. اضغط «+ جدولة جديدة».</p>';
}

$("#schedList").addEventListener("click", async (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  try {
    if (e.target.classList.contains("s-run")) {
      const j = await api(`/api/schedules/${id}/run`, { method: "POST" });
      toast(j.message); setTimeout(joinRunning, 800);
    } else if (e.target.classList.contains("s-del")) {
      if (!confirm("حذف هذه الجدولة؟")) return;
      await api(`/api/schedules/${id}`, { method: "DELETE" });
    }
  } catch (err) { toast("خطأ: " + err.message); }
  loadSchedules();
});
$("#schedList").addEventListener("change", async (e) => {
  if (!e.target.classList.contains("s-on")) return;
  try { await api(`/api/schedules/${e.target.dataset.id}`, { method: "POST", body: JSON.stringify({ enabled: e.target.checked }) }); }
  catch (err) { toast("خطأ: " + err.message); }
  loadSchedules();
});

async function loadAutostart() {
  try {
    const j = await api("/api/autostart");
    $("#autoBox").classList.toggle("hidden", !j.available);
    $("#autostart").checked = j.on;
  } catch { $("#autoBox").classList.add("hidden"); }
}
$("#autostart").onchange = async (e) => {
  try {
    const j = await api("/api/autostart", { method: e.target.checked ? "POST" : "DELETE" });
    e.target.checked = j.on;
    toast(j.on ? "✓ سيشتغل البرنامج مع Windows" : "لن يشتغل البرنامج مع Windows");
  } catch (err) { toast("خطأ: " + err.message); }
};

// keep "next run" fresh and pick up searches started by a schedule
setInterval(() => { if (!document.hidden) { loadSchedules(); if (!isRunning()) joinRunning(); } }, 30000);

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
    $("#shareLink").value = "جاري تجهيز الرابط…";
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
  loadSchedules();
  loadAutostart();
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
