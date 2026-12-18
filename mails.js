// mails.js — Mail a Cook Master (v10.4): qué remitos hay en la carpeta de una OC y si ya se puede preparar el borrador.
// Sin pantalla, se prueba en Node. Solo mira lo que hay en Drive: no necesita el Excel de despachos, ni la tabla de
// facturación, ni que exista la fila en la planilla, ni la factura (la factura se carga por el portal de Cook Master).
//   · Remitos: los PDF o fotos de .../<período>/OC-<n> (o sueltos en el período con el número de OC en el nombre) que no
//     son facturas de ARCA (se reconocen por el nombre CUIT_tipo_pv_número).
//   · huella: ids de los remitos que van adjuntos; si cambia después de armar el borrador, hay que actualizarlo.
(function (root) {
  "use strict";
  const P = (typeof require === "function" && typeof module === "object") ? require("./period.js") : root.Period;
  const FP = (typeof require === "function" && typeof module === "object") ? require("./factparse.js") : root.FactParse;
  const DESTINO = "cuentasapagar@cook-master.com.ar";           // el puente solo manda a las casillas de su lista (CONFIG.destinatarios)
  const MAX_ADJ = 12, MAX_BYTES = 24 * 1024 * 1024;

  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();
  const esRemito = (a) => /^application\/pdf$|^image\/(jpeg|png)$/i.test(a.mime || "") || /\.(pdf|jpe?g|png)$/i.test(a.name || "");

  // Archivos de la carpeta de la OC que son de este período (los de carpetas viejas, sin período, no se pueden ubicar)
  function delPeriodo(u, carpeta) {
    const per = norm(P.folderPath(u.cliente, u.periodo, "").replace(/\/$/, "")), oc = P.cleanOc(u.oc.numero), sub = norm(P.ocFolder(u.cliente, u.oc.numero));
    return ((carpeta && carpeta.archivos) || []).filter((a) => {
      const r = norm(a.ruta);
      if (r === per) return new RegExp("(^|[^0-9])" + oc + "([^0-9]|$)").test(a.name || "");         // suelto en el período: por el número de OC
      return !!sub && (r === per + "/" + sub || r.indexOf(per + "/" + sub + "/") === 0);              // en .../período/OC-<n>
    });
  }
  function remitosDe(u, carpeta, archivos) {
    return (archivos || delPeriodo(u, carpeta)).filter((a) => esRemito(a) && !FP.parseName(a.name)).map((a) => ({ id: a.id, nombre: a.name, url: a.url || "", size: a.size || 0, mime: a.mime || "" }));
  }

  // Estado del mail de una unidad. Solo Cook Master (Grupo L no lleva mail). Desde la v10.4 el mail lleva SOLO los remitos
  // (la factura se carga por el portal de Cook Master), así que alcanza con que haya remitos en la carpeta.
  //   sin-mail · falta-remitos · lista · borrador (ya preparado) · cambio (llegaron o se fueron remitos después del borrador)
  function plan(u, carpeta, hoy) {
    if (!u || u.cliente !== "cookmaster") return { estado: "sin-mail", remitos: [], adjuntos: [], huella: "" };
    const remitos = remitosDe(u, carpeta), h = hoy || new Date();
    const adjuntos = remitos.map((x) => x.id).slice(0, MAX_ADJ);
    const base = {
      remitos, adjuntos, nombres: remitos.map((x) => x.nombre).slice(0, MAX_ADJ), huella: adjuntos.slice().sort().join(","), para: DESTINO,
      hayCarpeta: !!(carpeta && carpeta.carpeta), carpetaUrl: (carpeta && carpeta.url) || "", carpetaRuta: P.folderPath(u.cliente, u.periodo, u.oc.numero),
      asunto: P.emailSubject(u.oc.numero, u.periodo), cuerpo: P.emailBody(u.oc.numero, u.periodo, h), excede: remitos.length > MAX_ADJ,
      pesado: remitos.reduce((s, x) => s + (x.size || 0), 0) > MAX_BYTES
    };
    if (!remitos.length) return Object.assign(base, { estado: "falta-remitos" });
    // m.mandado: la persona avisó que ya mandó el mail. Los mails de versiones viejas (9.x) no tienen huella, y los borradores de la
    // v10.3 (sin m.v) llevaban también la factura: no se pueden comparar con la huella nueva, así que se dan por hechos.
    const m = u.estado && u.estado.mail;
    if (m && (m.huella || m.enviado)) {
      const igual = !m.huella || !m.v || m.huella === base.huella;
      if (!igual) base.asunto += " (actualizado " + String(h.getDate()).padStart(2, "0") + "/" + String(h.getMonth() + 1).padStart(2, "0") + ")";
      return Object.assign(base, { estado: igual ? "borrador" : "cambio", enviado: m.enviado || 0, yaMandado: !!m.mandado || (m.borrador === false && !!m.enviado) });
    }
    return Object.assign(base, { estado: "lista" });
  }
  const TEXTO = {
    "sin-mail": "", "falta-remitos": "Faltan los remitos", lista: "Lista para el mail",
    borrador: "Borrador en Gmail ✔", cambio: "Hay remitos nuevos"
  };
  const texto = (p) => (p && p.estado === "borrador" && p.yaMandado ? "Mail enviado ✔" : TEXTO[(p && p.estado) || "sin-mail"] || "");
  // pendiente: se puede preparar con el botón. auto: la página lo prepara sola (solo la primera vez; si cambian los archivos, lo decide la persona).
  const pendiente = (p) => !!p && (p.estado === "lista" || p.estado === "cambio") && !p.pesado && !p.excede;
  const auto = (p) => !!p && p.estado === "lista" && !p.pesado && !p.excede;

  const api = { DESTINO, MAX_ADJ, MAX_BYTES, plan, delPeriodo, remitosDe, esRemito, texto, pendiente, auto };
  if (typeof module === "object" && module.exports) module.exports = api; else root.Mails = api;
})(typeof self !== "undefined" ? self : this);
