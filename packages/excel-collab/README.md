# excel-collab

React spreadsheet components with formula calculation, file import/export, and
optional Yjs-based real-time collaboration.

## Installation

```bash
npm i --save excel-collab
```

## Quick Start

Excel import/export uses lazily loaded `excelize-wasm`. Import supports XLSX,
XLSM, XLAM, XLTM, XLTX and CSV; downloads support XLSX, XLSM, XLAM, XLTM,
XLTX, CSV, JSON and PDF.
CSV/JSON operations do not load WASM. Legacy SheetJS-only formats such as XLS,
XLSB, ODS and DBF are not supported.
Macro-enabled workbooks keep their `vbaProject` part when they are imported and
exported again as XLSM/XLAM/XLTM; macros are never executed, and exporting to
XLSX or XLTX writes a macro-free package.
CSV downloads use UTF-8 with a BOM and CRLF record separators. Formula-like text
is prefixed to reduce the risk of spreadsheet formula injection.
Flash Fill (Ctrl/Cmd+E) infers word-token ordering, prefixes or suffixes, case
changes and literal separators from at least two examples in a selected output
column and its adjacent input column. It fills blank output cells only and
leaves the selection unchanged when the pattern is ambiguous.
Sparklines (line, column and win/loss) can be inserted from the context menu
and are supported by XLSX import/export. Charts round-trip through XLSX with
axis, legend and data-label options; combo charts keep a chart type per series
and export as grouped plot areas; Excel has no native polar-area chart, so
polar-area charts export as filled radar charts and restore on import.
Shapes and text boxes (rectangle, rounded rectangle, ellipse, triangle and
arrow presets) support fill, line, text, character spacing and rotation, and
round-trip through XLSX; SmartArt is imported as a static placeholder.
PDF export and Print Preview include
visible worksheets and honor per-sheet paper size, orientation, scale or fit,
margins, print area, repeated rows, and headers/footers. Pages paginate in both
directions, and the canvas displays dashed page boundaries using those
settings; cell contents are rasterized, so cell text is not selectable.
Floating pictures, shapes and text boxes are painted over the cell grid with
their fill, outline, rotation and text, resolving picture sources through the
collaboration provider. Charts are drawn on the page as well — column, stacked
column, line, area, stacked area, scatter/bubble, pie/doughnut/polar-area and
radar — with series colours, axis titles and ranges, legend and title, value axis
labels along the radar's upward spoke, and combo charts keep their per-series
types. Shape text wraps per word or CJK character
and shrinks to fit when it overflows; character spacing (`a:rPr@spc`, kept in
`shapeTextSpacing` as points) is painted by placing each character by hand and
counts towards the wrap width, so the layout matches the editor and the XLSX.
Rich-text runs (`shapeTextRuns`, per-run colour) round-trip through the editor,
XLSX import and export, are painted with their own colours in the PDF, and can be
split and recoloured per run in the shape settings dialog.
Conditional formatting includes cell-value rules, color scales, data bars, top
or bottom values, average and standard-deviation rules, duplicate or unique
values, formula rules and icon sets. Split panes can be created from the cell
context menu, each quadrant scrolls independently, and dividers can be dragged.
XLSX import/export preserves split boundaries and the bottom-right starting cell;
the format does not preserve independent scroll positions for all four panes.
Row and column outlines support nested groups, collapse/expand controls,
context-menu grouping and XLSX outline round trips.
Named cell styles and workbook themes are shared and serialized with the model.
The toolbar is organized into Office-web-style ribbon tabs (Home, Insert, Data,
Review, View) and includes built-in styles and Office/Ocean/Forest themes;
custom styles and themes are available through the controller API. On narrow
screens, the toolbar scrolls horizontally. XLSX import/export preserves named
style names, per-cell named-style links, theme references inside named styles
(colours and major/minor fonts) and the workbook theme (name, colours,
major/minor fonts), so they survive a round trip.
Theme changes affect theme-referenced styles, not unformatted cells or explicit
cell formatting, which takes precedence.
Pivot tables are created from the Insert tab or the cell context menu: pick the
source range, a target cell and row / column / value fields with per-field
aggregations (sum, count, counta, average, min, max); grand totals are optional,
row groups can be sorted ascending or descending by any value field or by a row
label, row labels can be laid out tabular, outline or compact, calculated fields
can be defined with a formula over field names (for example `Sales*Qty`) and used
like any other field, row and column fields can be bucketed by year, quarter,
month, day or fixed-width numeric intervals, compact layout shows per-level
subtotal rows indented with the cell indent format, and refresh is available
from the controller API. Pivot definitions are stored
in the document, shared with collaborators, and written to XLSX as native pivot
cache and pivot table parts, including filter fields, the value sort
(`sortType` plus `autoSortScope` on the outermost row field), the layout
(`compact` / `outline` flags), calculated fields (`formula` plus
`databaseField="0"` on the cache field, with their record values written to the
cache) and field grouping (`fieldGroup` / `rangePr` on the cache field).
Tables support creation, conversion to ranges, shared metadata, banded styling,
adjacent-write expansion, independent filters, total rows with
SUM/COUNT/AVERAGE/MAX/MIN, and XLSX round trips. Formulas support structured
references such as `Table1[Amount]`, `[@Amount]`, and the `#All`, `#Data`,
`#Headers`, `#Totals`, and `#This Row` selectors. References follow table range
changes, and renaming a table or column updates formulas. Table filters remain
independent of worksheet-level AutoFilter criteria; both are preserved in XLSX.

Per-sheet print settings are available through `WorksheetType.pageSetup` and
survive XLSX import/export:

```ts
controller.updateSheetInfo({
  pageSetup: {
    paperSize: 9, // A4
    orientation: 'portrait',
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5, header: 0.3, footer: 0.3 },
  },
});
```

```ts
const selection = controller.getActiveRange().range;
controller.setNamedStyle({
  name: 'Title',
  style: { fontSize: 18, isBold: true, fontColor: 'theme:accent1' },
});
controller.applyNamedStyle('Title', selection);
controller.setWorkbookTheme({
  name: 'Ocean',
  colors: { accent1: '#0F6B78' },
  fonts: { major: 'Trebuchet MS', minor: 'Arial' },
});
```

Deploy the generated `main.js` and `excelize.wasm.gz` assets alongside the
library JavaScript. Vite applications copy these relative assets automatically.
With CSP enabled, permit same-origin modules, WebAssembly compilation
(`'wasm-unsafe-eval'` in `script-src`), and `'self' blob:` in `connect-src`.
Browsers need `CompressionStream` when the server automatically decompresses gzip assets.

1. Create a React app

```bash
npm create vite@latest my-app -- --template react-ts
cd my-app
npm i
```

2. Install the Required Libraries

```bash
npm i --save excel-collab
```

3. Modify the Main File

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import { Excel } from 'excel-collab';
import 'excel-collab/style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Excel style={{ height: '100vh' }} />
  </StrictMode>,
);
```

4. Start the app

```bash
npm run dev
```

## Controller and State

`<Excel>` renders a complete editor. To drive it programmatically, read the
controller from the editor context store:

```tsx
import { useExcel, useCoreStore, useActiveCell } from 'excel-collab';

// Called by a component rendered inside <Excel>
const controller = useExcel((state) => state.controller);
const currentSheetId = useCoreStore((state) => state.currentSheetId);
const { row, col } = useActiveCell((state) => state);
```

Each editor owns an isolated set of zustand stores — `core`, `activeCell`,
`scroll`, `style`, `user`, `document` and `toast` for UI state, plus a `context`
store holding the controller and collaboration dependencies — so several editors
can share a page. Outside React, use `getEditorStores(controller)` to read or
update the same stores, for example
`getEditorStores(controller).core.getState().sheetList`.

To host the worker yourself (for example under a strict Content Security
Policy), build one from `excel-collab/worker`, create the controller with
`initController`, and wrap it in a context store:

```tsx
import { ExcelEditor, StateContext, createContextStore, initController, Doc } from 'excel-collab';

const controller = initController({
  worker: new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }),
  doc: new Doc(),
});
controller.addFirstSheet();

<StateContext.Provider value={createContextStore({ controller })}>
  <ExcelEditor />
</StateContext.Provider>;
```

Destroy the controller, Worker and Doc yourself when they are no longer needed.

External workbook references resolve from read-only value snapshots registered
on the controller (case- and path-insensitive names). Cells, ranges, defined
names and table references all resolve — `[Book.xlsx]Sheet1!A1`,
`[Book.xlsx]Sheet1!A1:B2`, `[Book.xlsx]TaxRate`, `[Book.xlsx]Sales[Amount]`:

```ts
await controller.addExternalWorkbook('Book2.xlsx', fileArrayBuffer);
controller.getExternalWorkbookNames(); // ['Book2.xlsx']
controller.removeExternalWorkbook('Book2.xlsx');
```

## Collaboration

Protocol v4 requires the server and all clients to upgrade together. Existing
coordinate APIs and JSON remain compatible; new sheet IDs are UUIDs. Do not
assume sheet IDs are sequential numbers. Concurrent duplicate sheet names are
projected to deterministic, unique display/export names. Workbook structure protection is shared across collaborators and blocks sheet
creation, deletion, hiding, renaming, moving, and copying; workbook window
protection additionally locks freeze and split panes. XLSX import/export
preserves its optional password hash. SHA-1/256/384/512, MD2/MD4/MD5,
RIPEMD-160 and WHIRLPOOL hashes are verified; hashes using algorithms the
editor cannot verify are preserved unchanged and cannot be removed from the
editor.

The server must initialize the shared workbook before completing the first
sync. Pass an externally owned Yjs `Doc`, optional Awareness, and a stable
`whenSynced: Promise<void>` that resolves on the provider's first successful
sync. For `y-websocket`:

Install `yjs` and `y-websocket` in the host application, then create the
document and provider once:

```tsx
import { Doc, Excel } from 'excel-collab';
import { PROTOCOL_VERSION } from 'excel-collab/protocol';
import { WebsocketProvider } from 'y-websocket';

const url = 'ws://localhost:4000';
const roomId = 'my-document';
const doc = new Doc({ guid: roomId });
const websocketProvider = new WebsocketProvider(url, roomId, doc, {
  params: { protocol: String(PROTOCOL_VERSION) },
});

const whenSynced = new Promise<void>((resolve) => {
  if (websocketProvider.synced) {
    resolve();
    return;
  }
  const onSync = (synced: boolean) => {
    if (!synced) return;
    websocketProvider.off('sync', onSync);
    resolve();
  };
  websocketProvider.on('sync', onSync);
});

<Excel doc={doc} awareness={websocketProvider.awareness} whenSynced={whenSynced} />;
```

Create these objects outside render or memoize them. HTTP document content is
used only for standalone initialization, never to overwrite a collaborative Doc.
Document rendering does not require Awareness. The editor cleans up its
Controller, UndoManager, listeners, Worker, and internally created Doc on
unmount; callers remain responsible for destroying external Docs and providers.

The demo WebSocket server rejects missing/incompatible protocol parameters with
close code 1008 before loading a room.

The Node-safe `excel-collab/protocol` entry exports shared schema helpers.
Initialize a new server room once with `initializeEmptyDocument(doc)`, or migrate
legacy coordinate JSON with `hydrateDocument(doc, json)`. Persist
`Y.encodeStateAsUpdate(doc)` and restore with `Y.applyUpdate`; JSON snapshots
alone do not preserve CRDT identities across reconnects. After restoring a v2 or
v3 binary document, call `upgradeDocument(doc)` before initializing/syncing it;
the demo backend does this automatically and persists the migrated state.
Pre-v2 live Yjs graphs still require JSON export with the old client.

## Formula compatibility

Formulas support arithmetic, comparisons, concatenation, repeated percentages,
scientific notation, Excel-escaped strings and quoted worksheet names, A1/R1C1
references, case-insensitive named ranges, rectangular array constants such
as `{1,2;3,4}`, and LET/LAMBDA local scoping with parameter and scope capture.
Operator precedence follows Excel, including left-associative exponentiation
and unary minus preceding exponentiation.

`LET` introduces formula-local variable names with shadowing and nested scope
support. `LAMBDA` creates user-defined closures captured at call sites. Both
names are treated as text spans by `bindings.ts#letNameSpans` so copy-paste and
inserted row/column references are not rewritten as range references.

`IF`, `CHOOSE`, `IFERROR`, and `IFNA` evaluate only the selected branch.
`INDEX` (single-area references or arrays), `OFFSET`, and `INDIRECT` preserve
two-dimensional range shape through range arguments, enabling functions such as
`SUMIF` and `VLOOKUP`. Other functions delegate to FormulaJS, including dotted
names such as `NORM.DIST`; OOXML `_xlfn.` / `_xlws.` prefixes are accepted when
the function is implemented. Date-valued function results are converted to
Excel date serials.

Recalculation covers formula cells on all sheets. References are evaluated in
the containing formula cell's sheet and coordinates. Dependency errors propagate,
and circular references produce `#REF!` rather than fabricated zero values.
Unknown functions produce `#NAME?`; malformed expressions produce `#VALUE!`;
non-finite numeric results produce `#NUM!`.

Dynamic array spilling: rectangular array constants and element-wise array
expressions spill into adjacent empty cells when the destination range is free.
Occupied or out-of-bounds destinations return `#SPILL!`; derived spill cells are
read-only and recompute when dependencies change. XLSX export writes only the
anchor formula and omits derived spill cells. The implicit intersection operator
`A1#` spills results from the anchor cell and propagates its errors.

Reference intersection is written as a space between two range references (for
example `A1:C3 B2:D4`) and produces a `#NULL!` error when ranges don't overlap or
cross sheets. Reference union is written inside parentheses with a comma (for
example `SUM((A1,B2,C3))`) and concatenates operands row-wise with null-padding
when column widths differ.

The engine is compatible with FormulaJS's 400+ functions covering statistical,
lookup, text, math, date, and engineering categories; dotted names such as
`NORM.DIST` are recognized. Date-valued results convert to Excel date serials.

The Excel compatibility layer in `formula/excelFunctions.ts` broadcasts scalar
functions over range arguments (1×1 results unwrap, shape mismatches return
`#VALUE!`), applies implicit text coercion in arithmetic and aggregates
(thousands separators, percent, currency and date text), parses
`DATEVALUE`/`TIMEVALUE` without time zones, matches `*`, `?` and `~` wildcards
case-insensitively in `VLOOKUP`/`HLOOKUP` and `COUNTIF(S)`/`SUMIF(S)`/
`AVERAGEIF(S)`/`MAXIFS`/`MINIFS`, adds legacy aliases (`STDEV`, `VAR`, `MODE`,
`RANK`, `PERCENTILE`, `QUARTILE`, `PERCENTRANK`, `COVARIANCE`), and renders
`TEXT` through the number-format engine.

Calculations operate within the worksheet dimensions and FormulaJS semantics;
this is not a complete implementation of every Excel function/coercion rule.

Dynamic array functions include `FILTER`, `SEQUENCE`, `RANDARRAY`, `SORTBY`,
`XLOOKUP`, `UNIQUE`, `SORT`, `TEXTSPLIT`, `HSTACK`, `VSTACK`, `TAKE`, `DROP`,
`TOCOL`, `TOROW`, `CHOOSEROWS`, `CHOOSECOLS`, `EXPAND`, `WRAPROWS`, `WRAPCOLS`,
`TEXTBEFORE` and `TEXTAFTER`.

External workbook references resolve through a registered read-only value
snapshot: cells and ranges (`[Book.xlsx]Sheet1!A1`, `[Book.xlsx]Sheet1!A1:B2`),
defined names (`[Book.xlsx]TaxRate`) and table references
(`[Book.xlsx]Sales[Amount]`, plus the `[#All]`, `[#Data]`, `[#Headers]`,
`[#Totals]` and `[@Column]` sections, where the totals row is read from the
table part and its data sections stop above it). The snapshot carries values
only: a totals row resolves to the values the source package stored, nothing is
recalculated. Iterative circular calculation is available through the workbook
settings. LAMBDA helpers (`MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW`, `BYCOL`,
`ISOMITTED`) are supported, as are `GROUPBY` and `PIVOTBY` (field headers,
sorting and filtering, a signed total depth — `1` grand total, `2`, `3`, … add
subtotals for each further key column, and a negative value puts the totals and
subtotals on top / on the left, on either axis — an `HSTACK(SUM,COUNT,…)` or
`VSTACK(SUM,AVERAGE,…)` vector in `function` that lays several aggregates out
column-wise or row-wise per value field, and `field_relationship` 0 (hierarchy)
or 1 (table, where every row field sorts independently and subtotals drop out
because they need a hierarchy)).
`PIVOTBY`'s `relative_to` takes 0–4 —
column totals (default), row totals, grand totals, parent column total and parent
row total — and hands that set to a two-argument aggregate such as `PERCENTOF`
(`LAMBDA(subset,totalset,SUM(subset)/SUM(totalset))` works the same way).
Row-wise aggregation vectors (`VSTACK(...)`) stack the aggregates into rows with a
leading column that names each one, and support a single value column (a
multi-column `values` range has no unambiguous reading and reports `#VALUE!`). Not supported: VBA macro execution (macro parts are preserved
byte-for-byte for macro-enabled formats), SmartArt structure editing (imported as
static placeholder shapes) and multi-threaded calc chains.

When calling `parseFormula` with a shared cache, use that cache only for one
immutable calculation snapshot. Cache entries are isolated by data source,
worksheet, cell coordinates, and formula text.
