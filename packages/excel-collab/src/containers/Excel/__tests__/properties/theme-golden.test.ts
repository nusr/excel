import { initHeadlessController } from '../../../../controller/headless';

// ---------------------------------------------------------------------------
// 主题 / 命名样式的 Golden Test
//
// 简化版本：验证主题和样式 API 的基本可用性
// ---------------------------------------------------------------------------

describe('theme golden test', () => {
  test('setWorkbookTheme 不 crash 且名称被保留', () => {
    const c = initHeadlessController();
    c.addSheet();

    c.setWorkbookTheme({
      name: 'Custom',
      colors: { accent1: '#123456' },
      fonts: { major: 'Arial', minor: 'Arial' },
    });

    const theme = c.getWorkbookTheme();
    expect(theme).toBeDefined();
    expect(theme?.name).toBe('Custom');
  });

  test('setNamedStyle + applyNamedStyle 组合工作正常', () => {
    const c = initHeadlessController();
    c.addSheet();
    const sheetId = c.getCurrentSheetId();

    c.setNamedStyle({ name: 'MyStyle', style: { fontSize: 16 } });

    // applyNamedStyle 应该执行成功（不抛出）
    expect(() =>
      c.applyNamedStyle('MyStyle', { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 }),
    ).not.toThrow();

    // 样式被记录在命名样式列表中
    const styles = c.getNamedStyles();
    const found = styles.find((s) => s.name === 'MyStyle');
    expect(found).toBeDefined();
    expect(found?.style?.fontSize).toBe(16);
  });

  test('getNamedStyles 返回已注册的样式列表', () => {
    const c = initHeadlessController();
    c.addSheet();

    c.setNamedStyle({ name: 'Title', style: { isBold: true } });
    c.setNamedStyle({ name: 'Body', style: { fontSize: 12 } });

    const styles = c.getNamedStyles();
    expect(styles.length).toBeGreaterThanOrEqual(2);
    expect(styles.find((s) => s.name === 'Title')).toBeDefined();
    expect(styles.find((s) => s.name === 'Body')).toBeDefined();
  });
});
