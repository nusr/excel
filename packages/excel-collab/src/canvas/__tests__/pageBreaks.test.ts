import {
  getPageBreakIndices,
  paginatePageColumns,
  paginatePageRows,
  paginateRows,
} from '../pageBreaks';

describe('page break pagination', () => {
  test('paginates rows with oversized items and empty input', () => {
    expect(paginateRows([10, 20, 30], 25)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(paginateRows([], 25)).toEqual([[0, 1]]);
  });

  test('paginates repeated and non-repeated rows', () => {
    expect(paginatePageRows([10, 20, 10, 10], 40, { start: 0, end: 0 })).toEqual([
      [0, 1, 2],
      [0, 3],
    ]);
    expect(paginatePageRows([], 40)).toEqual([[0]]);
  });

  test('paginates columns', () => {
    expect(paginatePageColumns([10, 20, 30], 25)).toEqual([[0], [1], [2]]);
  });

  test('calculates break indices for portrait and landscape setups', () => {
    expect(
      getPageBreakIndices(
        [10, 10, 10],
        [10, 10],
        {
          paperSize: 9,
          orientation: 'portrait',
          fitToWidth: 1,
          fitToHeight: 0,
        },
        { start: 0, end: 0 },
      ),
    ).toBeDefined();
    expect(
      getPageBreakIndices([10], [10, 10], {
        paperSize: 9,
        orientation: 'landscape',
        fitToWidth: 1,
        fitToHeight: 1,
      }),
    ).toBeDefined();
  });

  test('rejects unknown sizes, invalid orientations and invalid margins', () => {
    expect(getPageBreakIndices([10], [10], { paperSize: 999 })).toBeUndefined();
    expect(
      getPageBreakIndices([10], [10], { orientation: 'diagonal' as 'portrait' }),
    ).toBeUndefined();
    expect(
      getPageBreakIndices([10], [10], {
        margins: { top: -1, bottom: 0.5, left: 0.5, right: 0.5, header: 0.3, footer: 0.3 },
      }),
    ).toBeUndefined();
  });

  test('rejects invalid scale and fit values', () => {
    expect(getPageBreakIndices([10], [10], { scale: 0 })).toBeUndefined();
    expect(getPageBreakIndices([10], [10], { fitToWidth: -1 })).toBeUndefined();
    expect(getPageBreakIndices([10], [10], { fitToHeight: 1.5 })).toBeUndefined();
  });
});
