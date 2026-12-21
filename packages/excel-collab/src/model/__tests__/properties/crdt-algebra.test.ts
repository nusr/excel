import * as fc from 'fast-check';
import { applyUpdate, encodeStateAsUpdate, type Doc } from 'yjs';
import { Model } from '../../Model';
import { getMockHooks } from '../util';
import type { IRange, ResultType } from '../../../types';

const PEER_COUNT = 3;
const GRID_SIZE = 4;

interface Peer {
  doc: Doc;
  model: Model;
}

interface Fixture {
  peers: Peer[];
  sheetId: string;
  seed: Uint8Array;
}

function createFixture(): Fixture {
  const seedHooks = getMockHooks();
  const seedModel = new Model(seedHooks);
  seedModel.addSheet();
  const seed = encodeStateAsUpdate(seedHooks.doc);
  const peers: Peer[] = [{ doc: seedHooks.doc, model: seedModel }];
  for (let index = 1; index < PEER_COUNT; index++) {
    const hooks = getMockHooks();
    applyUpdate(hooks.doc, seed);
    peers.push({ doc: hooks.doc, model: new Model(hooks) });
  }
  return { peers, sheetId: seedModel.getCurrentSheetId(), seed };
}

function range(fixture: Fixture, row: number, col: number): IRange {
  return { row, col, rowCount: 1, colCount: 1, sheetId: fixture.sheetId };
}

function write(fixture: Fixture, peer: number, row: number, col: number, value: ResultType) {
  fixture.peers[peer].model.setCellValue(value, range(fixture, row, col));
}

/** Replays the seed document plus `updates` into a fresh replica and returns its snapshot. */
function replay(seed: Uint8Array, updates: Uint8Array[]): unknown {
  const hooks = getMockHooks();
  applyUpdate(hooks.doc, seed);
  for (const update of updates) applyUpdate(hooks.doc, update);
  return new Model(hooks).toJSON();
}

const valueArb = fc.oneof(
  fc.integer({ min: -100, max: 100 }),
  fc.constantFrom<ResultType>('alpha', 'beta', 'gamma'),
);

const cellArb = fc.record({
  row: fc.integer({ min: 0, max: GRID_SIZE - 1 }),
  col: fc.integer({ min: 0, max: GRID_SIZE - 1 }),
});

const editArb = fc.record({
  peer: fc.integer({ min: 0, max: PEER_COUNT - 1 }),
  cell: cellArb,
  value: valueArb,
});

describe('CRDT algebraic properties', () => {
  test('applying the same update twice equals applying it once (idempotence)', async () => {
    await fc.assert(
      fc.property(fc.array(editArb, { maxLength: 12 }), (edits) => {
        const fixture = createFixture();
        for (const edit of edits) {
          write(fixture, edit.peer, edit.cell.row, edit.cell.col, edit.value);
        }
        const updates = fixture.peers.map((peer) => encodeStateAsUpdate(peer.doc));
        const once = replay(fixture.seed, updates);
        const twice = replay(fixture.seed, [...updates, ...updates]);
        expect(twice).toEqual(once);
      }),
      { numRuns: 25 },
    );
  });

  test('delivery order does not change the converged document', async () => {
    await fc.assert(
      fc.property(
        fc.array(editArb, { maxLength: 12 }),
        fc.shuffledSubarray(
          Array.from({ length: PEER_COUNT }, (_, index) => index),
          {
            minLength: PEER_COUNT,
            maxLength: PEER_COUNT,
          },
        ),
        (edits, order) => {
          const fixture = createFixture();
          for (const edit of edits) {
            write(fixture, edit.peer, edit.cell.row, edit.cell.col, edit.value);
          }
          const updates = fixture.peers.map((peer) => encodeStateAsUpdate(peer.doc));
          const baseline = replay(fixture.seed, updates);
          const shuffled = replay(
            fixture.seed,
            order.map((index) => updates[index]),
          );
          expect(shuffled).toEqual(baseline);
        },
      ),
      { numRuns: 25 },
    );
  });

  test('offline edits replay to the same state after reconnecting', async () => {
    await fc.assert(
      fc.property(fc.array(editArb, { maxLength: 16 }), (edits) => {
        const fixture = createFixture();
        const offline = PEER_COUNT - 1;
        // The last peer is disconnected: it edits its own replica only.
        for (const edit of edits) {
          write(fixture, edit.peer, edit.cell.row, edit.cell.col, edit.value);
        }
        const online = fixture.peers
          .filter((_, index) => index !== offline)
          .map((peer) => encodeStateAsUpdate(peer.doc));
        const offlineUpdate = encodeStateAsUpdate(fixture.peers[offline].doc);
        const replayed = replay(fixture.seed, [...online, offlineUpdate]);
        // A replica that receives the offline update last converges to the same document.
        const reconnect = getMockHooks();
        applyUpdate(reconnect.doc, fixture.seed);
        for (const update of online) applyUpdate(reconnect.doc, update);
        applyUpdate(reconnect.doc, offlineUpdate);
        expect(new Model(reconnect).toJSON()).toEqual(replayed);
      }),
      { numRuns: 25 },
    );
  });

  test('undo and redo are inverses inside one transaction', async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(cellArb, {
          maxLength: 8,
          selector: (cell) => `${cell.row}_${cell.col}`,
        }),
        fc.array(valueArb, { minLength: 8, maxLength: 8 }),
        (cells, values) => {
          const fixture = createFixture();
          const model = fixture.peers[0].model;
          model.transaction(() => {
            cells.forEach((cell, index) => {
              model.setCellValue(values[index], range(fixture, cell.row, cell.col));
            });
          });
          cells.forEach((cell, index) => {
            expect(model.getCell(range(fixture, cell.row, cell.col))?.value).toEqual(values[index]);
          });
          model.undo();
          cells.forEach((cell) => {
            expect(model.getCell(range(fixture, cell.row, cell.col))?.value ?? '').toBe('');
          });
          model.redo();
          cells.forEach((cell, index) => {
            expect(model.getCell(range(fixture, cell.row, cell.col))?.value).toEqual(values[index]);
          });
        },
      ),
      { numRuns: 20 },
    );
  });
});
