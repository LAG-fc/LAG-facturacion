// cruce.js — Cruce entre las OC y períodos de la página y las filas de la planilla de Facturación (v10.1).
// La planilla la completan varias personas, a mano o desde la página. Para saber si una OC y período ya está facturada
// se leen las filas de TODAS las hojas (acción "planillaLeer" del puente v7) y se interpretan:
//   · el cliente y la OC salen de la descripción: «Cook Master OC 94588 (29 al 30/11) Alcaida», «Grupo L (sem 16 al 21/11)»;
//   · el período, de las fechas escritas en la descripción («16 al 30/11», «1/10 al 31/10», «11.3 AL 31.3», «30 y 31/5»,
//     «13 al 18», «10/10», «(Abril)»); el año y el mes que falten, de la fecha de la fila;
//   · las notas de crédito («NC FC22», «NC eA2», o importes negativos) anulan la factura que nombran.
// Una fila va a la unidad cuyo período cubre por lo menos la mitad; si no cubre ninguna, a la que más se superpone
// (una factura del mes entero cuenta para las dos quincenas). Funciones puras (sin pantalla).
(function (root) {
  "use strict";
  const req = (n, g) => ((typeof require === "function" && typeof module === "object") ? require(n) : root[g]);
  const P = req("./period.js", "Period"), O = req("./ocparse.js", "OcParse");
  const norm = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  const key = (f) => f.y * 10000 + f.m * 100 + f.d;
  const utc = (f) => Date.UTC(f.y, f.m - 1, f.d);
  const dias = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
  const valida = (f) => f && f.m >= 1 && f.m <= 12 && f.d >= 1 && f.d <= P.lastDay(f.y, f.m);

  // ---------- celdas ----------
  // Importe: número, o texto como " $  -435.852,80 " o "79901,1"
  function importe(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    let s = String(v == null ? "" : v).replace(/\$/g, "").replace(/\s+/g, "");
    if (!s || s === "-") return null;
    const neg = /^-|^\(.*\)$/.test(s); s = s.replace(/[-()]/g, "");
    const n = O.parseNumber(s);
    return n === null || Number.isNaN(n) ? null : (neg ? -n : n);
  }
  // Fecha de la fila: "2026-11-30" (celda de fecha, la manda el puente así) o texto "30/11/2026" (día/mes/año)
  function fechaDe(v) {
    const s = String(v == null ? "" : v).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return { y: +m[1], m: +m[2], d: +m[3] };
    m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/.exec(s);
    if (!m) return null;
    let d = +m[1], mo = +m[2], y = +m[3]; if (y < 100) y += 2000;
    if (mo > 12 && d <= 12) { const t = d; d = mo; mo = t; }
    const f = { y, m: mo, d };
    return valida(f) ? f : null;
  }

  // ---------- período escrito en la descripción ----------
  const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
  const mesAntes = (m) => (m === 1 ? 12 : m - 1);
  // Año de un mes del período, cerca de la fecha de referencia (una factura de enero puede ser de diciembre)
  function anioPara(m, ref) { let y = ref.y; if (m - ref.m > 6) y--; else if (ref.m - m > 6) y++; return y; }
  // Saca de la descripción los números que no son fechas: OC, números de factura, "UP 59", "N° 37", "NC 25"
  function limpiar(desc) {
    return " " + norm(desc).replace(/\bOC\s*\d+/g, " ").replace(/\d{3,}/g, " ").replace(/\bU\s*P?\s*-?\s*\d{1,2}\b/g, " ")
      .replace(/N\s*[°ºO]\s*\d+/g, " ").replace(/\bNC\s*\d+/g, " ").replace(/\bFC\s*\d+/g, " ") + " ";
  }
  // Devuelve {desde, hasta} ({y, m, d}) o null. ref: fecha de la fila (o de hoy)
  function periodoDe(desc, ref) {
    const t = limpiar(desc);
    let r = null;
    let m = /(\d{1,2})(?:[\/.](\d{1,2}))?\s*(?:AL|A|Y|-)\s*(\d{1,2})[\/.](\d{1,2})(?![\/.]?\d)/.exec(t);
    if (m) {
      const d1 = +m[1], d2 = +m[3], m2 = +m[4], m1 = m[2] ? +m[2] : (d1 > d2 ? mesAntes(m2) : m2);
      const y2 = anioPara(m2, ref), y1 = m1 > m2 ? y2 - 1 : y2;
      r = { desde: { y: y1, m: m1, d: d1 }, hasta: { y: y2, m: m2, d: d2 } };
    }
    if (!r && (m = /(\d{1,2})\s*(?:AL|Y)\s*(\d{1,2})(?![\/.\d])/.exec(t))) {          // sin mes: «(13 al 18)»
      const d1 = +m[1], d2 = +m[2], mm = d2 > ref.d + 3 ? mesAntes(ref.m) : ref.m, y = anioPara(mm, ref);
      r = { desde: { y, m: d1 > d2 ? mesAntes(mm) : mm, d: d1 }, hasta: { y, m: mm, d: d2 } };
      if (r.desde.m > r.hasta.m) r.desde.y = y - 1;
    }
    if (!r && (m = /(\d{1,2})[\/.](\d{1,2})(?![\/.]?\d)/.exec(t))) {                  // un solo día: «(10/10)», «17.6»
      const f = { y: anioPara(+m[2], ref), m: +m[2], d: +m[1] };
      r = { desde: f, hasta: f };
    }
    if (!r) {                                                                          // el mes entero: «(Abril)»
      const i = MESES.findIndex((x) => new RegExp("\\b" + x + "\\b").test(t));
      if (i >= 0) { const y = anioPara(i + 1, ref); r = { desde: { y, m: i + 1, d: 1 }, hasta: { y, m: i + 1, d: P.lastDay(y, i + 1) } }; }
    }
    if (!r || !valida(r.desde) || !valida(r.hasta)) return null;
    const n = dias(r.desde, r.hasta);
    return n >= 0 && n <= 62 ? r : null;
  }

  // ---------- una fila de la planilla ----------
  // r: {fila, fecha, numero, tipo, descripcion, subtotal, iva, total, estado}; hoja: {nombre, indice, gid}
  function leerFila(r, hoja, hoy) {
    const desc = String(r.descripcion || "").trim(), d = norm(desc), tipo = String(r.tipo || "").trim(), tn = norm(tipo).replace(/\s+/g, "");
    const cliente = /\bGRUPO\s*L\b/.test(d) ? "grupol" : /\bCOOK\b/.test(d) ? "cookmaster" : null;
    let oc = null;
    if (cliente === "cookmaster") { const m = /\bOC\s*-?\s*(\d{4,})/.exec(d) || /\b(\d{5,6})\b/.exec(d); if (m) oc = P.cleanOc(m[1]); }
    else if (cliente === "grupol") { const m = /\b(4\d{9})\b/.exec(d); if (m) oc = P.cleanOc(m[1]); }
    const fecha = fechaDe(r.fecha), ref = fecha || { y: hoy.getFullYear(), m: hoy.getMonth() + 1, d: hoy.getDate() };
    const total = importe(r.total), numero = String(r.numero == null ? "" : r.numero).trim().replace(/\.0+$/, "");
    // Nota de crédito: «NC FC22», «NC FC 6», «NC eA2», «NC FC 1304» (anula la factura A 22, A 6, eA 2…)
    const ncm = /^NC(FC|FA|EA|A|FB|B)?-?(\d+)/.exec(tn);
    const ncRef = ncm ? { tipo: ncm[1] === "EA" ? "EA" : /B$/.test(ncm[1] || "") ? "B" : "A", numero: String(+ncm[2]) } : null;
    return {
      hoja: hoja.nombre, indice: hoja.indice, gid: hoja.gid, fila: r.fila, fecha, numero, tipo, tipoKey: tn, descripcion: desc,
      subtotal: importe(r.subtotal), iva: importe(r.iva), total, estado: String(r.estado || "").trim(),
      cliente, oc, rango: cliente ? periodoDe(desc, ref) : null, esNC: /^NC/.test(tn) || (total !== null && total < 0), ncRef
    };
  }

  // ---------- cruce ----------
  const rangoDe = (u) => ({ desde: P.startOf(u.periodo), hasta: P.endOf(u.periodo) });
  function superpuestos(a, b) {
    const lo = Math.max(key(a.desde), key(b.desde)), hi = Math.min(key(a.hasta), key(b.hasta));
    if (lo > hi) return 0;
    const f = (k) => ({ y: Math.floor(k / 10000), m: Math.floor(k / 100) % 100, d: k % 100 });
    return dias(f(lo), f(hi)) + 1;
  }
  // A qué unidades corresponde una fila
  function unidadesDe(f, units) {
    const cands = units.filter((u) => u.cliente === f.cliente && (f.cliente === "grupol" ? (!f.oc || P.cleanOc(u.oc.numero) === f.oc) : f.oc && P.cleanOc(u.oc.numero) === f.oc));
    if (!cands.length) return [];
    if (f.rango) {
      const ov = cands.map((u) => { const r = rangoDe(u); return { u, d: superpuestos(f.rango, r), n: dias(r.desde, r.hasta) + 1 }; });
      const mitad = ov.filter((x) => x.d > 0 && x.d * 2 >= x.n).map((x) => x.u);
      if (mitad.length) return mitad;
      const mx = Math.max(0, ...ov.map((x) => x.d));
      return mx > 0 ? ov.filter((x) => x.d === mx).map((x) => x.u) : [];
    }
    // Sin período en la descripción (solo Cook Master, por la OC): el último período de esa OC terminado a la fecha de
    // la factura (hasta 60 días antes); si no, el que contiene esa fecha.
    if (f.cliente !== "cookmaster" || !f.fecha) return [];
    const fk = key(f.fecha);
    const antes = cands.filter((u) => key(P.endOf(u.periodo)) <= fk).sort((a, b) => key(P.endOf(b.periodo)) - key(P.endOf(a.periodo)));
    if (antes.length && dias(P.endOf(antes[0].periodo), f.fecha) <= 60) return [antes[0]];
    const dentro = cands.find((u) => key(P.startOf(u.periodo)) <= fk && fk <= key(P.endOf(u.periodo)));
    return dentro ? [dentro] : [];
  }
  const tipoFactura = (t) => (/^EA/.test(t) ? "EA" : /B$/.test(t) ? "B" : "A");
  const idFactura = (hoja, tipo, numero) => hoja + "|" + tipoFactura(tipo) + "|" + String(+numero || numero);
  const casi = (a, b) => a !== null && b !== null && Math.abs(Math.abs(a) - Math.abs(b)) <= Math.max(1, Math.abs(b) * 0.005);

  // units: las de Flujo.units. hojas: [{nombre, indice, gid, filas}] (puente "planillaLeer"). leida: cuándo se leyó (ms).
  // A cada unidad le agrega u.hoja = {leida, filas, activas, anuladas, estado: "facturada" | "anulada" | "sin", total,
  // local, localAnulada}. local: la fila de la factura cargada desde la página (por número, tipo y total).
  function cruzar(units, hojas, leida, hoy) {
    hoy = hoy || new Date();
    const filas = [];
    (hojas || []).forEach((h) => (h.filas || []).forEach((r) => filas.push(leerFila(r, h, hoy))));
    // Notas de crédito por la factura que anulan (en la misma hoja: cada hoja es de un emisor)
    const ncs = new Map();
    filas.forEach((f) => { if (f.ncRef) { const k = idFactura(f.hoja, f.ncRef.tipo, f.ncRef.numero); if (!ncs.has(k)) ncs.set(k, []); ncs.get(k).push(f); } });
    const anulaciones = (f) => ncs.get(idFactura(f.hoja, f.tipoKey, f.numero)) || [];
    const anulada = (f) => { const a = anulaciones(f).reduce((s, n) => s + Math.abs(n.total || 0), 0); return f.total !== null && a > 0 && a >= Math.abs(f.total) * 0.98; };
    const porUnidad = new Map(units.map((u) => [u.key, []]));
    filas.forEach((f) => { if (f.cliente) unidadesDe(f, units).forEach((u) => porUnidad.get(u.key).push(f)); });
    for (const u of units) {
      const rs = porUnidad.get(u.key).sort((a, b) => (a.indice - b.indice) || (a.fila - b.fila));
      const facturas = rs.filter((f) => !f.esNC);
      // Importes negativos sin "NC FC…" (por ejemplo una fila "A" con el total en negativo): anulan una factura del mismo importe
      const sueltas = rs.filter((f) => f.esNC && !f.ncRef);
      const usadas = new Set();
      const activas = [], anuladas = [];
      facturas.forEach((f) => {
        let baja = anulada(f);
        if (!baja) { const s = sueltas.find((n) => !usadas.has(n) && n.hoja === f.hoja && casi(n.total, f.total)); if (s) { usadas.add(s); baja = true; } }
        (baja ? anuladas : activas).push(f);
      });
      const e = u.estado || {}, pl = e.planilla || {};
      let local = null;
      if (pl.numero) local = filas.find((f) => !f.esNC && String(+f.numero || f.numero) === String(+pl.numero || pl.numero) && tipoFactura(f.tipoKey) === tipoFactura(norm(pl.tipo || "").replace(/\s+/g, "")) && (pl.total == null || casi(f.total, pl.total))) || null;
      u.hoja = {
        leida: leida || 0, filas: rs, activas, anuladas,
        estado: activas.length ? "facturada" : rs.length ? "anulada" : "sin",
        total: O.round(activas.reduce((s, f) => s + (f.total || 0), 0) + rs.filter((f) => f.esNC && f.ncRef && activas.some((a) => idFactura(a.hoja, a.tipoKey, a.numero) === idFactura(f.hoja, f.ncRef.tipo, f.ncRef.numero))).reduce((s, f) => s + (f.total || 0), 0), 2),
        local, localAnulada: !!(local && (anulada(local) || anuladas.includes(local)))
      };
    }
    return filas;
  }

  const api = { importe, fechaDe, periodoDe, leerFila, cruzar, unidadesDe };
  if (typeof module === "object" && module.exports) module.exports = api; else root.Cruce = api;
})(typeof self !== "undefined" ? self : this);
