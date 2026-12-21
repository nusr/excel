import { CellDataMapImpl, parseFormula } from '../../eval';
import { expectFormula } from './util';

describe('parseFormula variable', () => {
  it('should evaluate default variables', () => {
    expectFormula('TRUE', [true]);
    expectFormula('FALSE', [false]);
  });
  it('not found', () => {
    expectFormula('foo', ['#REF!']);
  });
  it('should evaluate custom variables', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [['222']]);
    cellDataMap.setDefinedName('foo', {
      row: 0,
      col: 0,
      sheetId: '',
      colCount: 1,
      rowCount: 1,
    });

    expectFormula('foo', ['222'], undefined, cellDataMap);
  });
  test('nested formula', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [
      ['1', '2', '=A1', '=B1'],
    ]);

    expectFormula('=SUM(C1,D1)', [3], undefined, cellDataMap);
  });
});

describe('parseFormula LET', () => {
  const coord = { row: 0, col: 0, sheetId: '' };
  const evaluate = (formula: string, cellDataMap = new CellDataMapImpl()) =>
    parseFormula(formula, coord, cellDataMap);

  it('binds a name and evaluates the calculation', () => {
    expectFormula('LET(x,5,x*2)', [10]);
    expectFormula('LET(text,"a","b"&text)', ['ba']);
  });

  it('resolves bound names case-insensitively', () => {
    expectFormula('LET(total,2,TOTAL*3)', [6]);
    expectFormula('LET(a,1,A+1)', [2]);
  });

  it('binds names in order so later names can use earlier ones', () => {
    expectFormula('LET(a,1,b,a+1,a+b)', [3]);
  });

  it('supports nested LET with inner scopes restored afterwards', () => {
    expectFormula('LET(a,1,LET(a,2,a)+a)', [3]);
    expectFormula('LET(a,1,LET(b,a+1,b)+a)', [3]);
  });

  it('accepts ranges and arrays bound to a name', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 2, sheetId: '' }, [['1', '2']]);
    expectFormula('LET(r,A1:B1,SUM(r))', [3], undefined, cellDataMap);
    expectFormula('LET(a,{1;2;3},SUM(a))', [6]);
  });

  it('spills array results computed from bound names', () => {
    expect(evaluate('LET(a,SEQUENCE(3),a*2)').array).toEqual([[2], [4], [6]]);
  });

  it('shadows defined names inside the LET scope', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [['222']]);
    cellDataMap.setDefinedName('foo', { row: 0, col: 0, sheetId: '', colCount: 1, rowCount: 1 });
    expectFormula('foo+1', [223], undefined, cellDataMap);
    expectFormula('LET(foo,1,foo+1)', [2], undefined, cellDataMap);
  });

  it('rejects invalid arguments', () => {
    expectFormula('LET(x,1)', ['#VALUE!']);
    expectFormula('LET(x,1,2,3,4)', ['#VALUE!']);
    expectFormula('LET(x,1,x,2,x)', ['#VALUE!']);
    expectFormula('LET(1,2,3)', ['#VALUE!']);
    expectFormula('LET(A1,1,2)', ['#NAME?']);
  });
});

describe('parseFormula LAMBDA', () => {
  const coord = { row: 0, col: 0, sheetId: '' };
  const evaluate = (formula: string, cellDataMap = new CellDataMapImpl()) =>
    parseFormula(formula, coord, cellDataMap);

  it('calls a lambda expression directly', () => {
    expectFormula('LAMBDA(x,x*2)(3)', [6]);
    expectFormula('LAMBDA(x,y,x+y)(1,2)', [3]);
    expectFormula('(LAMBDA(x,x+1))(2)', [3]);
  });

  it('calls a lambda bound by LET', () => {
    expectFormula('LET(f,LAMBDA(x,x+1),f(2))', [3]);
    expectFormula('LET(add,LAMBDA(a,b,a+b),add(1,2))', [3]);
  });

  it('keeps the scope captured when the lambda was created', () => {
    expectFormula('LET(a,10,LAMBDA(x,x+a))(5)', [15]);
    expectFormula('LET(a,1,LET(f,LAMBDA(x,x+a),f(2)))', [3]);
  });

  it('supports nested lambdas and shadowed parameters', () => {
    expectFormula('LAMBDA(x,LAMBDA(y,x*y))(2)(3)', [6]);
    expectFormula('LET(x,5,LAMBDA(x,x+1)(1))', [2]);
  });

  it('spills arrays computed by the lambda body', () => {
    expect(evaluate('LET(double,LAMBDA(v,v*2),double(SEQUENCE(3)))').array).toEqual([
      [2],
      [4],
      [6],
    ]);
  });

  it('can use cell references inside the body', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[10]]);
    expectFormula('LET(f,LAMBDA(x,x*A1),f(2))', [20], undefined, cellDataMap);
  });

  it('rejects invalid lambdas and calls', () => {
    expectFormula('LAMBDA(x,x)(1,2)', ['#VALUE!']);
    expectFormula('LAMBDA(x,x,x)(1)', ['#VALUE!']);
    expectFormula('LAMBDA(1,2)(3)', ['#VALUE!']);
    expectFormula('LAMBDA(x,x)', ['#VALUE!']);
    expectFormula('LET(f,1,f(2))', ['#NAME?']);
  });
});
