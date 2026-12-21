# Copilot instructions

## Project layout

- This is a Yarn 1 / Lerna monorepo. Workspaces are `packages/*` and `packages/demo/*`.
- `packages/excel-collab/src/` is the published React spreadsheet library. Its main areas include `canvas/` (rendering and workers), `component/` and `containers/` (UI), `controller/` (operations and transactions), `model/` (workbook state), `formula/` (scanner, parser, interpreter), and `i18n/`.
- `packages/demo/frontend/` is the Vite demo app. `packages/demo/backend/` hosts the Koa and Yjs collaboration server.
- `e2e/` contains Playwright browser tests; library and demo unit tests live near their source under `__tests__/`.
- `packages/excel-collab/lib/` is generated build output. Change source under `src/`, not generated files.

## Working in this codebase

- Follow the existing TypeScript and React patterns. TypeScript is strict, including unused-local and unused-parameter checks; preserve type safety rather than adding casts or weakening compiler settings.
- Use `react-aria-components` as the component library throughout `packages/excel-collab`; follow its existing usage patterns rather than introducing another component library.
- Keep workbook operations in the controller/model layers rather than duplicating business logic in UI components. Preserve transaction, undo/redo, and event behavior when changing operations.
- The editor uses Yjs for collaborative state and workers for formula computation and canvas rendering. Check the relevant lifecycle and cleanup paths when changing workers, providers, or editor mounting.
- For collaboration or persisted-document changes, keep the library and demo backend compatible. Consult `packages/excel-collab/README.md` and the protocol/model tests; protocol v4 clients and server must be upgraded together. Do not assume sheet IDs are sequential.
- Keep public API behavior and types aligned with `packages/excel-collab/README.md`. Update the English and Chinese project documentation when user-visible features or limitations change.
- Add focused tests in the nearest existing `__tests__/` directory. Add or update `e2e/` tests when behavior depends on a real browser, canvas, clipboard, or end-to-end collaboration.

## Common commands

- Install dependencies: `yarn install`
- Run unit tests: `yarn test`
- Run one test file: `yarn test path/to/test-file`
- Run browser tests: `yarn e2e`. The local shell usually has `CI=true`, which disables dev-server reuse; prefix with `CI=` (for example `CI= npx playwright test`) to reuse a running server. Each test opens its own document (`?mode=e2e#e2e-<uuid>`), so runs stay isolated from leftover backend data and from each other.
- Lint and format check: `yarn lint` and `yarn format --check`
- Build packages: `yarn build`
- Type-check: `yarn type-check`
- Check published declaration dependencies and bundles: `yarn check:dts-deps` and `yarn check:bundle`

The root `type-check` and some backend tests consume the built `excel-collab` package from `lib/`; run `yarn build` first when validating those after source changes. The CI workflow in `.github/workflows/ci.yml` is the source of truth for the full check sequence.
