import { expectFormula } from './util';

describe('array.test.ts', () => {
  describe('invalid', () => {
    test('{1,2,3]', () => {
      expectFormula('{1,2,3]', ['#NAME?']);
    });
    test('{,,}', () => {
      expectFormula('{,,}', ['#VALUE!']);
    });
  });
  describe('number', () => {
    test('{1,2,3}', () => {
      expectFormula('{1,2,3}', [1, 2, 3]);
    });
    test('broadcasts scalars across array arithmetic', () => {
      expectFormula('{1,2,3}*2', [2, 4, 6]);
      expectFormula('{1,2}+{3,4}', [4, 6]);
      expectFormula('{1,2}>1', [false, true]);
      expectFormula('{"a","b"}&"!"', ['a!', 'b!']);
      expectFormula('SUM({1,2,3}*2)', [12]);
      expectFormula('SUM(-{1,2,3})', [-6]);
      expectFormula('{1,2;3,4}+10', [11, 12, 13, 14]);
    });
    test('rejects array operands with incompatible dimensions', () => {
      expectFormula('{1,2}+{3,4,5}', ['#VALUE!']);
    });
  });
  describe('string', () => {
    test('{"test","a"}', () => {
      expectFormula('{"test","a"}', ['test', 'a']);
    });
  });
  describe('bool', () => {
    test('{TRUE, FALSE}', () => {
      expectFormula('{TRUE, FALSE}', [true, false]);
    });
  });
  describe('string + number', () => {
    test('{"test",1}', () => {
      expectFormula('{"test",1}', ['test', 1]);
    });
  });
});
