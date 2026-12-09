import { createCanvas } from 'canvas';
import { drawSparkline } from '../util';
import { setDpr } from '../../util';

describe('drawSparkline', () => {
  beforeEach(() => setDpr(1));
  afterEach(() => setDpr(2));

  test.each([
    ['line', [1, 3, 2]],
    ['column', [1, 3, 2]],
    ['winLoss', [1, 0, -1]],
  ] as const)('draws %s sparklines', (type, values) => {
    const canvas = createCanvas(120, 30);
    const ctx = canvas.getContext('2d');
    const fill = vi.spyOn(ctx, 'fillRect');
    const stroke = vi.spyOn(ctx, 'stroke');

    drawSparkline(
      ctx as unknown as CanvasRenderingContext2D,
      { left: 0, top: 0, width: 120, height: 30 },
      {
        type,
        source: { row: 0, col: 0, rowCount: 1, colCount: values.length, sheetId: 'sheet' },
        markers: true,
      },
      [...values],
    );

    if (type === 'line') expect(stroke).toHaveBeenCalled();
    else expect(fill).toHaveBeenCalled();
  });

  test('does not draw empty source ranges', () => {
    const canvas = createCanvas(120, 30);
    const fill = vi.spyOn(canvas.getContext('2d'), 'fillRect');
    drawSparkline(
      canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
      { left: 0, top: 0, width: 120, height: 30 },
      {
        type: 'line',
        source: { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: 'sheet' },
      },
      [],
    );
    expect(fill).not.toHaveBeenCalled();
  });
});
