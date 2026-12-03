import { AxisSizes } from '../axisSize';

describe('AxisSizes', () => {
  test('sums default and customized sizes over arbitrary ranges', () => {
    const sizes = AxisSizes.fromCustomItems(
      10,
      {
        s_2: { len: 30, isHide: false },
        s_5: { len: 99, isHide: true },
        other_1: { len: 500, isHide: false },
      },
      's',
    );
    expect(sizes.get(2)).toBe(30);
    expect(sizes.get(5)).toBe(0);
    expect(sizes.get(1)).toBe(10);
    expect(sizes.sum(0, 8)).toBe(6 * 10 + 30 + 0);
    expect(sizes.sum(3, 5)).toBe(20);
    expect(sizes.sum(2, 3)).toBe(30);
    expect(sizes.sum(6, 6)).toBe(0);
  });

  test('applies overrides after rebuild', () => {
    const sizes = new AxisSizes(10);
    sizes.set(1, 0);
    sizes.rebuild();
    expect(sizes.sum(0, 3)).toBe(20);
  });
});
