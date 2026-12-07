#!/usr/bin/env node
// version.js — Revisa y prepara la publicación de una versión de la página «Facturación LAG» (el repositorio).
//
// Uso (desde cualquier carpeta):
//   node version.js revisar [--repo carpeta]                       ¿está todo listo para publicar? (no cambia nada)
//   node version.js subir --a 10.3 [--repo carpeta] [--escribir]   sube el número de versión en todos lados y arma
//                                                                   el bloque «NOVEDADES» de LEEME-PUBLICAR.txt
//                                                                   (sin --escribir solo muestra lo que cambiaría)
//   node version.js archivos [--repo carpeta] [--desde 10.1]       archivos nuevos / cambiados / borrados desde una versión
// Solo toca archivos del repositorio local, y solo con «subir --escribir». No hace commits ni publica nada.
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const k = a.slice(2), v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) out[k] = true; else { out[k] = v; i++; }
  }
  return out;
}
const a = args(process.argv.slice(2)), cmd = a._[0] || "revisar";
const repo = path.resolve(a.repo && a.repo !== true ? a.repo : process.cwd());
const R = (f) => path.join(repo, f);
const leer = (f) => (fs.existsSync(R(f)) ? fs.readFileSync(R(f), "utf8") : null);
const git = (args_) => { const r = cp.spawnSync("git", args_, { cwd: repo, encoding: "utf8" }); return r.status === 0 ? r.stdout : null; };
const NO_PAGINA = /^(skills\/|\.github\/|\.gitignore$|\.claude\/)/;          // no son parte de la página publicada

// ---------- Dónde está el número de versión ----------
// Cada lugar: archivo, expresión (el grupo 1 es el número), cómo escribirlo
const LUGARES = [
  { archivo: "app.js", nombre: "APP_VERSION", re: /const APP_VERSION = "(\d+\.\d+(?:\.\d+)?)"/, poner: (v) => 'const APP_VERSION = "' + v + '"' },
  { archivo: "index.html", nombre: "#verTag", re: /id="verTag">v(\d+\.\d+(?:\.\d+)?)</, poner: (v) => 'id="verTag">v' + v + "<" },
  { archivo: "index.html", nombre: "#verLabel", re: /id="verLabel">(\d+\.\d+(?:\.\d+)?)</, poner: (v) => 'id="verLabel">' + v + "<" },
  { archivo: "index.html", nombre: ".auth-ver", re: /class="auth-ver">v(\d+\.\d+(?:\.\d+)?)</, poner: (v) => 'class="auth-ver">v' + v + "<" },
  { archivo: "sw.js", nombre: "VERSION del service worker", re: /const VERSION = "facturacion-v(\d+\.\d+\.\d+)"/, poner: (v) => 'const VERSION = "facturacion-v' + tres(v) + '"', tres: true },
  { archivo: "LEEME-PUBLICAR.txt", nombre: "título de LEEME-PUBLICAR.txt", re: /^FACTURACIÓN LAG · LAG PANIFICADOS SRL — versión (\d+\.\d+(?:\.\d+)?)/m, poner: (v) => "FACTURACIÓN LAG · LAG PANIFICADOS SRL — versión " + v }
];
const tres = (v) => (String(v).split(".").length === 2 ? v + ".0" : String(v));
const dos = (v) => String(v).replace(/\.0$/, "");

function versiones() {
  return LUGARES.map((l) => { const t = leer(l.archivo), m = t && l.re.exec(t); return Object.assign({}, l, { valor: m ? m[1] : null }); });
}
const novedades = () => { const t = leer("LEEME-PUBLICAR.txt") || ""; const m = /^NOVEDADES v(\d+\.\d+(?:\.\d+)?)/m.exec(t); return m ? m[1] : null; };
function bloqueNovedades(v) {
  const t = leer("LEEME-PUBLICAR.txt") || "", i = t.search(new RegExp("^NOVEDADES v" + v.replace(/\./g, "\\.") + "\\b", "m"));
  if (i < 0) return "";
  const j = t.slice(i + 1).search(/^NOVEDADES v/m);
  return j < 0 ? t.slice(i) : t.slice(i, i + 1 + j);
}

// ---------- Archivos cambiados desde una versión (git) ----------
function commitDe(v) {                                              // el commit que puso APP_VERSION = v
  const o = git(["log", "--reverse", "--format=%H", "-S", 'APP_VERSION = "' + v + '"', "--", "app.js"]);
  return o ? o.split("\n").filter(Boolean)[0] || null : null;
}
function cambiosDesde(commit) {
  const out = new Map();
  const poner = (st, f) => { if (!f || NO_PAGINA.test(f)) return; const prev = out.get(f); if (prev === "A" && st === "M") return; if (prev === "D" && st === "A") { out.set(f, "M"); return; } out.set(f, st); };
  if (commit) (git(["diff", "--name-status", "--no-renames", commit, "HEAD"]) || "").split("\n").filter(Boolean).forEach((l) => { const [s, f] = l.split("\t"); poner(s[0], f); });
  (git(["status", "--porcelain", "--untracked-files=all"]) || "").split("\n").filter(Boolean).forEach((l) => {
    const st = l.slice(0, 2), f = l.slice(3).replace(/^"|"$/g, "");
    poner(st === "??" || st.includes("A") ? "A" : st.includes("D") ? "D" : "M", f);
  });
  return out;
}
const listas = (m) => {
  const por = { A: [], M: [], D: [] };
  for (const [f, s] of m) (por[s] || por.M).push(f);
  Object.values(por).forEach((x) => x.sort());
  return { nuevos: por.A, cambiados: por.M, borrados: por.D };
};

// ---------- Revisar ----------
function revisar() {
  const errores = [], avisos = [], ok = [];
  if (!leer("app.js") || !leer("index.html") || !leer("sw.js")) throw new Error("No parece el repositorio de la página (falta app.js, index.html o sw.js en " + repo + "). Pasá --repo <carpeta>.");
  // 1. versión en todos lados
  const vs = versiones(), base = vs[0].valor;
  vs.forEach((l) => { if (!l.valor) errores.push("No encontré el número de versión en " + l.archivo + " (" + l.nombre + ")."); });
  const distintas = vs.filter((l) => l.valor && (l.tres ? l.valor !== tres(base) : dos(l.valor) !== dos(base)));
  if (distintas.length) errores.push("El número de versión no coincide: " + vs.map((l) => l.nombre + " = " + (l.valor || "?")).join(", ") + ".");
  else ok.push("La versión es " + base + " en todos lados (APP_VERSION, #verTag, #verLabel, .auth-ver, sw.js «facturacion-v" + tres(base) + "», título de LEEME-PUBLICAR.txt).");
  const nov = novedades();
  if (!nov) errores.push("LEEME-PUBLICAR.txt no tiene ningún bloque «NOVEDADES vX.Y».");
  else if (dos(nov) !== dos(base)) errores.push("El primer bloque de LEEME-PUBLICAR.txt es «NOVEDADES v" + nov + "», pero la versión es " + base + ".");
  else if (/\(TÍTULO CORTO DEL CAMBIO|\(Qué cambia para quien usa la página/.test(bloqueNovedades(dos(base)))) errores.push("Falta completar el bloque «NOVEDADES v" + nov + "» de LEEME-PUBLICAR.txt (todavía tiene el texto entre paréntesis de la plantilla).");
  else ok.push("LEEME-PUBLICAR.txt empieza con «NOVEDADES v" + nov + "».");

  // 2. scripts de index.html, FILES de sw.js y archivos en disco
  const html = leer("index.html"), sw = leer("sw.js");
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  const mFiles = /const FILES = \[([\s\S]*?)\];/.exec(sw), files = mFiles ? [...mFiles[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  if (!files.length) errores.push("No encontré la lista FILES en sw.js.");
  scripts.forEach((s) => { if (!fs.existsSync(R(s))) errores.push("index.html carga «" + s + "», que no existe."); if (!files.includes(s)) errores.push("«" + s + "» está en index.html pero no en FILES de sw.js (la página no andaría sin internet)."); });
  files.filter((f) => f !== "./").forEach((f) => { if (!fs.existsSync(R(f))) errores.push("FILES de sw.js tiene «" + f + "», que no existe: la instalación del service worker falla entera."); });
  const raiz = fs.readdirSync(repo).filter((f) => /\.(js|css)$/.test(f) && f !== "sw.js");
  raiz.filter((f) => !files.includes(f) && !scripts.includes(f)).forEach((f) => avisos.push("«" + f + "» está en la carpeta pero no en FILES de sw.js ni en index.html (¿sobra?)."));
  for (const m of (leer("manifest.webmanifest") || "").matchAll(/"src"\s*:\s*"([^"]+)"/g)) if (!fs.existsSync(R(m[1]))) errores.push("manifest.webmanifest usa «" + m[1] + "», que no existe.");
  if (!errores.some((e) => /index\.html|sw\.js|manifest/.test(e))) ok.push(scripts.length + " scripts en index.html, todos en FILES de sw.js; los " + files.length + " archivos de FILES existen.");
  // orden: los módulos tienen que cargarse antes que los que los usan
  const orden = ["firebase-sdk.js", "firebase-config.js", "auth.js", "period.js", "pdfcrypt.js", "pdftext.js", "ocparse.js", "factparse.js", "xlsx.js", "despachos.js", "grupol.js", "cruce.js", "flujo.js", "correos.js", "app.js"];
  const pos = (f) => scripts.indexOf(f);
  for (let i = 1; i < orden.length; i++) if (pos(orden[i]) >= 0 && pos(orden[i - 1]) >= 0 && pos(orden[i]) < pos(orden[i - 1])) errores.push("En index.html, «" + orden[i] + "» se carga antes que «" + orden[i - 1] + "», y depende de él.");

  // 3. sintaxis
  const malos = [];
  for (const f of fs.readdirSync(repo).filter((x) => x.endsWith(".js"))) { const r = cp.spawnSync(process.execPath, ["--check", R(f)], { encoding: "utf8" }); if (r.status !== 0) malos.push(f + ": " + (r.stderr.split("\n").find((l) => /Error/.test(l)) || "error")); }
  if (leer("puente-google/Codigo.gs") !== null) {
    const tmp = path.join(os.tmpdir(), "Codigo-" + process.pid + ".js");
    fs.writeFileSync(tmp, leer("puente-google/Codigo.gs"));
    const r = cp.spawnSync(process.execPath, ["--check", tmp], { encoding: "utf8" }); fs.unlinkSync(tmp);
    if (r.status !== 0) malos.push("puente-google/Codigo.gs: " + (r.stderr.split("\n").find((l) => /Error/.test(l)) || "error"));
  }
  // la clave del puente nunca va al repositorio (es público): tiene que quedar «CAMBIAR»
  const clave = /^const CLAVE = "([^"]*)"/m.exec(leer("puente-google/Codigo.gs") || "");
  if (clave && clave[1] !== "CAMBIAR") errores.push("puente-google/Codigo.gs tiene una clave puesta en la línea CLAVE: en el repositorio tiene que quedar «CAMBIAR» (la clave real va solo en script.google.com).");
  if (malos.length) malos.forEach((m) => errores.push("Error de sintaxis en " + m));
  else ok.push("Todos los .js (y el puente Codigo.gs) pasan «node --check».");

  // 4. lo cambiado desde la versión anterior, contra lo que dice NOVEDADES
  const anterior = (() => { const o = git(["log", "--format=%H", "--", "app.js"]); if (!o) return null;
    for (const c of o.split("\n").filter(Boolean)) { const t = git(["show", c + ":app.js"]) || ""; const m = /APP_VERSION = "([^"]+)"/.exec(t); if (m && dos(m[1]) !== dos(base)) return m[1]; } return null; })();
  if (git(["rev-parse", "HEAD"]) === null) avisos.push("No es un repositorio git (o no está git): no puedo ver qué archivos cambiaron.");
  else {
    const cAnt = anterior ? commitDe(anterior) : null;
    // desde la versión anterior: lo que tiene que listar NOVEDADES de esta versión
    if (cAnt) {
      // diff desde el commit que publicó la versión anterior (sus propios cambios no cuentan) hasta hoy, más lo sin commitear
      const ch = cambiosDesde(cAnt), l = listas(ch), bloque = bloqueNovedades(dos(base));
      const nombrados = (bloque.match(/[\w./-]+\.(js|css|html|txt|gs|rules|png|webmanifest|md)/g) || []);
      const falta = [...ch.keys()].filter((f) => !nombrados.some((n) => n === f || f.endsWith("/" + n) || n.endsWith("/" + f)));
      if (!ch.size) ok.push("No hay archivos de la página cambiados desde la v" + anterior + ".");
      else if (falta.length) avisos.push("Cambiaron desde la v" + anterior + " y no están en «NOVEDADES v" + dos(base) + "»: " + falta.join(", ") + ".");
      else ok.push("«NOVEDADES v" + dos(base) + "» nombra todos los archivos cambiados desde la v" + anterior + " (" + ch.size + ").");
      if (ch.has("puente-google/Codigo.gs") && !/PUENTE/i.test(bloque)) avisos.push("Cambió el puente (Codigo.gs): NOVEDADES tiene que decir que hay que volver a publicarlo («Nueva versión»), paso a paso.");
      if (ch.has("firestore.rules") && !/REGLAS|FIREBASE/i.test(bloque)) avisos.push("Cambiaron las reglas de Firebase (firestore.rules): NOVEDADES tiene que decir que hay que volver a publicarlas en la consola.");
      if (l.borrados.length && !/BORRADOS/i.test(bloque)) avisos.push("Se borraron archivos (" + l.borrados.join(", ") + "): NOVEDADES tiene que listarlos en «Archivos BORRADOS».");
    }
    // sin commitear
    const sin = (git(["status", "--porcelain"]) || "").split("\n").filter(Boolean);
    if (sin.length) avisos.push("Hay " + sin.length + " archivo(s) sin commitear: " + sin.slice(0, 8).map((x) => x.slice(3)).join(", ") + (sin.length > 8 ? "…" : "") + ".");
    const rama = (git(["rev-parse", "--abbrev-ref", "HEAD"]) || "").trim();
    if (rama) ok.push("Rama actual: " + rama + (rama === "main" ? " (GitHub Pages publica desde main)." : " (GitHub Pages publica desde main: hasta que esto llegue a main, la página no cambia)."));
  }
  return { version: base, errores, avisos, ok };
}

// ---------- Subir de versión ----------
function subir(nueva) {
  if (!/^\d+\.\d+(\.\d+)?$/.test(nueva || "")) throw new Error("Decí la versión nueva con --a, por ejemplo --a 10.3 (o 10.3.1).");
  const vs = versiones(), actual = vs[0].valor;
  if (!actual) throw new Error("No encontré APP_VERSION en app.js.");
  const cmp = (x, y) => { const p = tres(x).split(".").map(Number), q = tres(y).split(".").map(Number); for (let i = 0; i < 3; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; };
  if (cmp(nueva, actual) <= 0) throw new Error("La versión nueva (" + nueva + ") tiene que ser mayor que la actual (" + actual + ").");
  const cambios = [];
  const porArchivo = new Map();
  for (const l of vs) {
    if (!l.valor) { cambios.push({ archivo: l.archivo, nombre: l.nombre, error: "no encontré dónde está la versión" }); continue; }
    const t = porArchivo.get(l.archivo) || leer(l.archivo);
    const viejo = l.re.exec(t)[0], nuevo = l.poner(nueva);
    porArchivo.set(l.archivo, t.replace(l.re, nuevo));
    cambios.push({ archivo: l.archivo, nombre: l.nombre, de: viejo, a: nuevo });
  }
  // bloque de NOVEDADES con los archivos cambiados desde que se publicó la versión actual
  const c = commitDe(actual), l = listas(cambiosDesde(c));
  l.cambiados = [...new Set(l.cambiados.concat(["app.js", "index.html", "sw.js", "LEEME-PUBLICAR.txt"]))].filter((f) => !l.nuevos.includes(f)).sort();
  const todos = l.nuevos.concat(l.cambiados, l.borrados);
  const linea = (xs) => (xs.length ? xs.join(", ") : "ninguno") + ".";
  const envolver = (t) => { const out = []; let cur = ""; for (const w of t.split(" ")) { if ((cur + " " + w).length > 112 && cur) { out.push(cur); cur = "  " + w; } else cur = cur ? cur + " " + w : w; } if (cur) out.push(cur); return out.join("\n"); };
  const bloque = ["NOVEDADES v" + nueva + " · " + (a.titulo && a.titulo !== true ? String(a.titulo).toUpperCase() : "(TÍTULO CORTO DEL CAMBIO, EN MAYÚSCULAS)"),
    "- (Qué cambia para quien usa la página, en castellano simple: qué pantalla, qué botón, qué hace distinto.)",
    todos.includes("puente-google/Codigo.gs") ? "- ⚠ OBLIGATORIO: ACTUALIZAR EL PUENTE DE GOOGLE (puente-google/Codigo.gs). Son los pasos de INSTRUCCIONES-PUENTE.txt,\n  «ACTUALIZAR EL PUENTE QUE YA TENÉS»: pegar el código nuevo, volver a poner tu clave en la línea CLAVE, guardar,\n  ejecutar \"autorizar\" y publicar una \"Nueva versión\". Después, Ajustes > \"Probar conexión\"." : "- No hace falta tocar el puente de Google.",
    todos.includes("firestore.rules") ? "- ⚠ Hay que volver a publicar las reglas de Firebase: INSTRUCCIONES-USUARIOS.txt, paso 5 (pegar firestore.rules en la consola)." : "- No hace falta tocar las reglas de Firebase.",
    envolver("- Archivos NUEVOS: " + linea(l.nuevos)), envolver("- Archivos CAMBIADOS: " + linea(l.cambiados)), envolver("- Archivos BORRADOS: " + linea(l.borrados)), "", ""].join("\n");
  let leeme = porArchivo.get("LEEME-PUBLICAR.txt");
  if (leeme !== undefined) {
    const i = leeme.search(/^NOVEDADES v/m);
    leeme = i >= 0 ? leeme.slice(0, i) + bloque + leeme.slice(i) : leeme + "\n" + bloque;
    porArchivo.set("LEEME-PUBLICAR.txt", leeme);
  }
  if (a.escribir) for (const [f, t] of porArchivo) fs.writeFileSync(R(f), t);
  return { actual, nueva, cambios, bloque, escrito: !!a.escribir };
}

// ---------- Salida ----------
try {
  if (cmd === "revisar") {
    const r = revisar();
    if (a.json) { console.log(JSON.stringify(r, null, 1)); process.exit(r.errores.length ? 1 : 0); }
    const out = ["# Revisión de la versión " + r.version, ""];
    out.push(r.errores.length ? "✗ **No está lista para publicar** (" + r.errores.length + " error(es))." : r.avisos.length ? "✔ **Lista**, con avisos." : "✔ **Lista para publicar.**", "");
    if (r.errores.length) out.push("## Errores", ...r.errores.map((x) => "- ✗ " + x), "");
    if (r.avisos.length) out.push("## Avisos", ...r.avisos.map((x) => "- ⚠ " + x), "");
    out.push("## Bien", ...r.ok.map((x) => "- ✔ " + x));
    console.log(out.join("\n"));
    process.exit(r.errores.length ? 1 : 0);
  } else if (cmd === "subir") {
    const r = subir(a.a);
    const out = ["# Versión " + r.actual + " → " + r.nueva + (r.escrito ? " (escrito)" : " (prueba: no se cambió nada; agregá --escribir)"), "", "## Cambios", ""];
    r.cambios.forEach((c) => out.push(c.error ? "- ✗ " + c.archivo + " (" + c.nombre + "): " + c.error : "- " + c.archivo + " (" + c.nombre + "): `" + c.de + "` → `" + c.a + "`"));
    out.push("", "## Bloque nuevo al principio de LEEME-PUBLICAR.txt", "", "```", r.bloque.trimEnd(), "```", "", "Completá el título y la explicación del bloque (lo que está entre paréntesis) antes de publicar.");
    console.log(out.join("\n"));
  } else if (cmd === "archivos") {
    const v = a.desde && a.desde !== true ? String(a.desde) : versiones()[0].valor, c = commitDe(v);
    if (!c) throw new Error("No encontré el commit de la versión " + v + " en git.");
    const l = listas(cambiosDesde(c));
    console.log(["# Archivos de la página cambiados desde que se publicó la v" + v, "", "- NUEVOS: " + (l.nuevos.join(", ") || "ninguno"), "- CAMBIADOS: " + (l.cambiados.join(", ") || "ninguno"), "- BORRADOS: " + (l.borrados.join(", ") || "ninguno")].join("\n"));
  } else throw new Error("No conozco el comando «" + cmd + "». Usá: revisar, subir o archivos.");
} catch (e) { console.error("Error: " + (process.env.LAG_DEBUG ? e.stack : e.message)); process.exit(2); }
