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

  test('finds the entry containing an offset like a linear scan would', () => {
    const sizes = new AxisSizes(10);
    sizes.set(1, 0);
    sizes.set(2, 0);
    sizes.set(4, 35);
    sizes.rebuild();
    const count = 8;
    const linear = (offset: number) => {
      let index = 0;
      let rest = offset;
      while (rest > 0 && index < count - 1 && sizes.get(index) <= rest) {
        rest -= sizes.get(index);
        index++;
      }
      return index;
    };
    for (let offset = -5; offset <= 120; offset++) {
      expect(sizes.indexAt(offset, count)).toBe(linear(offset));
    }
  });

  test('applies overrides after rebuild', () => {
    const sizes = new AxisSizes(10);
    sizes.set(1, 0);
    sizes.rebuild();
    expect(sizes.sum(0, 3)).toBe(20);
  });
});
