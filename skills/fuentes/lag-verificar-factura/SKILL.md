---
name: lag-verificar-factura
description: Controla una factura o nota de crédito de ARCA (PDF) de LAG Panificados / Panificación Grand Bourg para Cook Master o Grupo L antes o después de cargarla - compara neto, IVA por alícuota y total con lo despachado en el período (Excel de despachos o pedidos semanales) a los precios de la OC, revisa receptor, fecha, CAE y la factura que anula una NC, y dice si ya está en la planilla de Facturación (y con qué importes) o arma la fila para cargarla. Usala siempre que alguien comparta o nombre una factura, NC o PDF de ARCA y pregunte si está bien, si coincide con la OC o los remitos o despachos, cuánto tendría que dar, por qué no cierra un importe, si ya se cargó, o qué poner en la planilla, aunque no nombren la skill. Solo lee; no guarda la factura en Drive ni la carga en la planilla.
compatibility: Necesita los conectores de Google Drive y Google Sheets (solo lectura; Gmail si la factura está en un mail) y Node.js 18 o más nuevo para el script.
---

# Verificar una factura de ARCA (LAG Panificados)

Hace el mismo control que la pantalla «Factura» de la página de Facturación: arma la tabla de facturación del período
(cantidades del Excel de despachos × precios e IVA de la OC) y la compara con lo que dice la factura de ARCA. Además
mira la planilla de Facturación: si la factura ya está cargada (y con los mismos importes), si ese período ya tenía
otra factura, y qué factura anula una nota de crédito.

Las reglas (quincenas, semanas, tipos de comprobante, cómo se escribe la descripción) están en
`references/reglas-facturacion.md`.

**Solo lectura.** No subas la factura a Drive ni la cargues en la planilla. Para guardarla y cargarla está la
página de Facturación (pantalla «Factura», botón «Guardar factura»), que hace las dos cosas. Si la persona igual te
pide que la cargues vos, mostrale la fila exacta y la hoja, y esperá un «sí» claro antes de escribir.

## Pasos

### 1. La factura
- Si la persona la adjuntó, usá ese archivo. Conservá el nombre de ARCA (`CUIT_tipo_puntodeventa_número.pdf`, por
  ejemplo `…_001_00001_00000030.pdf`): de ahí salen el tipo y el número.
- Si la nombra («la A 30», «la NC 14»), buscala en Drive con `title contains '_00000030'` (número con 8 dígitos;
  `_001_` factura A, `_201_` factura eA, `_003_` NC A, `_203_` NC eA) y descargala con su nombre real
  (`references/datos-drive.md`, sección 2). También puede estar como adjunto en Gmail.
- Si es un PDF escaneado o una foto, el script no la puede leer (necesita el texto del PDF de ARCA): decilo.

### 2. La OC y las cantidades
Bajá de Drive (`Facturacion/<Mes>/<Cliente>`, ver `references/datos-drive.md`):
- **La OC** (PDF). Si sabés cuál es (por la descripción en la planilla, el nombre del archivo `_OC<n>` o lo que dice
  la persona), bajá solo esa; si no, todas las del cliente de ese mes y el script elige la que coincide.
- **Cook Master:** el Excel de despachos del mes («Despachos … <Mes>.xlsx»).
- **Grupo L:** los Excel «PEDIDO SEMANAL» de la semana (y la de al lado si la semana cruza de mes).

### 3. La planilla
Leé las dos hojas (`references/datos-drive.md`, sección 3) y guardala en `trabajo/planilla.json`. Si la persona
solo quiere comparar contra la OC, se puede omitir.

### 4. El script

```bash
node <carpeta de la skill>/scripts/verificar.js --hoy 2026-12-07 \
  --factura "trabajo/facturas/<CUIT>_001_00001_00000030.pdf" \
  --ocs 2026-11:trabajo/oc/2026-11 \
  --despachos "2026-11:trabajo/despachos/2026-11/Despachos Brussa Noviembre.xlsx" \
  --planilla trabajo/planilla.json
```

- Grupo L: en vez de `--despachos`, `--semanales trabajo/semanales`.
- `--periodo "16 al 30/11"` si la persona dice el período o el script no lo pudo deducir. Si no, lo deduce de la
  fila de la planilla, del importe o de la fecha (y dice cuál usó).
- `--sede cc` si la OC no trae bien el lugar de entrega. Códigos: `cc` Centro de Contención, `cs` Penal (CS), `lp` La Plata, `up59`, `up60`, `alc` Alcaidía, `otro`.
- Varias facturas: repetí `--factura` o pasá una carpeta. `--json` da todo en JSON.

Devuelve, en Markdown: veredicto (✔ / ✗), datos de la factura, OC y período, **Problemas**, **Para mirar**,
**Bien**, la tabla Factura vs. OC + despachos (neto, IVA por alícuota, total), la tabla de facturación del período,
el estado en la planilla (o la **fila sugerida**) y la carpeta de Drive donde la guardaría la página.

### 5. La respuesta
En castellano rioplatense, corto:
1. Veredicto en una línea («La A 30 está bien», «La A 30 no cierra con los despachos: da $ 12.817,99 más»).
2. Si no cierra, la diferencia por alícuota y la pista del script (por ejemplo «equivale justo a 0,75 kg de PAN»),
   y qué revisar: el Excel de despachos, la OC o la factura. No afirmes cuál está mal: puede que el Excel se haya
   corregido después de facturar.
3. Si está en la planilla, en qué hoja y fila; si no, la fila sugerida lista para copiar.
4. Lo demás (fecha, CAE, receptor) solo si hay algo raro.

## Cómo leer resultados raros
- **El importe no coincide con ningún período** y no hay planilla: el script elige el más parecido solo si la
  diferencia es chica y no hay otro igual de cerca; si no, pide `--periodo`. Preguntale a la persona la OC y el
  período en vez de adivinar.
- **Nota de crédito**: no se compara con los despachos; se compara con la factura que anula (en la misma hoja de la
  planilla). En TIPO FACT va «NC FC<n.º de la factura>» (o «NC eA<n>»), con importes en negativo.
- **«Esta OC y período ya tiene la factura …»**: cargar otra sería facturar dos veces, salvo que sea el reemplazo de
  una anulada con NC.
- **Fecha**: Cook Master se factura con fecha del 15 o del último día del mes; Grupo L al cierre de la semana.
  Una factura de reemplazo (después de una NC) puede tener fecha posterior.
