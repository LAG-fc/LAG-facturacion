---
name: lag-periodo-a-facturar
description: Dice qué período toca facturar hoy a Cook Master (quincena) y a Grupo L (semana de lunes a sábado) en LAG Panificados / Panificación Grand Bourg, y qué OC y períodos faltan facturar, cruzando las OC de Drive (carpeta Facturacion) con la planilla de Facturación. Usala siempre que pregunten qué hay que facturar hoy o esta semana, qué falta facturar, si ya se facturó una OC o quincena, qué OC están pendientes, cuándo vence la próxima factura, o pidan un resumen del estado de la facturación de Cook Master o Grupo L, aunque no nombren la skill. Solo lee Drive y la planilla; no escribe nada.
compatibility: Necesita los conectores de Google Drive y Google Sheets (solo lectura) y Node.js 18 o más nuevo para el script.
---

# Período a facturar (LAG Panificados)

Responde dos preguntas con la misma lógica que la página «Facturación LAG»:
1. **Qué toca facturar hoy** a cada cliente (solo depende de la fecha).
2. **Qué falta facturar**: cada OC del mes (de Drive) por período, contra lo que ya está en la planilla de Facturación
   (que cargan varias personas a mano).

Las reglas (quincenas, semanas, NC, cómo se lee la planilla) están en `references/reglas-facturacion.md`. Leelas si
tenés que explicar un resultado raro.

**Solo lectura.** No guardes, cambies ni borres nada en Drive, la planilla o Gmail. Si te piden cargar una factura,
decí que eso se hace desde la página de Facturación (o, si insisten, preguntá antes de escribir cualquier cosa).

## Pasos

### 1. La fecha
Usá la fecha de hoy en Argentina, salvo que la persona pida otra («¿qué tocaba el 15/11?»). Pasala al script como
`--hoy AAAA-MM-DD`. Si solo preguntan qué período toca (sin pedir qué falta), corré el script sin datos y listo:

```bash
node <carpeta de la skill>/scripts/pendientes.js --hoy 2026-12-07
```

### 2. Las OC y los Excel de Drive
Seguí `references/datos-drive.md` (secciones 1 y 2). Mirá los meses que importan: el anterior y el actual (y el
siguiente si ya existe la carpeta). Para cada mes, en `Facturacion/<Mes>/Cook Master` y `Facturacion/<Mes>/Grupo L`:

- **OC** (PDF, ~15 KB c/u): descargalas todas con su nombre real en `trabajo/oc/<AAAA-MM>/`. El PDF da la sede, la fecha
  desde la que vale la OC y los productos. Si no se pueden descargar, pasá cada OC por su nombre:
  `--oc cookmaster:94948:2026-12` (Grupo L: `--oc grupol:4400418259:2026-12`).
- **Pedidos semanales de Grupo L** (Excel): descargalos en `trabajo/semanales/`. Sirven para saber las semanas reales
  y si una parte de semana no tuvo entregas (entonces no se factura). Sin ellos se usan las semanas del calendario.
- **Despachos de Cook Master** (Excel del mes, opcional): en `trabajo/despachos/<AAAA-MM>/`; agrega la columna de si
  ya están cargados los despachos del período.

### 3. La planilla
Seguí `references/datos-drive.md` sección 3 y guardá lo leído (las dos hojas) en `trabajo/planilla.json` (o pasá el
archivo donde el sistema guardó la respuesta).

### 4. El script

```bash
node <carpeta de la skill>/scripts/pendientes.js --hoy 2026-12-07 \
  --planilla trabajo/planilla.json \
  --ocs 2026-11:trabajo/oc/2026-11 --ocs 2026-12:trabajo/oc/2026-12 \
  --semanales trabajo/semanales \
  --despachos 2026-11:trabajo/despachos/2026-11
```

`--ocs AAAA-MM:carpeta` dice el mes de la carpeta de Drive (importa: la OC de Grupo L se emite el mes anterior).
`--json` da lo mismo en JSON. El script solo lee archivos locales.

Devuelve, en Markdown: qué toca a cada cliente y la próxima fecha; **Falta facturar** (períodos terminados sin factura
vigente, incluidas las facturas anuladas con NC sin la nueva); **Todavía en curso**; **Ya facturadas** (con número,
importe y fila de la planilla); y avisos (archivos que no se pudieron leer).

### 5. La respuesta
Contestá en castellano rioplatense, corto y concreto, sin jerga técnica:
- Primero lo que toca hoy a cada cliente y la fecha de la factura.
- Después lo que **falta facturar** (OC, sede, período). Si no falta nada, decilo en una línea.
- Lo que está en curso, en una o dos líneas.
- De lo facturado, solo la cantidad (la tabla completa solo si la piden).
- Si algo no se pudo comprobar (no había Excel, no se pudo descargar una OC, filas de la planilla sin período), decilo.

Ejemplo de respuesta:

> Hoy (lunes 7/12) toca:
> - **Cook Master:** la 2ª quincena de noviembre (16 al 30/11), con fecha 30/11. La próxima es la 1ª de diciembre, el 15/12.
> - **Grupo L:** la semana del 7 al 12/12, que se factura el sábado 12/12.
>
> **No falta facturar nada vencido**: todas las OC de noviembre (las dos quincenas) y la semana del 1 al 5/12 ya están en la planilla.
> En curso: OC 94755 (Centro de Contención) y 94948 (Reparto UP San Martín), 1ª quincena de diciembre.

## Cómo leer resultados raros
- «anulada con NC, falta la nueva»: la factura de ese período tiene una nota de crédito que la anula y todavía no se
  cargó la factura de reemplazo.
- Un período que terminó antes de que empiece su OC no se cuenta (el script lo menciona al final).
- Si una fila de la planilla no tiene período en la descripción, se asigna al último período de esa OC; si el resultado
  no cierra, mirá la descripción de la fila (número de fila en la tabla) y explicalo.
- Si la persona dice que algo ya está facturado y el script dice que no, buscá la fila en la planilla (puede tener otro
  número de OC o un período escrito de otra forma) antes de contradecirla.
