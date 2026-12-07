# Cómo conseguir los datos (Drive, planilla y Gmail) — solo lectura

Todo se lee con los conectores de Google (Drive, Sheets, Gmail). **Nunca** se escribe, mueve, renombra, comparte ni
borra nada en Drive, en la planilla ni en Gmail: si la persona pide un cambio, explicale qué cambiarías y pedile permiso
antes de hacer cualquier cosa que escriba (y avisá que esta skill no lo hace sola).

## Índice
1. Dónde está cada cosa
2. Descargar archivos para los scripts
3. Leer la planilla de Facturación
4. Si no podés descargar archivos

## 1. Dónde está cada cosa

| Qué | Dónde (Google Drive) | Nombre típico |
|---|---|---|
| Carpeta de trabajo | «Compartido conmigo» → carpeta `Facturacion` (el nombre puede tener un espacio al final) | — |
| Meses | subcarpetas `Octubre`, `Noviembre `, `Diciembre `… (con o sin espacio final, sin año) | — |
| OC de Cook Master | `<Mes>/Cook Master /` | `ORDEN_DE_COMPRA_-_COOK_MASTER_94948.pdf` (una OC por sede y mes; a veces OC sueltas) |
| Excel de despachos de Cook Master | `<Mes>/Cook Master /` | `Despachos Brussa Noviembre.xlsx` (uno por mes, una hoja por sede) |
| OC de Grupo L | `<Mes>/Grupo L/` | `4400418259 brussa 3df 27-11.pdf` (número SAP 44004…, una por mes; se emite a fin del mes anterior) |
| Pedidos semanales de Grupo L | `<Mes>/Grupo L/` | `BRUSSA PEDIDO SEMANAL - SEMANA DEL 30.11 AL 05.12.xlsx`, `... 3DF VIERNES 04-12.xlsx` |
| Planilla de Facturación | carpeta `Facturacion` | hoja de cálculo de Google cuyo nombre empieza con `Facturacion` |
| Facturas guardadas por la página | «Mi unidad» → `OC-<año>/<Cliente>/<MES>/<período>/` | `<CUIT>_001_00001_00000030_OC93031.pdf` (CUIT_tipo_pv_número) |

Búsquedas útiles con `search_files`:
- carpeta: `title contains 'Facturacion' and mimeType = 'application/vnd.google-apps.folder'`
- hijos de una carpeta: `parentId = '<id>'`; todo lo de adentro: `'<id>' in ancestors`
- planilla: `title contains 'Facturacion' and mimeType = 'application/vnd.google-apps.spreadsheet'`
- facturas de ARCA: `title contains '_001_' and mimeType = 'application/pdf'` (001 = factura A; 003 = NC A; 201/203 = FCE MiPyME)

Usá `excludeContentSnippets: true` para que las respuestas sean cortas. El mes de una OC es el de **la carpeta** donde
está (no la fecha de emisión): la OC de Grupo L de diciembre se emite a fines de noviembre.

## 2. Descargar archivos para los scripts

Los scripts leen los PDF y Excel originales (con la misma lógica que la página de Facturación), así que necesitan los
archivos en el disco, **con su nombre real** (el nombre dice el número de factura, la OC o la semana):

1. `download_file_content` con el `fileId`.
2. Si la respuesta dice que el archivo se guardó en una ruta (por ejemplo «Binary content … saved to /…/blob-123.pdf»),
   copialo a una carpeta de trabajo con su título real:
   `mkdir -p trabajo/oc/2026-11 && cp "/…/blob-123.pdf" "trabajo/oc/2026-11/ORDEN_DE_COMPRA_-_COOK_MASTER_93031.pdf"`.
3. Si te llega el archivo como contenido (base64) en lugar de una ruta, guardalo decodificado con su nombre real
   (`base64 -d > "nombre.pdf"`), solo si es chico (una OC pesa ~15 KB; no lo hagas con PDF de remitos de varios MB).
4. Si la persona adjuntó los archivos al chat, usalos directamente (suelen estar en una carpeta de subidas).

Organizá la carpeta de trabajo por mes, porque el mes de la OC sale de ahí: `trabajo/oc/2026-11/`, `trabajo/oc/2026-12/`,
`trabajo/semanales/`, `trabajo/despachos/2026-11/`.

## 3. Leer la planilla de Facturación

Es una hoja de cálculo de Google con **una hoja por emisor**: `HERNAN BRUSSA` (Panificación Grand Bourg) y
`LAG PANIFICADOS` (LAG Panificados SRL). Las dos pueden tener filas de Cook Master y de Grupo L.

1. `get_spreadsheet` con `fields: ["sheets.properties.title", "sheets.properties.index", "sheets.properties.sheetId",
   "sheets.properties.gridProperties"]` para ver las hojas y cuántas filas tienen.
2. Pedí los valores **con las fechas exactas** (recomendado):
   `get_spreadsheet` con `includeGridData: true`, `ranges: ["'HERNAN BRUSSA'!A1:O<filas>", "'LAG PANIFICADOS'!A1:O<filas>"]`
   y `fields: ["sheets.properties.title", "sheets.properties.index", "sheets.properties.sheetId",
   "sheets.data.rowData.values.formattedValue", "sheets.data.rowData.values.effectiveValue"]`.
   La respuesta es grande (~200 KB): si el sistema la guarda en un archivo, usá ese archivo tal cual (`--planilla <ruta>`).
3. Alternativa más liviana: `get_values` de cada hoja (`'HERNAN BRUSSA'!A1:O<filas>`) y guardá cada respuesta en un
   archivo JSON (`{"range": "...", "values": [...]}`). Ojo: así las fechas llegan como texto con el formato de la
   planilla (que está en **mes/día/año**), y el script las deduce por el mes del bloque; con el paso 2 son exactas.

Usá solo las columnas A:O: a la derecha hay otra tabla (resumen) que no es parte de las facturas.

## 4. Si no podés descargar archivos

Si el conector no deja guardar el archivo (o no hay `node`), los scripts no se pueden correr. Entonces:
- para las OC, alcanza con el **nombre** del archivo y el mes de la carpeta (`--oc cookmaster:94948:2026-12`); se pierde
  la sede y el control del Excel, pero el cruce con la planilla funciona;
- para la planilla, pedí `get_values` y razoná con las reglas de `references/reglas-facturacion.md`;
- decí claramente qué no pudiste comprobar.
