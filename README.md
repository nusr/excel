# Online Collaboration Excel

[![CI](https://github.com/nusr/excel/actions/workflows/ci.yml/badge.svg)](https://github.com/nusr/excel/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/nusr/excel/branch/main/graph/badge.svg?token=ZOC8RHD3Z1)](https://codecov.io/gh/nusr/excel)
![GitHub](https://img.shields.io/github/license/nusr/excel.svg)
![GitHub code size in bytes](https://img.shields.io/github/languages/code-size/nusr/excel.svg)

English | [中文](./README_zh.md)

[Online Demo](https://nusr.github.io/excel)

![Demo](./scripts/demo.gif)

## Installation

```bash
npm i --save excel-collab
```

## Quick Start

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

## Examples

- [Simple Example](https://stackblitz.com/edit/nusr-excel-simple)
- [Custom Example](https://stackblitz.com/edit/nusr-excel-custom)

## Collaboration Example

```bash
git clone https://github.com/nusr/excel.git
cd excel

yarn install
yarn start
```

The root `start` script builds the packages, then starts the demo frontend and
backend together. See the [backend README](./packages/demo/backend/README.md)
for configuration and collaboration persistence.

## Overview

Excel-collab is a web-based spreadsheet application that supports real-time collaboration, formulas, formatting, and data processing.

### Key Features

- **Real-time Collaboration**: Multiple users can edit the same spreadsheet simultaneously with conflict resolution via CRDT (Yjs)
- **Advanced Formula Engine**: Excel-style formulas with LET/LAMBDA local scoping, dynamic array spilling with `#SPILL!` detection, implicit intersection (`A1#`), reference intersection and union operators, cross-sheet references, structured table references, circular dependency detection, and FormulaJS-backed functions
- **Office-style Ribbon UI**: Home/Insert/Data/Review/View tabs mirroring Excel for the web, regrouped context menus per target (cell/float/sheet), 14-language i18n
- **Rich Formatting**: Fonts, colors, borders, alignment (including distributed, fill, and center-across-selection), number formats, themes (Office/Ocean/Forest), named styles, conditional formatting, and more
- **Data Features**: Tables with structured references and total rows, pivot tables (Insert tab / context menu), outlines, sparklines, charts (including radar grids with value labels and axis titles in PDF export), frozen/split panes, workbook protection
- **High Performance**: OffScreenCanvas rendering, Web Worker formula computation, and smart diffing for efficient updates
- **File Compatibility**: Import/export XLSX, XLSM, XLAM, XLTM, XLTX, CSV, JSON, and PDF

Macro-enabled workbooks keep their `vbaProject` bytes when imported and exported
again as XLSM/XLAM/XLTM, but VBA macros are never executed. Exporting to XLSX or
XLTX drops the macros.

## Architecture

The application follows a modular architecture with clear separation of concerns:

```
excel/
├── packages/excel-collab/
│   ├── src/
│   │   ├── canvas/          # Canvas rendering engine
│   │   │   ├── MainCanvas.ts      # Main canvas controller
│   │   │   ├── offScreenWorker.ts # Offscreen canvas worker
│   │   │   └── worker.ts          # Worker methods for rendering and formulas
│   │   ├── component/       # Reusable UI components
│   │   ├── containers/      # Editor UI and application composition
│   │   │   ├── Excel/             # Import/export and editor integration
│   │   │   ├── FormulaBar/        # Formula input and editing
│   │   │   ├── canvas/            # Canvas UI, dialogs, and events
│   │   │   └── store/             # Editor state management
│   │   ├── controller/      # Business logic controller
│   │   │   ├── Controller.ts      # Main controller
│   │   │   └── decorator.ts       # Transaction decorators
│   │   ├── formula/         # Formula parser and evaluator
│   │   │   ├── parser.ts          # Expression parser
│   │   │   ├── scanner.ts         # Token scanner
│   │   │   ├── interpreter.ts     # Expression interpreter
│   │   │   └── eval.ts            # Formula evaluation
│   │   ├── model/           # Data models
│   │   ├── types/           # TypeScript type definitions
│   │   ├── util/            # Utility functions
│   │   ├── theme/           # Theme and color mode
│   │   ├── i18n/            # Internationalization
│   │   └── worker.ts        # Comlink worker entry
```

### Core Components

#### Canvas Rendering Engine

The canvas rendering system uses **OffScreenCanvas** for high-performance rendering:

- **MainCanvas**: Bridges React components with the canvas rendering
- **OffScreenWorker**: Handles rendering operations in a separate thread
- **Worker**: Manages communication between main thread and worker thread

This architecture ensures smooth UI interactions even with large spreadsheets.

#### Formula Parser

The formula system implements a classic compiler architecture:

```
Formula String → Scanner → Parser → Interpreter → Result
                ↓           ↓          ↓
            Tokens      AST        Values
```

**Scanner** (`scanner.ts`): Tokenizes formula strings into lexical tokens

- Recognizes numbers, strings, cell references, functions, operators
- Handles Excel error values (#REF!, #NAME?, etc.)
- Supports defined names and R1C1 references

**Parser** (`parser.ts`): Builds Abstract Syntax Tree (AST)

- Implements recursive descent parsing
- Supports operator precedence (exponent → unary → multiplication/division → addition/subtraction)
- Handles function calls with parameters
- Supports cell ranges and array expressions

**Interpreter** (`interpreter.ts`): Evaluates the AST

- Visitor pattern for traversing expression trees
- Resolves cell references and ranges
- Calls Excel functions with proper parameter handling
- Manages circular dependency detection

Formula support includes LET/LAMBDA local scoping, named ranges, cross-sheet references, structured table references, rectangular array constants, dynamic array spilling with `#SPILL!` detection, implicit intersection (`A1#`), reference intersection (space) and union (comma) operators, and error propagation (`#REF!`, `#NAME?`, `#VALUE!`, `#NUM!`, `#SPILL!`, `#NULL!`, `#CALC!`). Dynamic array functions include `FILTER`, `SEQUENCE`, `RANDARRAY`, `SORTBY`, `XLOOKUP`, `UNIQUE`, `SORT`, `TEXTSPLIT`, `HSTACK`, `VSTACK`, `TAKE`, `DROP`, `TOCOL`, `TOROW`, `CHOOSEROWS`, `CHOOSECOLS`, `EXPAND`, `WRAPROWS`, `WRAPCOLS`, `TEXTBEFORE` and `TEXTAFTER`; the LAMBDA helpers (`MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW`, `BYCOL`, `ISOMITTED`) are supported, as are `GROUPBY` and `PIVOTBY` (field headers, signed total/subtotal depth — totals and subtotals below or above the values, on either axis — sorting, filtering, a `field_relationship` of 0 (hierarchy) or 1 (table, where each row field sorts on its own and subtotals drop out), `HSTACK(SUM,COUNT,…)` / `VSTACK(SUM,AVERAGE,…)` aggregation vectors that lay several aggregates out column-wise or row-wise per value field, and `PERCENTOF` shares driven by `PIVOTBY`'s `relative_to` 0–4 — column, row, grand, parent column and parent row totals). External workbook references — single cells, ranges, defined names (`[Book.xlsx]TaxRate`) and table references (`[Book.xlsx]Sales[Amount]`) — resolve through a registered read-only snapshot; VBA macros are never executed, but macro parts are preserved when re-exporting macro-enabled formats. See the [formula compatibility notes](./packages/excel-collab/README.md#formula-compatibility) for the supported syntax and limitations.

#### State Management

- **Controller Pattern**: Centralized business logic through the `Controller` class, which owns the workbook model and is exposed to components through the editor context store.
- **Zustand Stores**: Every `<Excel>` owns an isolated set of vanilla zustand stores. `core`, `activeCell`, `scroll`, `style`, `user`, `document` and `toast` hold UI state, while `context` holds the controller plus collaboration dependencies (`provider`, `awareness`, `whenSynced`, `userName`, `mentionDirectory`). React Context only routes the store instance, so several editors can share a page.
- **Selector Subscriptions**: Components read state through hooks such as `useExcel(selector)`, `useCoreStore(selector)` and `useActiveCell(selector)` and re-render only when the selected slice changes.
- **Transaction Support**: Batch operations with undo/redo capability
- **Event System**: Event emitter for component communication
- **Immutable Updates**: Ensures predictable state changes

#### Collaboration

Built on **Yjs** for CRDT-based real-time collaboration:

- Conflict-free concurrent editing
- Awareness protocol for user presence
- Offline support and synchronization

## Supported Features

### Editing Operations

- [x] Online Collaboration
- [x] Create File
- [x] Change File Name
- [x] Undo/Redo
- [x] Copy/Cut/Paste
- [x] Ribbon toolbar with Home/Insert/Data/Review/View tabs mirroring Excel for the web; the menubar hosts Undo/Redo and the File menu, and cell actions such as paste special, sorting, duplicates, validation, conditional formatting, links, comments, and more live in their matching tabs
- On narrow screens, scroll the toolbar horizontally to access all controls.
- [x] Paste Special (formulas / values / formats / number formats / all except borders / merging conditional formats / link / comments / validation / column widths, combinable with arithmetic, skip blanks and transpose; comments, validation and conditional formats carry over between editors)
- [x] Format Painter
- [x] Fill Down/Right (Ctrl+D / Ctrl+R)
- [x] Find and Replace (plain / wildcard / regex / find & replace by format)
- [x] Fill Handle (numbers, dates, weekday & month lists, formulas)
- [x] Fill Series dialog (linear / growth / date, step & stop value, trend)
- [x] Flash Fill (Ctrl/Cmd+E; infers text transformations from examples in an adjacent column)
- [x] Drag to Move Range
- [x] Formula Autocomplete & Signature Hints

### Formulas

- [x] FormulaJS-backed functions (400+ statistical, lookup, text, math, date, engineering)
- [x] `LET` function for local variable names within a formula, with shadowing and nested scopes
- [x] `LAMBDA` function for user-defined closures with parameter and scope capture
- [x] Rectangular array constants (`{1,2;3,4}`) with element-wise operations
- [x] Dynamic array spilling for array constants and element-wise expressions into adjacent empty cells; occupied or out-of-bounds destinations return `#SPILL!`
- [x] Dynamic array functions: `FILTER`, `SEQUENCE`, `RANDARRAY`, `SORTBY`, `XLOOKUP`, `UNIQUE`, `SORT`, `TEXTSPLIT`, `HSTACK`, `VSTACK`, `TAKE`, `DROP`, `TOCOL`, `TOROW`, `CHOOSEROWS`, `CHOOSECOLS`, `EXPAND`, `WRAPROWS`, `WRAPCOLS`, `TEXTBEFORE`, `TEXTAFTER`
- [x] LAMBDA helper functions: `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW`, `BYCOL`, `ISOMITTED`
- [x] Scalar-function broadcasting over range arguments (1×1 results unwrap; shape mismatches return `#VALUE!`)
- [x] Excel implicit type coercion (thousands separators, percent, currency and date text; `="2024-01-15"+1` → 45307)
- [x] `DATEVALUE` / `TIMEVALUE` parsed without time zones, and `TEXT` rendered through the number-format engine
- [x] Lookup and conditional-aggregate wildcards (`*`, `?`, `~`) with case-insensitive matching (`VLOOKUP`, `HLOOKUP`, `COUNTIF(S)`, `SUMIF(S)`, `AVERAGEIF(S)`, `MAXIFS`, `MINIFS`)
- [x] Legacy function aliases (`STDEV`, `VAR`, `MODE`, `RANK`, `PERCENTILE`, `QUARTILE`, `PERCENTRANK`, `COVARIANCE`) and Excel error semantics (`LARGE` / `SMALL` out of range → `#NUM!`)
- [x] External workbook references (`[Book2.xlsx]Sheet1!A1`, ranges, defined names such as `[Book2.xlsx]TaxRate` and table references such as `[Book2.xlsx]Sales[Amount]`) resolved from registered read-only snapshots
- [x] Implicit intersection operator `A1#` spills results from the anchor cell and propagates errors
- [x] Reference intersection (space between references, e.g. `A1:C3 B2:D4`) and union (comma in parentheses, e.g. `SUM((A1,B2,C3))`); intersection requires same-sheet ranges (`#NULL!` otherwise)
- [x] `INDEX`, `OFFSET`, `INDIRECT` preserve two-dimensional range shape through range arguments
- [x] Cross-sheet References
- [x] Defined Names
- [x] Structured Table References (`Table1[Amount]`, `[@Amount]`, `#All`, `#Data`, `#Headers`, `#Totals`, `#This Row`)
- [x] Circular Reference Detection (returns `#REF!`; iterative calculation can be enabled in workbook settings)
- [x] Web Worker Formula Parsing and Evaluation

### Formatting

- [x] Font Family
- [x] Font Size
- [x] Font Color
- [x] Fill Color
- [x] Bold/Italic/Strikethrough/Underline
- [x] Borders
- [x] Text Alignment (left/center/right/justify/distributed/fill/center across selection)
- [x] Indent
- [x] Text Rotation and Stacked Vertical Text
- [x] Text Wrapping
- [x] Number Formats
- [x] Date/Time Formats
- [x] Custom Formats
- [x] Conditional Formatting (cell value / color scale / data bar / top-bottom / average / duplicate-unique / formula / icon sets)
- [x] Named Cell Styles and Workbook Themes (theme-referenced styles change with Office/Ocean/Forest; explicit formatting takes precedence; XLSX preserves style names, per-cell style links, theme references inside named styles — including tints, the second text/background slots, hyperlink colours and border colours — and the workbook theme; named styles with identical formatting keep their own style entries)

### Data Operations

- [x] AutoFilter
- [x] Tables (create/convert, banded styles, independent filters, total rows, structured references with rename updates, adjacent-write expansion and XLSX round trip)
- [x] Pivot Tables (Insert tab or cell context menu; row/column/value fields with per-field aggregations, grand totals, filters, sorting row groups by a value field or by label, tabular/outline/compact layout, calculated fields (field formulas such as `Sales*Qty`) and grouping row/column fields by year, quarter, month, day or numeric intervals, plus compact-layout subtotals indented by cell level; stored in the document, shared with collaborators, and round-tripped through native XLSX pivot cache and pivot table parts, including page and caption filters)
- [x] Sort (single & multi-column)
- [x] Remove Duplicates (with expand-selection prompt)
- [x] Merge Cells
- [x] Insert Row/Column
- [x] Delete Row/Column
- [x] Hide Row/Column
- [x] Row Height / Column Width (dialog, header drag, double-click auto-fit)
- [x] Freeze Panes (draggable dividers)
- [x] Split Panes (independent quadrant scrolling, draggable dividers, and XLSX split-boundary import/export; XLSX stores only the bottom-right starting cell, not each quadrant's independent scroll position)
- [x] Row/Column Outlines (nested groups, collapse/expand controls, context-menu grouping, and XLSX outline round trip)
- [x] Zoom

### Visualization

- [x] Charts
- [x] Combo Charts (per-series chart types; XLSX round-trip through grouped plot areas)
- [x] Polar Area Charts (exported to XLSX as filled radar charts, the closest Excel equivalent; restored on import)
- [x] Floating Pictures
- [x] Shapes and Text Boxes (rectangle, rounded rectangle, ellipse, triangle, arrow presets; fill, line, text, character spacing, rotation; XLSX round-trip)
- [x] SmartArt (imported as a static placeholder shape)
- [x] Sparklines (line, column, win/loss; XLSX import/export)

### Sheet Management

- [x] Insert Sheet
- [x] Delete Sheet
- [x] Rename Sheet
- [x] Hide/Unhide Sheet
- [x] Sheet Color
- [x] Duplicate / Move / Drag-reorder Sheet
- [x] Protect Sheet (optional password; legacy and SHA-1/256/384/512, MD2/MD4/MD5, RIPEMD-160, WHIRLPOOL hashes are verified)
- [x] Protect Workbook Structure and Windows (optional password; blocks sheet add, delete, hide, rename, move and copy, and locks freeze/split panes)

### Import/Export

- [x] Import XLSX (incl. validations, filters, conditional formats, pictures, shapes)
- [x] Export XLSX, XLSM, XLAM, XLTM, XLTX (incl. charts, shapes & pictures)
- [x] Import CSV
- [x] Export CSV
- [x] Export PDF (visible worksheets; rasterized pages)

PDF export and Print Preview use each worksheet's page setup, print area, repeat
rows, margins, and headers/footers. Pages paginate horizontally and vertically;
the canvas also shows dashed page boundaries using those settings. Cell contents
are rasterized, so cell text is not selectable. Floating pictures, shapes, and
text boxes are stacked on top of the cell grid with their fill, outline,
rotation, and text. Charts are painted onto the page too: column, stacked column,
line, area, stacked area, scatter/bubble, pie/doughnut/polar-area and radar,
honouring the per-series colours, axis titles and ranges, legend, title and
combo per-series types. Shape text wraps per word or CJK character and shrinks
to fit when it overflows (down to half the requested size); character spacing
from the drawing's `a:rPr@spc` is kept in the editor, the XLSX export and the
PDF layout, where it also counts towards the wrap width. Rich-text runs (`shapeTextRuns`, per-run colour) round-trip through the editor,
XLSX import and export, are painted with their own colours in the PDF, and can be
split and recoloured per run in the shape settings dialog.

### Other Features

- [x] Dark Mode
- [x] Internationalization (i18n)
- [x] Keyboard Shortcuts
- [x] Context Menu
- [x] Data Validation (list / whole / decimal / date / text length / custom formula)
- [x] Hyperlinks (external & internal)
- [x] Comment Threads (reply / edit / delete / resolve / @mentions with live and offline notifications)

## Performance Optimization

### Web Workers

Formula parsing and evaluation run in Web Workers to prevent blocking the main thread:

- Complex formulas with nested functions
- Bulk formula updates across many cells
- Circular dependency detection

### OffScreenCanvas

Rendering operations are offloaded to OffScreenCanvas:

- Large spreadsheet rendering
- Frequent repaints during scrolling/zooming
- Background rendering operations

### Efficient Updates

- Smart diffing for cell changes
- Debounced renders
- Selective re-rendering of affected areas

## API Reference

### Basic Usage

```tsx
import { Excel } from 'excel-collab';
import 'excel-collab/style.css';

// Simple usage
<Excel style={{ height: '100vh' }} />

// With custom configuration
<Excel
  style={{ height: '100vh' }}
  menubarLeftChildren={<CustomMenu />}
  toolbarChildren={<CustomToolbar />}
  sheetBarChildren={<CustomSheetBar />}
/>
```

### Controller API

Access the controller for programmatic operations. `useExcel` must be called by a
component inside `StateContext` (the `<Excel>` component provides it). Pass a
selector to subscribe to one field; omit it to read the whole context.

```tsx
import { useExcel } from 'excel-collab';

// Subscribe to the controller instance
const controller = useExcel((state) => state.controller);
// Omit the selector to read everything: const { controller, provider } = useExcel();

const sheetId = controller.getCurrentSheetId();
const range = { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 };

// Cell operations
controller.setCellValue('Hello', range);
const value = controller.getCell(range)?.value;

// Range operations
controller.setActiveRange(range);
await controller.copy();
controller.setActiveRange({ ...range, row: 1 });
await controller.paste();

// Worksheet operations
const addedSheet = controller.addSheet();
if (addedSheet) {
  controller.renameSheet('Data', addedSheet.sheetId);
  controller.deleteSheet(addedSheet.sheetId);
}

// Formula values are recomputed automatically
controller.setCellValue('=SUM(1,2)', range);
```

External workbook references resolve from read-only value snapshots registered
on the controller. Matching ignores case and any leading path, and cells, ranges,
defined names and table references all resolve — `[Book2.xlsx]Sheet1!A1`,
`[Book2.xlsx]Sheet1!A1:B2`, `[Book2.xlsx]TaxRate` and
`[Book2.xlsx]Sales[Amount]` (with the `[#Headers]`, `[#Data]`, `[#Totals]` and
`[@Amount]` sections). The snapshot
holds values only: no styles, and formulas inside it are never recalculated.

```ts
await controller.addExternalWorkbook('Book2.xlsx', fileArrayBuffer);
controller.getExternalWorkbookNames(); // ['Book2.xlsx']
controller.removeExternalWorkbook('Book2.xlsx');
```

### Reading Editor State

Each editor keeps its UI state in zustand stores. Subscribe to the slice a
component renders so unrelated changes do not re-render it:

```tsx
import { useCoreStore, useActiveCell } from 'excel-collab';

const currentSheetId = useCoreStore((state) => state.currentSheetId);
const { row, col, rowCount, colCount } = useActiveCell((state) => state);
```

Outside React, read or update the same stores without a subscription:

```ts
import { getEditorStores } from 'excel-collab';

const stores = getEditorStores(controller);
const { sheetList } = stores.core.getState();
stores.core.setState({ ribbonTab: 'data' });
```

`useExcelStore(selector)` is the non-reactive counterpart of `useExcel` when you
only need a value inside an event handler or effect.

### Event Handling

```tsx
const unsubscribeRender = controller.on('renderChange', ({ changeSet }) => {
  // Handle changes
});

const unsubscribeRange = controller.on('rangeChange', (range) => {
  // Handle selection changes
});

// Remove listeners when no longer needed
unsubscribeRender();
unsubscribeRange();
```

`renderChange` fires once after the surrounding transaction has committed, so listeners always
read the final document state.

### Embedding

- **Several editors on one page**: every `<Excel>` owns its selection, scroll position, toasts
  and undo history. Outside React, reach an editor's UI state with
  `getEditorStores(controller)` (for example `getEditorStores(controller).core.getState()`).
- **Keyboard and clipboard**: shortcuts apply only while the user is working in the editor.
  Typing in your own inputs, `contenteditable` regions or after clicking elsewhere on the page
  is left alone.
- **Layout**: the grid follows the size of its container, not only window resizes.
- **Languages**: English ships with the bundle; other languages are loaded on demand and
  switching language no longer reloads the page.
- **Hosting the worker yourself** (for example under a strict Content Security Policy): build a
  worker from `excel-collab/worker` and pass it to `initController`.

```ts
// my-worker.ts
import { expose } from 'comlink';
import { workerMethod } from 'excel-collab/worker';
expose(workerMethod);
```

```tsx
import { ExcelEditor, StateContext, createContextStore, initController, Doc } from 'excel-collab';

const controller = initController({
  worker: new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }),
  doc: new Doc(),
});
controller.addFirstSheet();

// `StateContext` carries a zustand store, so wrap the controller with createContextStore.
const contextStore = createContextStore({ controller });

<StateContext.Provider value={contextStore}>
  <ExcelEditor />
</StateContext.Provider>;
```

When managing these objects yourself, destroy the controller, Worker, and Doc
when they are no longer needed.

## Acknowledgments

- [FormulaJS](https://github.com/formulajs/formulajs) for formula implementation
- [Yjs](https://github.com/yjs/yjs) for collaboration support
