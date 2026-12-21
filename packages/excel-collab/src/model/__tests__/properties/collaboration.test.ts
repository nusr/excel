import * as fc from 'fast-check';
import { applyUpdate, encodeStateAsUpdate, type Doc } from 'yjs';
import { Model } from '../../Model';
import { getMockHooks } from '../util';
import type { IRange, ResultType } from '../../../types';

const PEER_COUNT = 3;
const GRID_SIZE = 3;

interface Peer {
  doc: Doc;
  model: Model;
}

interface CellModel {
  values: Set<ResultType>;
  styles: Map<string, Set<boolean | number>>;
}

class RealSystem {
  readonly peers: Peer[] = [];
  readonly sheetId: string;

  constructor() {
    const seedHooks = getMockHooks();
    const seed = new Model(seedHooks);
    seed.addSheet();
    this.sheetId = seed.getCurrentSheetId();
    this.peers.push({ doc: seedHooks.doc, model: seed });
    const snapshot = encodeStateAsUpdate(seedHooks.doc);
    for (let index = 1; index < PEER_COUNT; index++) {
      const hooks = getMockHooks();
      applyUpdate(hooks.doc, snapshot);
      this.peers.push({ doc: hooks.doc, model: new Model(hooks) });
    }
  }

  range(row: number, col: number): IRange {
    return { row, col, rowCount: 1, colCount: 1, sheetId: this.sheetId };
  }

  /** Delivers every replica state to every other replica until no further change is possible. */
  syncAll(): void {
    for (let round = 0; round < 2; round++) {
      for (const source of this.peers) {
        const update = encodeStateAsUpdate(source.doc);
        for (const target of this.peers) {
          if (target !== source) applyUpdate(target.doc, update);
        }
      }
    }
  }
}

class SharedModel {
  readonly cells = new Map<string, CellModel>();
  cell(row: number, col: number): CellModel {
    const key = `${row}_${col}`;
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { values: new Set(), styles: new Map() };
      this.cells.set(key, cell);
    }
    return cell;
  }
}

const cellArb = fc.record({
  row: fc.integer({ min: 0, max: GRID_SIZE - 1 }),
  col: fc.integer({ min: 0, max: GRID_SIZE - 1 }),
});

const valueArb = fc.oneof(
  fc.integer({ min: -100, max: 100 }),
  fc.constantFrom<ResultType>('alpha', 'beta'),
);

const styleArb = fc.oneof(
  fc.record({ key: fc.constant('isBold'), value: fc.boolean() }),
  fc.record({ key: fc.constant('isItalic'), value: fc.boolean() }),
  fc.record({ key: fc.constant('fontSize'), value: fc.integer({ min: 8, max: 32 }) }),
);

class WriteValue implements fc.Command<SharedModel, RealSystem> {
  constructor(
    private readonly peer: number,
    private readonly row: number,
    private readonly col: number,
    private readonly value: ResultType,
    private readonly syncBefore: boolean,
  ) {}

  check(): boolean {
    return true;
  }

  run(model: SharedModel, real: RealSystem): void {
    if (this.syncBefore) real.syncAll();
    const range = real.range(this.row, this.col);
    real.peers[this.peer].model.setCellValue(this.value, range);
    model.cell(this.row, this.col).values.add(this.value);
  }

  toString(): string {
    return `WriteValue(peer=${this.peer}, ${this.row},${this.col}, ${String(this.value)}, sync=${this.syncBefore})`;
  }
}

class WriteStyle implements fc.Command<SharedModel, RealSystem> {
  constructor(
    private readonly peer: number,
    private readonly row: number,
    private readonly col: number,
    private readonly key: string,
    private readonly value: boolean | number,
    private readonly syncBefore: boolean,
  ) {}

  check(): boolean {
    return true;
  }

  run(model: SharedModel, real: RealSystem): void {
    if (this.syncBefore) real.syncAll();
    real.peers[this.peer].model.updateCellStyle(
      { [this.key]: this.value },
      real.range(this.row, this.col),
    );
    const cell = model.cell(this.row, this.col);
    let candidates = cell.styles.get(this.key);
    if (!candidates) {
      candidates = new Set();
      cell.styles.set(this.key, candidates);
    }
    candidates.add(this.value);
  }

  toString(): string {
    return `WriteStyle(peer=${this.peer}, ${this.row},${this.col}, ${this.key}=${String(this.value)}, sync=${this.syncBefore})`;
  }
}

class Sync implements fc.Command<SharedModel, RealSystem> {
  constructor(
    private readonly from: number,
    private readonly to: number,
  ) {}

  check(): boolean {
    return this.from !== this.to;
  }

  run(_model: SharedModel, real: RealSystem): void {
    applyUpdate(real.peers[this.to].doc, encodeStateAsUpdate(real.peers[this.from].doc));
  }

  toString(): string {
    return `Sync(${this.from} -> ${this.to})`;
  }
}

const commandArbs: fc.Arbitrary<fc.Command<SharedModel, RealSystem>>[] = [
  fc
    .tuple(fc.integer({ min: 0, max: PEER_COUNT - 1 }), cellArb, valueArb, fc.boolean())
    .map(
      ([peer, cell, value, syncBefore]) =>
        new WriteValue(peer, cell.row, cell.col, value, syncBefore),
    ),
  fc
    .tuple(fc.integer({ min: 0, max: PEER_COUNT - 1 }), cellArb, styleArb, fc.boolean())
    .map(
      ([peer, cell, style, syncBefore]) =>
        new WriteStyle(peer, cell.row, cell.col, style.key, style.value, syncBefore),
    ),
  fc
    .tuple(fc.integer({ min: 0, max: PEER_COUNT - 1 }), fc.integer({ min: 0, max: PEER_COUNT - 1 }))
    .map(([from, to]) => new Sync(from, to)),
];

describe('collaboration convergence model checking', () => {
  test('replicas converge and keep only values that were written', () => {
    fc.assert(
      fc.property(fc.commands(commandArbs, { maxCommands: 12 }), (commands) => {
        const real = new RealSystem();
        const model = new SharedModel();
        fc.modelRun(() => ({ model, real }), commands);
        real.syncAll();

        const snapshot = real.peers[0].model.toJSON();
        for (const peer of real.peers.slice(1)) {
          expect(peer.model.toJSON()).toEqual(snapshot);
        }

        for (const [key, expected] of model.cells) {
          const [row, col] = key.split('_').map(Number);
          for (const peer of real.peers) {
            const cell = peer.model.getCell(real.range(row, col));
            if (expected.values.size > 0) {
              expect(Array.from(expected.values)).toContain(cell?.value);
            }
            for (const [styleKey, candidates] of expected.styles) {
              expect(Array.from(candidates)).toContain(
                (cell as Record<string, unknown> | undefined)?.[styleKey],
              );
            }
          }
        }
      }),
      { numRuns: 40 },
    );
  }, 30_000);
});
