// lag.js — Ayudas comunes de las skills de LAG Panificados.
//
// Al empaquetar (skills/empaquetar.py) este archivo se copia en scripts/lib/ de cada skill, junto con los módulos de la
// página (period.js, pdftext.js, ocparse.js, factparse.js, xlsx.js, despachos.js, grupol.js, cruce.js, flujo.js,
// correos.js). Así cada skill usa exactamente la misma lógica que la página de Facturación.
//
// Solo lee archivos locales: nunca escribe en Drive, en la planilla ni en Gmail.
"use strict";
// Fechas en hora de Argentina aunque la computadora donde corre esté en otra zona (p. ej. UTC)
if (!process.env.TZ) process.env.TZ = "America/Argentina/Buenos_Aires";
const fs = require("fs"), path = require("path");
const L = (n) => require(path.join(__dirname, n));
const P = L("period.js"), PT = L("pdftext.js"), OC = L("ocparse.js"), FP = L("factparse.js"), X = L("xlsx.js"),
  D = L("despachos.js"), G = L("grupol.js"), C = L("cruce.js"), F = L("flujo.js"), Co = L("correos.js");

// ---------- Argumentos de la línea de comandos: --clave valor, --bandera, y sueltos ----------
function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const k = a.slice(2), v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) { out[k] = true; continue; }
    if (out[k] === undefined) out[k] = v; else out[k] = [].concat(out[k], v);
    i++;
  }
  return out;
}
const lista = (v) => (v === undefined || v === true ? [] : [].concat(v));

// ---------- Fechas ----------
// "2026-12-07" o "7/12/2026" (día/mes/año) → Date al mediodía; sin valor, hoy.
function hoy(s) {
  if (!s || s === true) { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12); }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s).trim());
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim());
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], 12);
  throw new Error("Fecha no reconocida: " + s + " (usá AAAA-MM-DD o DD/MM/AAAA)");
}
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const fechaLarga = (d) => DIAS[d.getDay()] + " " + d.getDate() + "/" + (d.getMonth() + 1) + "/" + d.getFullYear();
const ymd = (o) => o.y + "-" + String(o.m).padStart(2, "0") + "-" + String(o.d).padStart(2, "0");
const dmy = (o) => o.d + "/" + o.m + "/" + o.y;
const $ = (n) => (n === null || n === undefined || n === "" || isNaN(n) ? "—" : "$ " + OC.fmtMoney(Math.round(Number(n) * 100) / 100));

// ---------- Archivos ----------
function bytes(f) { return new Uint8Array(fs.readFileSync(f)); }
function buffer(f) { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
// JSON tal como lo guardan los conectores (a veces envuelto en {content: ...} o como texto)
function leerJson(f) {
  let t = fs.readFileSync(f, "utf8").trim();
  let o;
  try { o = JSON.parse(t); } catch (e) {
    const i = t.indexOf("{"), j = t.indexOf("[");
    const k = i < 0 ? j : j < 0 ? i : Math.min(i, j);
    if (k < 0) throw new Error("El archivo " + f + " no tiene JSON.");
    o = JSON.parse(t.slice(k));
  }
  if (o && typeof o.content === "string") { try { o = JSON.parse(o.content); } catch (e) { /* queda como está */ } }
  else if (o && o.content && typeof o.content === "object" && !Array.isArray(o.content) && !o.sheets) o = o.content;
  return o;
}
// Archivos de una lista de rutas (archivos o carpetas), filtrados por extensión
function archivos(rutas, re) {
  const out = [];
  for (const r of lista(rutas)) {
    if (!fs.existsSync(r)) throw new Error("No existe: " + r);
    if (fs.statSync(r).isDirectory()) fs.readdirSync(r).sort().forEach((n) => { if (!re || re.test(n)) out.push(path.join(r, n)); });
    else out.push(r);
  }
  return out;
}

// ---------- PDF: OC y facturas ----------
async function paginas(f) {
  const t = await PT.extract(buffer(f));
  if (!t.hasText) throw new Error(path.basename(f) + " no tiene texto (es una foto o un escaneo): no se puede leer.");
  return t.pages;
}
// OC de Cook Master o de Grupo L (formato SAP). opt: {anio, mes} del mes de la carpeta de Drive (si no, el de la OC)
async function leerOc(f, opt) {
  opt = opt || {};
  const pages = await paginas(f), parsed = OC.parseAnyOc(pages);
  const cliente = opt.cliente || (parsed.format === "sap" ? "grupol" : "cookmaster");
  let anio = Number(opt.anio) || 0, mes = Number(opt.mes) || 0;
  if (!anio || !mes) {
    const m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(parsed.deliveryDate || parsed.emission || "");
    if (m) { anio = +m[3]; mes = +m[2]; }
  }
  const rec = F.ocRecord(parsed, { cliente, anio, mes, archivo: path.basename(f) });
  if (opt.sede) rec.sede = opt.sede;
  return rec;
}
// Factura o nota de crédito de ARCA: nombre del archivo (CUIT_tipo_pv_número.pdf) + lo leído del PDF
async function leerFactura(f) {
  const nombre = FP.parseName(path.basename(f));
  const inv = FP.parseInvoice(await paginas(f));
  if (nombre && !inv.code) Object.assign(inv, { code: nombre.code, pv: nombre.pv, numero: nombre.number });
  if (nombre && nombre.sign) inv.sign = nombre.sign;
  inv.archivo = path.basename(f);
  inv.nombre = nombre;
  inv.tipoPlanilla = FP.planillaTipo(inv.code, inv.asociado) || inv.letter || "";
  return inv;
}
// Cliente de una factura, por el receptor
function clienteDeFactura(inv) {
  const r = String((inv && inv.receptor) || "");
  if (/COOK\s*MASTER/i.test(r)) return "cookmaster";
  if (/TEYLEM|GRUPO\s*L\b|BLUE CATERING|EQUIS QUINCE|FORAIN|LOGISTICAL|ATLANTICO/i.test(r)) return "grupol";
  return null;
}
// Hoja de la planilla de una factura, por el emisor: cada hoja es un emisor
function hojaDeEmisor(inv, hojas) {
  const e = norm((inv && inv.emisor) || "");
  if (!e) return null;
  const toks = e.split(" ").filter((t) => t.length > 2 && !/^(SRL|SA|S|R|L|DE|LA|LOS|LAS)$/.test(t));
  let mejor = null, max = 0;
  for (const h of hojas || []) {
    const n = norm(h.nombre), raz = (h.razon || []).map(norm).join(" ");
    const pts = toks.filter((t) => n.includes(t) || raz.includes(t)).length;
    if (pts > max) { max = pts; mejor = h; }
  }
  return mejor;
}

// ---------- Excel ----------
const leerLibro = (f) => X.read(buffer(f));                       // async: devuelve {sheets: [{name, hidden, rows}]}
async function leerSemanal(f) {
  const w = G.parseWeekly(await leerLibro(f), path.basename(f));
  w.archivo = path.basename(f);
  return w;
}

// ---------- Planilla de Facturación ----------
const MESES = P.MESES.map((m) => norm(m));
function norm(s) { return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim(); }
const clave = (s) => norm(s).replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
// Fecha de serie de Google Sheets (días desde 30/12/1899) → {y, m, d}
function deSerie(n) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
const valida = (o) => o && o.m >= 1 && o.m <= 12 && o.d >= 1 && o.d <= P.lastDay(o.y, o.m);

// Convierte lo que devuelven los conectores en hojas: [{nombre, indice, gid, celdas: [[{v, txt, serie}]]}]
//  · get_spreadsheet con includeGridData (effectiveValue / formattedValue): las fechas vienen como número de serie (exacto);
//  · get_values: todo como texto, con las fechas en el formato de la planilla (puede ser mes/día/año).
function hojasDe(entradas) {
  const out = [];
  const agregar = (nombre, indice, gid, filas) => out.push({ nombre: String(nombre || "Hoja " + (out.length + 1)).trim(), indice: indice == null ? out.length : indice, gid: gid == null ? null : gid, celdas: filas });
  const deValores = (vals) => (vals || []).map((r) => (r || []).map((x) => ({ v: x, txt: x == null ? "" : String(x), serie: false })));
  const deGrilla = (rowData) => (rowData || []).map((r) => ((r && r.values) || []).map((c) => {
    const ev = (c && c.effectiveValue) || {}, txt = c && c.formattedValue != null ? String(c.formattedValue) : "";
    if (ev.numberValue !== undefined) return { v: ev.numberValue, txt, serie: true };
    if (ev.stringValue !== undefined) return { v: ev.stringValue, txt: txt || ev.stringValue, serie: false };
    if (ev.boolValue !== undefined) return { v: ev.boolValue, txt, serie: false };
    return { v: txt, txt, serie: false };
  }));
  const una = (o, i) => {
    if (!o) return;
    if (Array.isArray(o)) { o.forEach(una); return; }
    if (o.content && typeof o.content === "object") { una(o.content); return; }
    if (o.sheets) { o.sheets.forEach((sh) => { const pr = sh.properties || {}; const rd = ((sh.data || [])[0] || {}).rowData; agregar(pr.title, pr.index, pr.sheetId, deGrilla(rd)); }); return; }
    if (o.valueRanges) { o.valueRanges.forEach(una); return; }
    if (o.values) {
      const nombre = o.hoja || o.nombre || (/^'?(.+?)'?!/.exec(o.range || "") || [])[1];
      agregar(nombre, o.indice, o.gid, deValores(o.values)); return;
    }
  };
  [].concat(entradas).forEach(una);
  return out;
}

// Lee las hojas de la planilla. Devuelve {hojas: [{nombre, indice, gid, razon, filas, bloques, avisos}]}
//  filas: como las devuelve el puente (planillaLeer): {fila, fecha, numero, tipo, descripcion, subtotal, iva, total, estado}
//         más {razon, fc, remitos, fechaPago, fechaOrigen: "celda" | "texto" | "deducida" | "", fechaDudosa, bloque}
//  bloques: los totales de cada mes {nombre, mes, fila, iva, final, desde, hasta}
function planilla(entradas) {
  const hojas = [];
  for (const h of hojasDe(entradas)) {
    const c = columnas(h.celdas);
    if (!c) continue;                                              // hoja sin la tabla de facturas
    const filas = [], bloques = [], avisos = [];
    const cel = (r, k) => (k && r[k - 1]) || { v: "", txt: "", serie: false };
    let desde = c.header + 1;
    for (let i = c.header; i < h.celdas.length; i++) {
      const r = h.celdas[i] || [], nro = i + 1, a = norm(cel(r, 1).txt);
      const mi = MESES.indexOf(a);
      if (mi >= 0) { bloques.push({ nombre: P.MESES[mi], mes: mi + 1, fila: nro, iva: C.importe(cel(r, c.iva).v), final: C.importe(cel(r, c.final).v), desde, hasta: nro - 1 }); desde = nro + 1; continue; }
      const vacia = [c.fecha, c.numero, c.tipo, c.razon, c.desc, c.subtotal].filter(Boolean).every((k) => String(cel(r, k).txt).trim() === "");
      if (vacia) continue;
      const fe = cel(r, c.fecha);
      let fecha = "", fechaOrigen = "";
      if (fe.serie && typeof fe.v === "number") { fecha = ymd(deSerie(fe.v)); fechaOrigen = "celda"; }
      else if (String(fe.txt).trim()) { fecha = String(fe.txt).trim(); fechaOrigen = "texto"; }
      filas.push({
        fila: nro, fecha, fechaOrigen, numero: String(cel(r, c.numero).txt).trim(), tipo: String(cel(r, c.tipo).txt).trim(),
        razon: String(cel(r, c.razon).txt).trim(), descripcion: String(cel(r, c.desc).txt).trim(),
        subtotal: cel(r, c.subtotal).v, iva: cel(r, c.iva).v, total: cel(r, c.final).v,
        remitos: String(cel(r, c.remitos).txt).trim(), fc: String(cel(r, c.fc).txt).trim(), estado: String(cel(r, c.estado).txt).trim(),
        fechaPago: String(cel(r, c.pago).txt).trim()
      });
    }
    // Bloque (mes) de cada fila: el del total que la cierra; las filas después del último total son del mes siguiente
    filas.forEach((f) => {
      const b = bloques.find((x) => f.fila >= x.desde && f.fila <= x.hasta);
      if (b) f.bloque = b.nombre;
      else { const u = bloques[bloques.length - 1]; f.bloque = u ? P.MESES[u.mes % 12] + " (sin total todavía)" : ""; f.bloqueMes = u ? (u.mes % 12) + 1 : 0; }
      if (b) f.bloqueMes = b.mes;
    });
    // Fechas que vienen como texto ambiguo (get_values muestra las fechas como mes/día/año si la planilla está en inglés):
    // se elige la lectura (día/mes o mes/día) más cerca del mes del bloque
    filas.forEach((f) => {
      if (f.fechaOrigen !== "texto") return;
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(f.fecha);
      if (!m) { f.fechaDudosa = "no es una fecha"; return; }
      const y = +m[3], dm = { y, m: +m[2], d: +m[1] }, md = { y, m: +m[1], d: +m[2] };
      const ops = [dm, md].filter(valida);
      if (!ops.length) { f.fechaDudosa = "fecha imposible"; return; }
      let elegida = ops[0];
      if (ops.length === 2 && dm.m !== md.m && f.bloqueMes) {
        const dist = (o) => { const k = Math.abs(o.m - f.bloqueMes); return Math.min(k, 12 - k); };
        elegida = dist(md) < dist(dm) ? md : dm;
        f.fechaOrigen = "deducida";
      }
      f.fecha = ymd(elegida);
    });
    // Años imposibles (p. ej. «8/31/2626», un error de tipeo)
    filas.forEach((f) => { const y = +String(f.fecha).slice(0, 4); if (!f.fechaDudosa && /^\d{4}-/.test(f.fecha) && (y < 2020 || y > 2100)) f.fechaDudosa = "año " + y; });
    const razones = new Map();
    filas.forEach((f) => { if (f.razon) razones.set(f.razon, (razones.get(f.razon) || 0) + 1); });
    hojas.push({ nombre: h.nombre, indice: h.indice, gid: h.gid, columnas: c, razon: [...razones.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]), filas, bloques, avisos });
  }
  if (!hojas.length) throw new Error("No encontré la tabla de facturas (encabezado «Nº FACT» y «DESCRIPCIÓN») en lo leído de la planilla.");
  return { hojas };
}
function columnas(celdas) {
  for (let r = 0; r < Math.min(10, celdas.length); r++) {
    const row = (celdas[r] || []).map((x) => clave(x.txt));
    const find = (re) => { const i = row.findIndex((x) => re.test(x)); return i >= 0 ? i + 1 : 0; };
    const numero = find(/^N\s*O?\s*FACT/), desc = find(/^DESCRIPCI/);
    if (!numero || !desc) continue;
    return { header: r + 1, numero, desc, fecha: find(/^FECHA$/) || 1, tipo: find(/^TIPO FACT/), razon: find(/^RAZON SOCIAL/), subtotal: find(/^SUBTOTAL$/),
      iva: find(/^IVA$/), final: find(/^FINAL$/), remitos: find(/^REMITOS ENV/), fc: find(/^FC\b/), estado: find(/^ESTADO$/), pago: find(/^FECHA PAGO/) };
  }
  return null;
}

// ---------- Unidades (OC + período) ----------
// ocs: [{cliente, numero, anio, mes, sede?, delivery?, items?}] (de leerOc o armadas a mano con el nombre del archivo)
// semanas: Excel semanales de Grupo L leídos (leerSemanal); si no hay, se usan las semanas de lunes a sábado del calendario
function scanDe(ocs, semanas, hoyD) {
  const meses = new Map();
  for (const oc of ocs) {
    const k = oc.anio * 100 + oc.mes;
    if (!meses.has(k)) meses.set(k, { anio: oc.anio, mes: oc.mes, clientes: { cookmaster: { ocs: [] }, grupol: { ocs: [], semanas: [] } } });
    meses.get(k).clientes[oc.cliente].ocs.push(Object.assign({ items: [], sede: "", delivery: "" }, oc));
  }
  for (const m of meses.values()) {
    const propias = (semanas || []).filter((w) => w && !w.error && w.desde && w.hasta && P.overlaps({ desde: w.desde, hasta: w.hasta }, { desde: { y: m.anio, m: m.mes, d: 1 }, hasta: { y: m.anio, m: m.mes, d: P.lastDay(m.anio, m.mes) } }));
    // las semanas con Excel, y las del calendario (lunes a sábado) que no tienen Excel
    const cal = semanasCalendario(m.anio, m.mes, hoyD).filter((c) => !propias.some((w) => P.overlaps({ desde: w.desde, hasta: w.hasta }, { desde: c.desde, hasta: c.hasta })));
    m.clientes.grupol.semanas = propias.concat(cal);
  }
  return { meses: [...meses.values()] };
}
// Semanas de lunes a sábado que tocan el mes, hasta la semana de hoy
function semanasCalendario(anio, mes, hoyD) {
  const out = [], lim = hoyD || new Date();
  let d = new Date(anio, mes - 1, 1, 12);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));                 // lunes de la primera semana
  while (d.getFullYear() * 100 + d.getMonth() + 1 <= anio * 100 + mes && d <= lim) {
    const s = new Date(d); s.setDate(s.getDate() + 5);
    out.push({ desde: { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }, hasta: { y: s.getFullYear(), m: s.getMonth() + 1, d: s.getDate() }, calendario: true, filas: [], productos: [] });
    d.setDate(d.getDate() + 7);
  }
  return out;
}
// Mes de un archivo por su nombre («Despachos Brussa Noviembre.xlsx» → noviembre): el año, el más cercano a hoy
function mesDeNombre(nombre, hoyD) {
  const n = norm(nombre), i = MESES.findIndex((m) => new RegExp("\\b" + m + "\\b").test(n));
  if (i < 0) return null;
  const h = hoyD || new Date(), cands = [h.getFullYear() - 1, h.getFullYear(), h.getFullYear() + 1].map((y) => ({ anio: y, mes: i + 1 }));
  const dist = (c) => Math.abs((c.anio * 12 + c.mes) - (h.getFullYear() * 12 + h.getMonth() + 1));
  return cands.sort((a, b) => dist(a) - dist(b))[0];
}
// Unidades (OC + período) como las arma la página, con el cruce de la planilla
// (u.hoja = {estado: facturada | anulada | sin, activas, anuladas, filas, total}) y, si se pasan los Excel,
// u.excel = {ok, texto} (si ya están los despachos del período).
// opt: {semanas: Excel semanales de Grupo L leídos, libros: [{anio, mes, wb}] Excel de despachos de Cook Master}
// Contexto que usa flujo.js (F.units, F.quantities, F.despachos): los Excel leídos y la planilla
function contexto(pl, opt) {
  opt = opt || {};
  const semanas = opt.semanas || [], libros = opt.libros || [];
  const mesR = (a, m) => ({ desde: { y: a, m, d: 1 }, hasta: { y: a, m, d: P.lastDay(a, m) } });
  const ctx = {
    workbook: (a, m) => { const l = libros.find((x) => x.anio === a && x.mes === m); return l ? l.wb : null; },
    weeklies: (a, m) => semanas.filter((w) => w && !w.error && w.desde && w.hasta && P.overlaps({ desde: w.desde, hasta: w.hasta }, mesR(a, m)))
  };
  if (pl) ctx.filasPlanilla = () => ({ at: Date.now(), hojas: pl.hojas });
  return ctx;
}
function unidades(ocs, pl, hoyD, opt) {
  opt = opt || {};
  const ctx = contexto(pl, opt);
  const us = F.units(scanDe(ocs, opt.semanas || [], hoyD), {}, hoyD, ctx);
  // Período que terminó antes de que empiece la OC (fecha de entrega de la OC): no corresponde facturarlo
  us.forEach((u) => {
    const m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec((u.oc && u.oc.deliveryDate) || "");
    if (!m) return;
    const ini = { y: +m[3], m: +m[2], d: +m[1] }, fin = P.endOf(u.periodo);
    if (fin.y * 10000 + fin.m * 100 + fin.d < ini.y * 10000 + ini.m * 100 + ini.d) u.noCorresponde = "la OC empieza el " + ini.d + "/" + ini.m;
  });
  return us;
}
// ---------- Entradas comunes de los scripts ----------
// --ocs [AAAA-MM:]carpeta-o-pdf, --oc cliente:numero:AAAA-MM[:sede], --oc-lista ocs.json, --semanales carpeta-o-xlsx,
// --despachos [AAAA-MM:]xlsx, --planilla json. Devuelve {ocs, semanas, libros, pl, avisos}. Lo que no se puede leer va a avisos.
const conMes = (s) => { const m = /^(\d{4})-(\d{1,2}):(.+)$/.exec(String(s)); return m ? { anio: +m[1], mes: +m[2], ruta: m[3] } : { ruta: String(s) }; };
async function entradas(a, hoyD) {
  const avisos = [], ocs = [];
  for (const e of lista(a.ocs).map(conMes)) {
    for (const f of archivos(e.ruta, /\.pdf$/i)) {
      try { ocs.push(await leerOc(f, Object.assign({}, e, { sede: a.sede && a.sede !== true ? a.sede : undefined }))); } catch (err) { avisos.push("No pude leer la OC " + path.basename(f) + ": " + err.message); }
    }
  }
  for (const s of lista(a.oc)) {
    const [cliente, numero, ym, sede] = String(s).split(":"), m = /^(\d{4})-(\d{1,2})$/.exec(ym || "");
    if (!/^(cookmaster|grupol)$/.test(cliente) || !numero || !m) { avisos.push("No entendí --oc " + s + " (formato cliente:numero:AAAA-MM)"); continue; }
    ocs.push({ cliente, numero, anio: +m[1], mes: +m[2], delivery: sede || "", items: [] });
  }
  if (a["oc-lista"]) for (const o of [].concat(leerJson(a["oc-lista"]))) ocs.push(Object.assign({ items: [], delivery: o.sede || "" }, o, { anio: +o.anio, mes: +o.mes, numero: String(o.numero) }));
  // misma OC dos veces (PDF y nombre): queda la del PDF
  const vistas = new Map();
  ocs.forEach((o) => { const k = o.cliente + "|" + P.cleanOc(o.numero) + "|" + o.anio + "-" + o.mes; if (!vistas.has(k) || (o.items || []).length) vistas.set(k, o); });
  const semanas = [];
  for (const f of archivos(a.semanales, /\.xlsx$/i)) {
    try { const w = await leerSemanal(f); if (w.error) avisos.push("Excel semanal " + w.archivo + ": " + w.error); else semanas.push(w); } catch (err) { avisos.push("No pude leer " + path.basename(f) + ": " + err.message); }
  }
  const libros = [];
  for (const e of lista(a.despachos).map(conMes)) {
    for (const f of archivos(e.ruta, /\.xlsx$/i)) {
      const m = e.anio ? e : mesDeNombre(path.basename(f), hoyD);
      if (!m) { avisos.push("No sé de qué mes es " + path.basename(f) + ": pasalo como --despachos AAAA-MM:" + f); continue; }
      try { libros.push({ anio: m.anio, mes: m.mes, wb: await leerLibro(f), archivo: path.basename(f) }); } catch (err) { avisos.push("No pude leer " + path.basename(f) + ": " + err.message); }
    }
  }
  const pl = lista(a.planilla).length ? planilla(lista(a.planilla).map(leerJson)) : null;
  return { ocs: [...vistas.values()], semanas, libros, pl, avisos };
}
const textoPeriodo = (u) => (u.cliente === "grupol" ? "semana " : (u.periodo.label ? u.periodo.label + " " : "")) + F.rangoCorto(u.periodo);

module.exports = {
  P, PT, OC, FP, X, D, G, C, F, Co,
  args, lista, hoy, fechaLarga, ymd, dmy, $, bytes, leerJson, archivos, paginas, leerOc, leerFactura, clienteDeFactura, hojaDeEmisor,
  leerLibro, leerSemanal, norm, hojasDe, planilla, scanDe, semanasCalendario, mesDeNombre, unidades, textoPeriodo, conMes, entradas, contexto
};
