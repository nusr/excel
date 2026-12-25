# Copilot instructions

## Project layout

- This is a Yarn 1 / Lerna monorepo. Workspaces are `packages/*` and `packages/demo/*`.
- `packages/excel-collab/src/` is the published React spreadsheet library. Its main areas include `canvas/` (rendering and workers), `component/` and `containers/` (UI), `controller/` (operations and transactions), `model/` (workbook state), `formula/` (scanner, parser, interpreter), and `i18n/`.
- `packages/demo/frontend/` is the Vite demo app. `packages/demo/backend/` hosts the Koa and Yjs collaboration server.
- `e2e/` contains Playwright browser tests; library and demo unit tests live near their source under `__tests__/`.
- `packages/excel-collab/lib/` is generated build output. Change source under `src/`, not generated files.

## Feature surface

Implemented and user-facing capabilities live in `README.md`, `README_zh.md` and `packages/excel-collab/README.md`. Keep this section to the map below rather than duplicating those documents.

Implemented:

- Formula engine: `LET`/`LAMBDA` scoping plus the LAMBDA helpers (`MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW`, `BYCOL`, `ISOMITTED`), dynamic array spilling (`#SPILL!`), implicit intersection `A1#`, reference intersection/union, iterative calculation, external workbook snapshots (cells, ranges, defined names and tables), `GROUPBY`/`PIVOTBY` with `HSTACK`/`VSTACK` aggregate vectors and `relative_to`, 21 dynamic array functions (`FILTER` … `TEXTAFTER`), and an Excel semantics layer in `formula/excelFunctions.ts` (scalar broadcast, implicit coercion, `DATEVALUE`/`TIMEVALUE`, wildcards, legacy aliases, `TEXT` through `numfmt`).
- Data: tables with structured references, pivot tables (Insert tab / cell context menu; row/column/value fields, grouping, calculated fields, compact layout and grand totals; stored in the document and round-tripped through native XLSX pivot cache/pivot table parts, including page and caption filters), validations, filters, conditional formats, outlines, sparklines.
- Visualization: charts including combo charts (per-series types) and polar-area charts (filled radar on export), shapes/text boxes with rich-text runs, SmartArt import placeholder. PDF export draws charts, pictures, shapes and text.
- Import/export: XLSX/XLSM/XLAM/XLTM/XLTX, named styles and workbook themes round-trip (names, per-cell links, `theme:` references inside named styles, theme colours/fonts), `vbaProject` parts preserved byte-for-byte for macro-enabled formats, protection hashes verified for legacy, SHA-1/256/384/512, MD2/MD4/MD5, RIPEMD-160 and WHIRLPOOL.
- Infrastructure: per-editor zustand stores (`core`, `activeCell`, `scroll`, `style`, `user`, `document`, `toast`, `context`), Yjs collaboration, worker-side formula evaluation and protection-hash verification.

Known gaps (do not claim support for them):

- VBA macros are never executed (preservation only, signatures not repaired); SmartArt is not editable; recalculation is single-threaded; pivot XLSX parts have not been validated in real Excel.
- PDF export rasterizes every page to a PNG, so cell text is not selectable; charts, pictures and shapes are drawn, but they are part of the raster image.

## Working in this codebase

- Follow the existing TypeScript and React patterns. TypeScript is strict, including unused-local and unused-parameter checks; preserve type safety rather than adding casts or weakening compiler settings.
- Use `react-aria-components` as the component library throughout `packages/excel-collab`; follow its existing usage patterns rather than introducing another component library.
- Keep workbook operations in the controller/model layers rather than duplicating business logic in UI components. Preserve transaction, undo/redo, and event behavior when changing operations.
- The editor uses Yjs for collaborative state and workers for formula computation and canvas rendering. Check the relevant lifecycle and cleanup paths when changing workers, providers, or editor mounting.
- For collaboration or persisted-document changes, keep the library and demo backend compatible. Consult `packages/excel-collab/README.md` and the protocol/model tests; protocol v4 clients and server must be upgraded together. Do not assume sheet IDs are sequential.
- Keep public API behavior and types aligned with `packages/excel-collab/README.md`. Update the English and Chinese project documentation when user-visible features or limitations change.
- Add focused tests in the nearest existing `__tests__/` directory. Add or update `e2e/` tests when behavior depends on a real browser, canvas, clipboard, or end-to-end collaboration.

## Verification hierarchy

The project uses seven complementary validation layers. When making changes, pick the lightest layer that covers your risk surface; for high-risk changes add multiple layers.

### 1. Unit tests (Vitest)

- Nearest `__tests__/` directory. New code that can be tested in isolation belongs here.
- Per-test document IDs via URL hash (`?mode=e2e#<uuid>`) are for e2e only; unit tests use headless controller / model directly.

### 2. Property tests (fast-check) — `*test.ts` files under `src/**/__tests__/properties/`

Generate arbitrary inputs and assert invariants. Prefer them for pure functions and algebra-style properties.

Existing property-test files to mirror when adding new ones:

| Area                    | File                                                   | What it checks                                                                            |
| ----------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| CRDT algebra            | `model/__tests__/properties/crdt-algebra.test.ts`      | Commutativity, associativity, idempotency of merge                                        |
| Controller contract     | `model/__tests__/properties/contract.test.ts`          | Pre/post-conditions of Controller operations                                              |
| Collaboration model     | `model/__tests__/properties/collaboration.test.ts`     | Multi-replica convergence under lossy network                                             |
| Formula roundtrip       | `formula/__tests__/properties/roundtrip.test.ts`       | Parse → serialize → re-parse equivalence                                                  |
| Formula evaluation      | `formula/__tests__/properties/evaluation.test.ts`      | Evaluation matches JS reference result                                                    |
| Formula number-format   | `formula/__tests__/properties/number-format.test.ts`   | Number-format parse/format invariants                                                     |
| Paste pipeline          | `util/__tests__/properties/paste.test.ts`              | `normalizePasteMode` closure, `transposeGrid` identity, `applyPasteOperation` type safety |
| Fill series             | `util/__tests__/properties/fill.test.ts`               | Monotonic step output, trend-fit contracts, FILL_LISTS integrity                          |
| Controller transactions | `controller/__tests__/properties/transactions.test.ts` | Undo/redo inverse algebra, batch-transaction single-step undo                             |
| Tables                  | `model/__tests__/properties/tables-roundtrip.test.ts`  | Creation / non-overlap / JSON presence                                                    |

Property-test conventions:

- Use `initHeadlessController()` for controller-level tests, `new Model(getMockHooks())` for model-level tests — never new Doc.
- Prefer `fc.property(arb, (v) => { expect(invariant(v)).toBe(true); })` over `it('equals ...')` — the point is the invariant, not the counterexample.
- Run with `{ numRuns: 100 }` or `{ numRuns: 200 }`; 50 is fine for cheap predicates.
- Always catch `TypeError` / `RangeError` in fuzzing and re-throw; ordinary `Error` is expected.

### 3. Fuzz tests (mutation of valid inputs + random byte garbage) — `*fuzz.test.ts` files

Target parser-like or I/O boundaries. The contract is: **never crash** on untrusted input.

Existing fuzz files:

| File                                                      | Target                                              | Mutation strategy                                                                          |
| --------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `formula/__tests__/properties/formula-fuzz.test.ts`       | Formula scanner/parser                              | Seed formulas → AST mutation (truncate, append, swap sub-expressions) + random ASCII bytes |
| `formula/__tests__/properties/number-format-fuzz.test.ts` | `numfmt` format/tokenize                            | 17 known patterns × 100 mutations × 500 random byte strings                                |
| `formula/__tests__/properties/cycle-fuzz.test.ts`         | Formula dependency graph                            | 2..6 node random cycles, self-references, non-cyclic long chains                           |
| `util/__tests__/properties/paste-fuzz.test.ts`            | `parseClipboardSnapshot` / `placeClipboardSnapshot` | 25 snapshot mutations (bounds, type, depth) + 300 random generated snapshots               |

When adding fuzz:

- Start with `const SEEDS: TargetType[] = [...]` covering the happy paths.
- Implement `mutate(input): unknown` producing 15–25 structurally broken variants (wrong types, out-of-bounds, nulls, oversize strings, missing fields, …).
- Never leave an uncaught `TypeError` / `RangeError`.

### 4. Monte Carlo simulation

- `model/__tests__/properties/monte-carlo.test.ts` — Lamport LWW register under lossy network (drop, duplicate, reorder).
- Two-phase write → settle (gossip only, no new writes) to ensure final propagation before convergence check.
- **Do not short-circuit the settle phase** — that is where convergence actually happens.

### 5. Golden tests (byte-stability)

- `containers/Excel/__tests__/properties/golden.test.ts` — CSV byte-equality, XLSX ZIP file-list and key XML stability.
- `containers/Excel/__tests__/properties/theme-golden.test.ts` — Theme/named-style API stability.
- Guard against non-determinism (UUID timestamps, map iteration order) silently changing output.

### 6. Performance budgets

- `model/__tests__/performance.perf.ts` — run via `yarn test:perf`.
- Budgets currently: writing 2000 cells < 30s; serialize + restore 2000 cells < 30s each; sort 500×4 < 60s; 1000 concurrent CRDT updates < 15s; 100×100 copy-paste < 30s; formula recalc < 500ms; batch 100 writes < 20s.
- Add a budget whenever you add a hot path or data-structure change.

### 7. E2E browser tests (Playwright) — `e2e/*.test.ts`

- 21 files covering canvas visuals, accessibility (`axe-core`), context-menu paths, copy-paste across scenarios, formula reference colored outlines, collaboration flows, pivot tables (dialog, grouping, calculated fields, XLSX round-trip), dynamic arrays (`SEQUENCE` / `A1#` / `DROP` / `#CALC!`, `GROUPBY` / `PIVOTBY`), and shape rich-text editing with XLSX round-trip.
- **Isolation contract**: every test opens `?mode=e2e#e2e-<uuid>` (generated per test, not per run). `mode=e2e` disables template data write. **Do not** share a fixed-guid workbook across tests — prior runs' leftover CSV/float content causes flaky failures.
- Use `CI=` to reuse a running dev server; otherwise CI runs its own.

### Formal specs (TLA+) — `formal/*.tla`

- `Collaboration.tla` — bounded model check of LWW register convergence.
- `Reconnect.tla` — client reconnect recovery.
- `WorkbookTransactions.tla` (new, see 2026-12-22) — undo/redo algebra and redo-stack clearing.
- `ProtectionInvariants.tla` (new, see 2026-12-22) — sheet protection invariants (cell values unchanged when protected).
- Run with `yarn check:formal`. Requires `tla2tools.jar` on PATH.

### Build / lint / type-check / supply-chain

- `yarn lint` — oxlint strict (unused-local, unused-parameter, no-any by default).
- `yarn format --check` — oxfmt.
- `yarn type-check` — tsc strict across all packages.
- `yarn check:bundle` — UMD/ES bundles must not reference Node-only globals (`process`, `Buffer`, `fs`); DEBUG must be defined as `undefined` in `<script>` environments.
- `yarn check:dts-deps` — published `.d.ts` files must not reference devDependencies.
- `yarn check:supply-chain` — dependency audit.

### Choosing which layers to add

| Risk surface                   | Recommended additions                                                     |
| ------------------------------ | ------------------------------------------------------------------------- |
| Pure function / algebra        | Property test (`*test.ts`)                                                |
| Parser / untrusted input       | Fuzz test (`*fuzz.test.ts`)                                               |
| CRDT / protocol change         | Monte Carlo + formal spec + e2e                                           |
| Import / export                | Golden test + property roundtrip                                          |
| Canvas rendering               | Visual e2e                                                                |
| Hot path (writing > 100 cells) | Perf budget + property test                                               |
| Undo/redo / transaction        | Property test + simplify test scenarios that depend on worksheet geometry |

## Common commands

- Install dependencies: `yarn install`
- Run unit tests: `yarn test`
- Run one test file: `yarn test path/to/test-file`
- Run property/fuzz tests only: `yarn test packages/excel-collab/src/**/__tests__/properties/`
- Run browser tests: `yarn e2e`. The local shell usually has `CI=true`, which disables dev-server reuse; prefix with `CI=` (for example `CI= npx playwright test`) to reuse a running server. Each test opens its own document (`?mode=e2e#e2e-<uuid>`), so runs stay isolated from leftover backend data and from each other.
- Run Perf budgets: `yarn test:perf` (single thread, `vmThreads` pool, 120s timeout)
- Run formal specs: `yarn check:formal` (requires `tla2tools.jar`)
- Lint and format check: `yarn lint` and `yarn format --check`
- Build packages: `yarn build`
- Type-check: `yarn type-check`
- Check published declaration dependencies and bundles: `yarn check:dts-deps` and `yarn check:bundle`

The root `type-check` and some backend tests consume the built `excel-collab` package from `lib/`; run `yarn build` first when validating those after source changes. The CI workflow in `.github/workflows/ci.yml` is the source of truth for the full check sequence.
