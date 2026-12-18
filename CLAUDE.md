# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

This is a static PWA called "Facturación LAG" (formerly "Escáner de remitos"), built for LAG Panificados SRL, a small bakery in Argentina. Since v10.0 it does only two things, at the owner's request ("solo debe quedar la funcionalidad de leer el drive, y cargar las facturas al excel de Facturación"):

1. **Read Google Drive** (through the Apps Script bridge): the OCs (PDF) and the despachos Excels in `Compartido conmigo/Facturacion/<Mes>/<Cliente>`, for the previous, current and next month.
2. **Load invoices:** for each OC + billing period, show the billing table (quantities from the despachos Excel, prices/IVA from the OC). The user uploads the ARCA invoice PDF; the app parses it, checks it against the table, saves it to `Mi unidad/OC-<año>/<Cliente>/<MES>/<período>` (`Period.folderPath`/`periodFolder`: "1ª quincena (1 al 15)", "Semana 16 al 21"); since v10.2 Cook Master adds a per-OC subfolder `/OC-<número>` (`Period.ocFolder`, bridge v8 `subcarpeta`; the owner puts remitos there by hand), Grupo L has none and appends a row to the "Facturación" Google Sheet (Grupo L → 1st sheet, Cook Master → 2nd sheet).

Since v10.1 the app also **reads the Facturación sheet** (bridge v7 `planillaLeer`) and crosses its rows with the OCs (`cruce.js`), because other people load invoices there by hand: a period counts as billed if the sheet has a live invoice for it, whoever loaded it.

It bills two clients:

- **Cook Master:** several OCs per month (one per site: CC, CS/Penal, La Plata, UP 59, UP 60, Alcaidía, others), billed per quincena on the 15th and the last day. One monthly "Despachos" Excel.
- **Grupo L:** one OC per month (SAP format), billed per Monday–Saturday week, split by month; one "PEDIDO SEMANAL" Excel per week with 3 products.

Removed in v10.0 (all in git history before the v10.0 commit if ever needed): remito scanning (camera, CamScanner-style crop `crop.js`, filters `enhance.js`, lotes `lotes.js`/`lotes-store.js`, reception table, remitos PDF `pdf.js`/`logo-pdf.js`), the old "Enviar mails" screen (the v9 `mails.js`; the name was reused in v10.3 for the unrelated pure module `Mails`), WhatsApp sending and the Cook Master «Portal»/«Mail» choice. Earlier removals: the handwriting reader (v8.3) and the iPhone Shortcut / Live Text reader (v8.8).

Two screens, hash-routed:

- **Inicio** (`#inicio`, `inicio.js`): the period to bill today for each client (`Flujo.periodoActual`), a ring with how many invoices of that period are in the sheet, when the sheet was read (and a warning `#homeAviso` if the bridge is older than v7), "Buscar OC en Drive", a link to the Facturación sheet, then the OCs grouped by month with one row per period and its button («Cargar factura», «Agregar a la planilla», «Ver»). Filters: Ahora (`Flujo.esActual`) / Pendientes / Mails / Todas, and by client. Since v10.3 each Cook Master period also shows a mail chip and a strip counts the Gmail drafts ready.
- **Factura** (`#factura/<encodeURIComponent(unit key)>`, `facturas.js`): header with steps, billing table (sede/sheet pick for Cook Master, IVA selects, unmatched products, "Copiar tabla"), and the invoice card (dropzone → parsed invoice with checks → «Guardar factura» → links, retry-row button, «Siguiente: OC …»). Below it, the «Mail a Cook Master» card (remitos in the OC folder → Gmail draft, «Agregar remitos», «Ya lo mandé»). Further down, «En la planilla de Facturación» lists the sheet rows of that unit (live, cancelled by NC, credit notes) with links to the row. If someone else already billed it, the card says so instead of showing the dropzone, and saving another invoice for that period asks first.

Technical constraints:

- Plain vanilla JavaScript. No framework, no `package.json`, no build step, no external runtime libraries.
- The xlsx/zip reader, PDF text extractor and PDF decryption are hand-written.
- Hosted on GitHub Pages from the repo root.
- The owner used to deploy by uploading files through the GitHub web UI, which is why history is mostly "Add files via upload" commits. Since v8.3 the owner asked Claude to commit directly to `main` ("trabajarás directamente sobre GitHub"); Pages publishes from `main`.

Everything user-facing is in Rioplatense Spanish with voseo ("tocá", "revisá"): UI text, error messages, code comments and the `.txt` docs. Keep it that way. The owner is not a developer, so instructions must be click-by-click.

## Running and testing

There are no lint, build or test commands in the repo.

Serve the folder locally:

```bash
python3 -m http.server 8000
```

The pure modules (UMD pattern, see below) load directly in Node, which is how to unit-test parsing and billing logic:

```bash
node -e 'const P=require("./period.js"); console.log(P.quincenaActual(new Date(2026,10,20)))'
```

Test `flujo.js` in Node with real files: build a `scan` (`{meses:[{anio, mes, clientes:{cookmaster:{ocs}, grupol:{ocs, semanas}}}]}`) from OC PDFs (`PdfText.extract` → `OcParse.parseAnyOc` → `Flujo.ocRecord`) and weeklies (`GrupoL.parseWeekly`), and a `ctx = {workbook(anio, mes), weeklies(anio, mes)}`, then call `Flujo.units(scan, {}, today, ctx)`, `quantities`, `billing`, `checkInvoice`, `filaPlanilla`. Real OCs, Excels and invoices are in the owner's Google Drive (Google Drive connector, read-only).

For browser end-to-end checks, use Playwright against the local server, with `https://script.google.com/**` routed to a mock bridge (`ping`, `escanear`, `files`, `carpetas`, `subir`, `planillaAgregar`). The committed `firebase-config.js` points at the real project, so serve a copy of the site instead. The simplest copy empties the config values: the app then offers "Continuar sin iniciar sesión" and keeps unit states local. To test with Firebase, serve a copy where:

- `firebase-config.js` uses a `demo-*` projectId;
- `firebase-sdk.js` is a test build whose `initializeAuth`/`getFirestore` wrappers call `connectAuthEmulator`/`connectFirestoreEmulator`.

Then run the Firebase emulators (auth on 9099, firestore on 8080) with `firestore.rules`. Test rules with `@firebase/rules-unit-testing`.

## Architecture

### Script loading and globals

`index.html` loads every script with plain `<script>` tags, in dependency order (firebase-sdk, firebase-config, auth, period, pdfcrypt, pdftext, ocparse, factparse, xlsx, despachos, grupol, cruce, flujo, mails, app, unidades-store, drive, facturas, inicio). Modules talk only through `window` globals, so a new file must:

- get a `<script>` tag in the right position in `index.html`;
- be added to `FILES` in `sw.js`.

There are two kinds of modules.

- **Pure, DOM-free modules**, wrapped as `(function (root) { ... })(typeof self !== "undefined" ? self : this)`:
  - Ending: `if (typeof module === "object" && module.exports) module.exports = api; else root.X = api;`
  - Global names: `Period`, `PdfCrypt`, `PdfText`, `OcParse`, `FactParse`, `Xlsx`, `Despachos`, `GrupoL`, `Cruce`, `Flujo`, `Mails`.
  - `mails.js` (v10.3, remitos-only since v10.4): `Mails.plan(unit, carpeta)` decides the Gmail draft for a Cook Master unit only from the remitos (PDF/photos, not ARCA invoices) in the OC folder in Drive under `…/<período>/OC-<n>`; the draft carries ONLY the remitos because invoices go through Cook Master's portal; never needs the despachos Excel, the invoice nor the sheet row. States `falta-remitos | lista | borrador | cambio`; `mail.huella` (remito ids) and `mail.v: 2` are stored in the unit's `mail` field (a `mail` without `v` is a v10.3 draft that included the invoice: treated as `borrador`). `marcarEnviado` writes REMITOS ENV = «si», FC = «portal». `drive.js` sets `u.mail`, `autoBorradores()` (setting `mailAuto`, default on; drafts only, never sends), `prepararBorrador`, `marcarEnviado` (`planillaMarcar`), `subirRemito`. Needs bridge v9 (`enviarMail` dedupes drafts by subject, 12 attachments; `subir` accepts JPG/PNG for `tipo: "remitos"`).
  - Dependencies between them use `require` in Node and `root.X` in the browser.
  - `period.js`: quincenas (`quincena`, `quincenaActual`: days 15–29 → 1st quincena, last day to the 14th → 2nd), Grupo L weeks (`semanaActual`, `splitByMonth`), `range`, `id`, `text`, `folderPath`/`periodFolder`, `MESES`.
  - `grupol.js`: `parseWeekly` reads a weekly Excel (header "FECHA: DEL dd/mm/aaaa AL dd/mm/aaaa", file name, or delivery dates). `corregir` fixes the typo of month-crossing weeks ("DEL 30/12 AL 05/12" → 30/11). `VERSION` is stored in each parse (`v`); bump it when the parser changes, so `drive.js` re-parses the cached weeklies.
  - `cruce.js` (v10.1) crosses the Facturación sheet rows with the units. The sheet is written by hand by several people, so it is parsed loosely:
    - `leerFila`: client and OC from the description («Cook Master OC 94588 (29 al 30/11) Alcaida», «Cook Master 86592 (…)», «Grupo L (sem 16 al 21/11)»; Grupo L rows have no OC number). Importes may be numbers or text («$ -435.852,80»).
    - `periodoDe`: the period written in the description («16 al 30/11», «1/10 al 31/10», «11.3 AL 31.3», «30 y 31/5», «7 al8/7», «13 al 18» (month from the row date), «10/10», «(Abril)»). Year and missing months come from the row date. `limpiar` first drops OC numbers, invoice numbers, «UP 59», «N° 37».
    - `unidadesDe`: a row goes to every unit (same client; same OC for Cook Master) whose period it covers by at least half; otherwise to the one it overlaps most. So «29 al 30/11» → 16–30/11, and a whole-month invoice → both quincenas. Cook Master rows without a period go to the latest unit of that OC that ended on or before the row date (≤ 60 days).
    - Credit notes: «NC FC22» / «NC FC 6» / «NC eA2» cancel invoice A 22 / A 6 / eA 2 **in the same sheet** (each sheet is one issuer: "HERNAN BRUSSA" = Panificación Grand Bourg, "LAG PANIFICADOS" = LAG SRL; both sheets can hold Cook Master rows). An invoice is cancelled when its NCs add up to ≥ 98 % of it; negative rows without «NC …» cancel an invoice of the same amount in the unit.
    - `cruzar(units, hojas, leida, hoy)` sets `u.hoja = {leida, filas, activas, anuladas, estado: "facturada" | "anulada" | "sin", total, local, localAnulada}` (`local`: the row of the invoice loaded from the app, by number, type and total).
  - `flujo.js` is the billing logic:
    - Units (OC + period, key `cliente|oc|YYYY-MM-DD_YYYY-MM-DD`): `units(scan, estados, today, ctx)`, `periodsFor`, `esActual`, `periodoActual`. With `ctx`, each unit gets `excel: {ok, texto}`; with `ctx.filasPlanilla()` (`{at, hojas}`), `Cruce.cruzar` runs before `progress`. A Grupo L week piece that ended with no deliveries, while its Excel week has deliveries on other days (`despachos().vacia`), is skipped unless it has saved state.
    - `despachos()` (Cook Master sheet per sede, Grupo L weeklies of the month or, for month-crossing weeks, the neighbor month: `semanasDe`), `qtyByItem`, `quantities` (Excel only), `billing`, `checkInvoice` (`sinTabla` when there is no table to compare), `descripcion` (sheet text), `filaPlanilla`, `progress` (steps `excel` and `factura`; returns `completa`, `boton` (`ver` | `fila` | `cargar`) and `aviso`). The factura step is done if the sheet has a live invoice for the unit, or if it was loaded from the app with a sheet row and the sheet was not read since (2-minute margin over `estado.actualizado`). It goes back to pending if a later read shows the app's invoice cancelled by an NC (`localAnulada`) or missing from the sheet.
- **UI controllers**, as arrow IIFEs that touch the DOM:
  - `app.js` (`window.App`): settings (localStorage `settings`: `bridgeUrl`, `bridgeKey` and, since v10.3, `mailAuto` (default on); older keys are deleted on load), hash navigation (`App.go(view, arg)`, `#inicio`, `#factura/<key>`; unknown hashes such as the old `#remitos` go to inicio), `askConfirm`/`showMessage`/`toast`, an event bus (`App.on/emit`: `unlock`, `view`, `datos`, `settings`, `drive:*`), install button, SW registration, `blobToBase64`/`b64ToBytes`. Any element with `data-go` (+ `data-unit`) navigates. It starts everything on `DOMContentLoaded` + `LAGAuth.onUnlock`.
  - `drive.js`: `window.Puente.call({action, ...})` / `Puente.subir` (pings first, refuses bridge < 6) and `window.Datos` (Drive scan of the previous, current and next month; OC records, Cook Master workbooks, Grupo L weeklies; `Datos.units()` memoized 60 s and cleared on `datos`; `carpetaDe`, `facturasEnCarpeta`, `planilla()`). `Datos.leerPlanilla({siVieja})` calls `planillaLeer` and stores `state.hoja = {at, hojas}`: during `sync`, on every `view` if the last read is older than 2 minutes, and 1.5 s after adding a row. `Datos.estadoPlanilla()` → `{at, busy, error}`; `error: "puente"` means the bridge is older than v7 (then the app works as v10.0, without crossing). Emits `drive:hoja`. Downloaded files are cached in IndexedDB `lag-drive`; the scan result in localStorage `datosDrive`.
  - `unidades-store.js` (`window.UnidadesStore`): per-unit state. Local copy + Firestore `usuarios/{uid}/unidades/{key}`. v10.0 writes only `cliente`, `oc`, `periodo`, `factura`, `planilla`; `FIELDS` still lists the older fields (`confirmacion`, `remitos`, `pdf`, `envio`, `mail`, `wpp`, `sinRemitos`…) so old data keeps syncing.
  - `facturas.js` (the Factura view, `#factMain`): `saveInvoice` → `Puente.subir({tipo: "factura"})` → `UnidadesStore.update(key, {factura, planilla: {fila: 0}})` → `addRow` (`planillaAgregar`) → `UnidadesStore.update(key, {planilla})`. If Drive fails, the parsed invoice stays for a retry; if the sheet fails, the view shows the error and a retry button.
  - `inicio.js`: the Inicio view.
  - `auth.js`: see Authentication.

### Generated data files

`firebase-sdk.js` is a vendored esbuild bundle; see Authentication. Don't open it whole.

### Persistence

Per device, in `localStorage`:

- `settings`: `bridgeUrl`, `bridgeKey`. Keep these key names: devices already have the bridge configured.
- `datosDrive` (Drive scan, including `hoja`: the last read of the Facturación sheet), `ocAjustes` (per-OC sede, Excel sheet, IVA overrides), `ocAliases` (Excel product name → OC product), `ocClientAliases` (delivery place → sede), `unidades` (local copy of unit states).
- IndexedDB `lag-drive` (downloaded OC/Excel bytes).

Server-side: the user accounts and each user's `unidades`. Shared truth lives in Drive and the Facturación sheet.

Leftovers of v8.3–v9.2 that v10.0 no longer reads or deletes: Firestore `usuarios/{uid}/lotes` (remito photos; the 15-day auto-delete was in `lotes-store.js`) and the IndexedDB `lag-remitos` on devices. `firestore.rules` still allows them; the owner can delete the `lotes` collections in the console.

### Google "puente" (bridge) — `puente-google/Codigo.gs` (v9; v8 = `subir` accepts `subcarpeta` "OC-<n>", Cook Master only, and the app refuses to save Cook Master invoices with a bridge < 8; v9 = `enviarMail` dedupes drafts and takes up to 12 attachments, `subir` takes JPG/PNG remitos, `carpetas`/files return `url`; the app refuses mail drafts and photo remitos with a bridge < 9)

A Google Apps Script web app, kept in this repo (`puente-google/`, not cached by the SW). The owner pastes it into script.google.com, sets `const CLAVE`, runs `autorizar()` once and deploys a "Nueva versión" (INSTRUCCIONES-PUENTE.txt). v10.1 needs v7 (`planillaLeer`) to cross with the sheet; with v6 everything else works.

- Requests are POSTs with `Content-Type: text/plain` (to avoid a CORS preflight) and a JSON body `{ key, action, ... }`. GET `?key=` is the connection test.
- Actions the page uses: `ping`, `escanear` (`Compartido conmigo/Facturacion/<MES>/<Cliente>` listings; folder names have trailing spaces, compare with `norm`), `files` (base64; only files under Facturacion or root `OC-<año>`), `carpetas` (files of each OC: in `OC-<año>/<Cliente>/<MES>/**` by OC number in the name, plus the v9.0 `OC-<año>/<Cliente>/OC-<n>` and legacy `OC-<año>/<MES>/OC-<n>` folders), `subir` (needs `mes` and `periodo` folder name → `OC-<año>/<Cliente>/<MES>/<periodo>`; never deletes; an invoice with the same name is reused), `planillaLeer` (v7, read-only: every sheet with a recognizable header → `{nombre, indice, gid, filas: [{fila, fecha ("yyyy-MM-dd" for date cells, else the text), numero, tipo, descripcion, subtotal, iva, total, estado}]}`; skips blank rows and month-total rows), `planillaAgregar`.
- Actions used again since v10.3 (unused in v10.0–v10.2): `enviarMail` (always `borrador: true` from the page; only to `CONFIG.destinatarios`), `planillaMarcar` (REMITOS ENV = si, FC = portal, from «Ya lo mandé»), `subir` with `tipo: "remitos"` (from «Agregar remitos»).
- The Facturación file is a **Google Sheet** in the Facturacion folder (not an .xlsx). 1st sheet = Grupo L, 2nd = Cook Master (by position; names are not in the repo). Columns are found by header text (`Nº FACT`, `TIPO FACT`, `DESCRIPCIÓN`, `SUBTOTAL`, `IVA`, `FINAL`, `REMITOS ENV`, `FC (MAIL O PORTAL)`, `ESTADO`; the date column has a blank header). Each month is a block closed by a row with the month name in column A and `=SUM(G..:G..)` totals. `planillaAgregar` writes into the first free row of the block whose dates have the right year, or `insertCells` on A:O only (a side table lives from column Q/R) and fixes the `SUM` end, or creates a new month block. It refuses duplicates (same Nº, tipo and total). Never delete or rewrite existing rows.
- Invoice "TIPO FACT" codes: 001 → `A`, 201 → `eA`, 003 → `NC FC<n>`, 203 → `NC eA<n>` (n = associated invoice), see `FactParse.planillaTipo`.
- Test `planillaAgregar`/`planillaLeer` in Node with a mocked `SpreadsheetApp` (vm context; dates from another realm fail `instanceof Date`, so the bridge checks `Object.prototype.toString`); test the app with Playwright routing `https://script.google.com/**` to a mock bridge.
- If you change the payload or an action, the owner must redeploy the bridge. Say so explicitly in the release notes.

### Authentication (v8.2)

- `auth.js` gates the whole app. `<body class="auth-locked">` hides everything except `#authScreen`.
- Unlocking calls the `LAGAuth.onUnlock` callbacks; `app.js` starts the views there.
- The backend is Firebase on the free Spark plan (a hard requirement):
  - Auth with email and password.
  - Firestore **lite**, collection `usuarios/{uid}` with fields `nombre`, `email`, `estado` (`pendiente` | `aprobado` | `deshabilitado`), `rol` (`usuario` | `admin`), `creado`, `ultimoIngreso` and `actualizado`.
- New accounts start as `pendiente`/`usuario`. Admins approve them in the "Administrar usuarios" dialog. The first admin is set by hand in the Firebase console.
- The profile is cached in localStorage `authPerfil`, so a device that already has a session opens the app offline.
- `LAGAuth.cloud()` returns `{ db, uid }` only for a signed-in, approved account; `unidades-store.js` uses it. Without it, unit states stay local only.
- `firestore.rules` is the security boundary. It whitelists exactly which fields each party may create or update. Any new field or write in `auth.js` or `unidades-store.js` must be matched in the rules, otherwise it fails with `permission-denied`. Every rules change must be re-published by the owner in the console, so call it out in the release notes.
  - Test rule changes with the Firestore emulator and `@firebase/rules-unit-testing`.
  - The owner publishes rules by pasting the file into the console (INSTRUCCIONES-USUARIOS.txt, step 5).
- `firebase-config.js` holds the real project's public identifiers (not secrets). With empty values the page shows a notice and lets the user continue without signing in.
- `firebase-sdk.js` is a bundle of firebase@13.2.0 that exposes `window.LAGFirebase`. Don't edit it. To add an SDK function, rebuild it in a scratch directory from an `entry.js` that re-exports the needed names:
  - `firebase/app`: `initializeApp`.
  - `firebase/auth`: `initializeAuth`, `indexedDBLocalPersistence`, `browserLocalPersistence`, `onAuthStateChanged`, `signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, `sendPasswordResetEmail`, `updateProfile`, `signOut`.
  - `firebase/firestore/lite`: `getFirestore`, `doc`, `getDoc`, `setDoc`, `updateDoc`, `deleteDoc`, `writeBatch`, `collection`, `getDocs`, `serverTimestamp`, `Bytes`.

  Pin the versions, and keep the license header comment at the top of the output file. Pinning avoids a duplicated `@firebase/app`, which causes "Component auth has not been registered yet".

  ```bash
  npm i firebase@13.2.0 esbuild@0.25.10
  ```

  ```bash
  npx esbuild entry.js --bundle --minify --format=iife --global-name=LAGFirebase --target=es2018 --legal-comments=none --outfile=firebase-sdk.js
  ```

### Service worker

`sw.js` is **network-first** and falls back to the cache. `install` runs `cache.addAll(FILES)`, so a missing file in `FILES` makes the whole install fail and the app won't work offline. This already happened once with the missing `icons/` folder. `activate` deletes every cache whose name is not `VERSION`.

## Releasing a version

Each change ships as a version number. Bump it in all of these places together:

- `APP_VERSION` in `app.js`.
- `#verTag`, `#verLabel` and `.auth-ver` in `index.html`.
- `VERSION` in `sw.js`, as `facturacion-vX.Y.Z` (was `remitos-vX.Y.Z` until v9.2). This also invalidates old caches.

Then add a "NOVEDADES vX.Y" block at the top of `LEEME-PUBLICAR.txt` (and update its title line). It should explain the change in plain Spanish and list which files are **new**, which **changed** and which were **deleted**, because the owner may upload exactly those files by hand.

Home-screen icons live in `icons/`. The manifest declares `any` and `maskable` icons at 192 and 512 px. iOS uses `apple-touch-icon.png` (180 px, opaque).
