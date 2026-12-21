/**
 * Mutation testing — instrument production source files and verify that
 * the test suite detects each injected mutant.
 *
 * 默认 scope: formula 引擎全部顶层源文件 (src/formula/*.ts, 共 13 个)
 *
 * 设计说明：
 *   - inPlace: true  必须开启。Stryker 10 的 TSConfigPreprocessor 调了
 *     ts.parseConfigFileTextToJson，该 API 在 TypeScript 7 被移除。
 *     inPlace 跳过 sandboxed tsconfig preprocessor。
 *   - hooks 顶层配置在 Stryker 10 不生效（会 WARN 静默忽略），
 *     git restore 清理逻辑挪到 package.json 的 bash 包装脚本里。
 */

export default {
  testRunner: 'vitest',
  vitest: { configFile: 'packages/excel-collab/vitest.stryker.config.mts' },
  mutate: [
    'packages/excel-collab/src/formula/*.ts',
    '!packages/excel-collab/src/formula/__tests__/**',
    '!packages/excel-collab/src/formula/**/*.test.ts',
    '!packages/excel-collab/src/formula/index.ts',
  ],
  reporters: ['clear-text', 'progress', 'html'],
  coverageAnalysis: 'perTest',
  inPlace: true,
  disableTypeChecks: false,
  concurrency: 2,
  timeoutMS: 30_000,
  thresholds: { high: 80, low: 60, break: null },
};
