// app.js — Armazón de la aplicación (v10.3): ajustes del dispositivo, navegación entre las dos pantallas
// (Inicio: las OC leídas de Drive; Factura: la tabla de facturación y la carga de la factura de una OC y período),
// avisos y preguntas, y un canal de eventos para que los módulos se avisen cambios.
(() => {
  "use strict";
  const APP_VERSION = "10.5";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------------------------------------------------------- ajustes (por dispositivo)
  // Solo el puente a Google. Los nombres "bridgeUrl" y "bridgeKey" no se cambian: los dispositivos ya los tienen.
  const DEFAULTS = { bridgeUrl: "", bridgeKey: "", mailAuto: true };            // mailAuto: preparar solos los borradores de mail (v10.3)
  const VIEJOS = ["apiKey", "sensitivity", "decimals", "catalogVersion", "lector", "zones", "lecturaPreguntar", "catalog", "hiRes", "autoCrop",
    "filterMode", "periodMode", "oc", "unidad", "mailModo", "wppNumero"];                       // ajustes de las versiones con escáner y mails
  let settings = { ...DEFAULTS };
  function loadSettings() {
    try {
      const st = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("settings") || "{}") };
      VIEJOS.forEach((k) => delete st[k]);
      ["visionUsage", "rlV8", "despDia", "totals", "lecturaAlias", "factSel"].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* nada */ } });
      return st;
    } catch (e) { return { ...DEFAULTS }; }
  }
  function saveSettings() { try { localStorage.setItem("settings", JSON.stringify(settings)); } catch (e) { /* nada */ } }
  const URL_OK = /^https:\/\/script\.google(usercontent)?\.com\//;
  const bridgeReady = () => URL_OK.test(String(settings.bridgeUrl || "").trim()) && !!String(settings.bridgeKey || "").trim();

  // ---------------------------------------------------------------- eventos entre módulos
  const listeners = new Map();
  const on = (evt, fn) => { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); return () => listeners.get(evt).delete(fn); };
  const emit = (evt, data) => (listeners.get(evt) || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  // ---------------------------------------------------------------- avisos y preguntas
  // Cuadros propios (no los alert/confirm del navegador, que en el iPhone se ven mal y no se pueden escribir en voseo).
  const msgDialog = $("msgDialog"), msgText = $("msgText"), msgOk = $("msgOk"), msgCancel = $("msgCancel");
  function askConfirm(text, okLabel, cancelLabel) {
    return new Promise((resolve) => {
      msgText.textContent = text;
      msgOk.textContent = okLabel || "Aceptar";
      msgCancel.textContent = cancelLabel || "Cancelar";
      msgCancel.hidden = cancelLabel === null;
      const done = (v) => { msgOk.onclick = msgCancel.onclick = msgDialog.oncancel = null; if (msgDialog.open) msgDialog.close(); resolve(v); };
      msgOk.onclick = () => done(true);
      msgCancel.onclick = () => done(false);
      msgDialog.oncancel = (e) => { e.preventDefault(); done(false); };
      if (!msgDialog.open) msgDialog.showModal();
    });
  }
  const showMessage = (text) => askConfirm(text, "Entendido", null);

  // Aviso flotante abajo (con un botón opcional)
  const toastEl = $("toast");
  let toastTimer = 0;
  function toast(text, opts) {
    opts = opts || {};
    clearTimeout(toastTimer);
    toastEl.innerHTML = "<span>" + esc(text) + "</span>" + (opts.action ? '<button type="button">' + esc(opts.action) + "</button>" : "");
    toastEl.hidden = false;
    const b = toastEl.querySelector("button");
    if (b) b.addEventListener("click", () => { toastEl.hidden = true; if (opts.onAction) opts.onAction(); });
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, opts.ms || (opts.action ? 9000 : 4500));
  }

  // ---------------------------------------------------------------- navegación
  // #inicio · #factura/<clave de la unidad> (el botón "atrás" del celular también funciona)
  const VIEWS = { inicio: $("vInicio"), factura: $("vFactura") };
  let current = "", currentArg = "";
  const hashOf = (view, arg) => view + (arg ? "/" + encodeURIComponent(arg) : "");
  function parse(h) {
    const s = String(h || "").replace(/^#/, ""), i = s.indexOf("/");
    const view = i < 0 ? s : s.slice(0, i);
    let arg = "";
    if (i >= 0) { try { arg = decodeURIComponent(s.slice(i + 1)); } catch (e) { arg = ""; } }
    return VIEWS[view] ? { view, arg } : { view: "inicio", arg: "" };
  }
  function go(view, arg) {
    const h = hashOf(view, arg);
    if (location.hash.slice(1) !== h) location.hash = h;
    else show(h);
  }
  function show(h) {
    const { view, arg } = parse(h);
    const changed = view !== current || arg !== currentArg;
    current = view; currentArg = arg;
    Object.keys(VIEWS).forEach((k) => { VIEWS[k].hidden = k !== view; });
    $("viewTitle").textContent = VIEWS[view].dataset.title || "Facturación";
    $("backBtn").hidden = view === "inicio";
    document.title = (view === "inicio" ? "Facturación" : VIEWS[view].dataset.title) + " · LAG Panificados";
    emit("view", { view, arg, changed });
    if (changed) window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", () => { if (unlocked) show(location.hash); });
  $("backBtn").addEventListener("click", () => go("inicio"));
  $("brandLink").addEventListener("click", (e) => { e.preventDefault(); go("inicio"); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (b && !b.closest("#authScreen")) { e.preventDefault(); go(b.dataset.go, b.dataset.unit || ""); }
  });

  // ---------------------------------------------------------------- ajustes (diálogo)
  const settingsDialog = $("settingsDialog");
  $("settingsBtn").addEventListener("click", () => {
    $("bridgeUrl").value = settings.bridgeUrl || "";
    $("bridgeKey").value = settings.bridgeKey || "";
    $("mailAuto").checked = settings.mailAuto !== false;
    $("bridgeMsg").textContent = ""; $("bridgeMsg").className = "bridge-msg";
    settingsDialog.showModal();
  });
  $("cancelSettings").addEventListener("click", () => settingsDialog.close());
  $("saveSettings").addEventListener("click", () => {
    const before = settings.bridgeUrl + "|" + settings.bridgeKey;
    settings.bridgeUrl = $("bridgeUrl").value.trim();
    settings.bridgeKey = $("bridgeKey").value.trim();
    const antes = settings.mailAuto !== false;
    settings.mailAuto = $("mailAuto").checked;
    saveSettings();
    settingsDialog.close();
    emit("settings", { mailAutoChanged: antes !== settings.mailAuto, bridgeChanged: before !== settings.bridgeUrl + "|" + settings.bridgeKey });
  });
  $("driveReset").addEventListener("click", async () => {
    settingsDialog.close();
    if (await askConfirm("¿Volver a leer todas las OC y los Excel de Drive desde cero? (no se borra nada de Drive ni de la planilla)", "Sí, volver a leer", "Cancelar")) emit("drive:reset");
  });
  $("bridgeTest").addEventListener("click", async () => {
    const url = $("bridgeUrl").value.trim(), key = $("bridgeKey").value.trim(), msg = $("bridgeMsg");
    const say = (t, good) => { msg.textContent = t; msg.className = "bridge-msg " + (good ? "good" : "bad"); };
    if (!URL_OK.test(url)) { say("La dirección debe empezar con https://script.google.com/…", false); return; }
    if (!key) { say("Falta la clave.", false); return; }
    say("Probando…", true);
    try {
      const res = await fetch(url + (url.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key), { redirect: "follow" });
      const out = await res.json();
      if (out.ok && (out.version || 0) >= 7) say("Conexión correcta ✔ (puente v" + out.version + ")", true);
      else if (out.ok && out.version === 6) say("Conecta (puente v6), pero para cruzar con la planilla de Facturación hay que actualizarlo a la versión 7 (INSTRUCCIONES-PUENTE.txt).", false);
      else if (out.ok) say("Conecta, pero el puente es la versión " + (out.version || "anterior") + ": actualizalo a la 7 (INSTRUCCIONES-PUENTE.txt).", false);
      else say(out.error === "Clave incorrecta" ? "La clave no coincide con la del puente." : "El puente respondió: " + out.error, false);
    } catch (e) { say("No se pudo conectar. Revisá internet, la dirección y que el acceso sea “Cualquier persona”.", false); }
  });

  // ---------------------------------------------------------------- instalación como aplicación
  const installBtn = $("installBtn");
  let installEvt = null;
  const isStandalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (!isStandalone()) installBtn.hidden = false; });
  window.addEventListener("appinstalled", () => { installBtn.hidden = true; installEvt = null; toast("Aplicación instalada ✔"); });
  installBtn.addEventListener("click", async () => {
    if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { /* nada */ } installEvt = null; installBtn.hidden = true; return; }
    showMessage("Para instalarla en el iPhone:\n\n1. Abrí esta página en Safari.\n2. Tocá el botón Compartir (el cuadrado con la flecha hacia arriba).\n3. Elegí “Añadir a pantalla de inicio”.\n4. Tocá “Añadir”.");
  });
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent) && !isStandalone()) installBtn.hidden = false;
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("No se pudo registrar el service worker:", e));
  }

  // ---------------------------------------------------------------- archivos
  const blobToBase64 = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] || "");
    r.onerror = () => rej(new Error("No se pudo leer el archivo"));
    r.readAsDataURL(blob);
  });
  const b64ToBytes = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };

  // ---------------------------------------------------------------- inicio
  settings = loadSettings();
  saveSettings();                                   // limpia del navegador los ajustes de versiones anteriores
  $("verTag").textContent = "v" + APP_VERSION;
  $("verLabel").textContent = APP_VERSION;
  let unlocked = false;
  const start = () => { unlocked = true; emit("unlock"); show(location.hash); };

  window.App = {
    version: APP_VERSION, esc, on, emit, go, current: () => current, currentArg: () => currentArg,
    settings: () => settings, saveSettings, bridgeReady,
    askConfirm, showMessage, toast, blobToBase64, b64ToBytes,
    isUnlocked: () => unlocked
  };
  // Se arranca cuando todos los módulos ya cargaron (los <script> van en orden y este evento llega al final).
  window.addEventListener("DOMContentLoaded", () => { if (window.LAGAuth) window.LAGAuth.onUnlock(start); else start(); });
})();
