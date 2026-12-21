import { Model } from '../../Model';
import { getMockHooks } from '../util';
import type { IRange, ResultType } from '../../../types';

// ---------------------------------------------------------------------------
// 独立 CRDT 蒙特卡洛仿真（脱离 Yjs 的纯数学模型）
//
// 模拟 Lamport LWW register 在有损网络下的收敛行为。每一轮：
//   - 某个 replica 对某个 cell 执行写（递增自身时钟）
//   - 或广播自己的本地 state 到其他 replica
//   - 广播可能被丢弃、被重复、或乱序到达
// 跑完 `rounds` 轮后检查所有 replica 是否在所有 cell 上达成一致。
// ---------------------------------------------------------------------------

type Stamp = [number, number]; // [counter, replicaId]
interface Register {
  stamp: Stamp;
  value: number;
}

class Replica {
  readonly state: Map<string, Register> = new Map();

  constructor(
    readonly id: number,
    cells: string[],
  ) {
    for (const cell of cells) {
      this.state.set(cell, { stamp: [0, this.id], value: 0 });
    }
  }

  write(cell: string, value: number) {
    const current = this.state.get(cell)!;
    const newStamp: Stamp = [current.stamp[0] + 1, this.id];
    this.state.set(cell, { stamp: newStamp, value });
  }

  merge(other: Map<string, Register>) {
    for (const [cell, incoming] of other) {
      const current = this.state.get(cell)!;
      if (incoming.stamp[0] > current.stamp[0]) this.state.set(cell, incoming);
      else if (incoming.stamp[0] === current.stamp[0] && incoming.stamp[1] > current.stamp[1]) {
        this.state.set(cell, incoming);
      }
    }
  }

  snapshot() {
    return new Map(this.state);
  }
}

function runSimulation(
  replicaCount: number,
  cellCount: number,
  writeRounds: number,
  settleRounds: number,
  dropProb: number,
  dupProb: number,
): { converged: boolean; rounds: number; disagreementRate: number } {
  const cells = Array.from({ length: cellCount }, (_, i) => `c${i}`);
  const replicas = Array.from({ length: replicaCount }, (_, id) => new Replica(id, cells));

  // 活跃写入阶段：每轮一次写操作 + gossip
  for (let round = 0; round < writeRounds; round++) {
    const writer = Math.floor(Math.random() * replicaCount);
    const cell = cells[Math.floor(Math.random() * cellCount)];
    const value = Math.floor(Math.random() * 100);
    replicas[writer].write(cell, value);

    for (let sender = 0; sender < replicaCount; sender++) {
      const packet = replicas[sender].snapshot();
      for (let target = 0; target < replicaCount; target++) {
        if (target === sender) continue;
        if (Math.random() < dropProb) continue;
        replicas[target].merge(packet);
        if (Math.random() < dupProb) replicas[target].merge(packet);
      }
    }
  }

  // 静默收敛阶段：不再写，只 gossip，让所有最终状态传播到所有 replica
  for (let round = 0; round < settleRounds; round++) {
    for (let sender = 0; sender < replicaCount; sender++) {
      const packet = replicas[sender].snapshot();
      for (let target = 0; target < replicaCount; target++) {
        if (target === sender) continue;
        if (Math.random() < dropProb) continue;
        replicas[target].merge(packet);
        if (Math.random() < dupProb) replicas[target].merge(packet);
      }
    }
  }

  // 检查收敛
  const allConverged = cells.every((cell) => {
    const first = replicas[0].state.get(cell)!.value;
    return replicas.every((r) => r.state.get(cell)!.value === first);
  });

  let totalDisagree = 0;
  for (const cell of cells) {
    const first = replicas[0].state.get(cell)!.value;
    for (let r = 1; r < replicaCount; r++) {
      if (replicas[r].state.get(cell)!.value !== first) {
        totalDisagree++;
        break;
      }
    }
  }

  return {
    converged: allConverged,
    rounds: writeRounds + settleRounds,
    disagreementRate: totalDisagree / cellCount,
  };
}

describe('CRDT independent Monte Carlo simulation', () => {
  const REPLICAS = 4;
  const CELLS = 8;
  const RUNS = 1000;

  test('convergence rate under moderate packet loss matches LWW register theory', () => {
    // 20% 丢包 + gossip：每个 peer 每轮收到 3 个独立包
    // 静默收敛 50 轮下，理论上几乎必然收敛
    let converged = 0;
    let totalDisagree = 0;
    for (let run = 0; run < RUNS; run++) {
      const result = runSimulation(REPLICAS, CELLS, 100, 50, 0.2, 0.1);
      if (result.converged) converged++;
      totalDisagree += result.disagreementRate;
    }
    const rate = converged / RUNS;
    console.log(
      `  [MC] 20% drop: converged ${(rate * 100).toFixed(1)}% (avg disagree ${(
        (totalDisagree / RUNS) *
        100
      ).toFixed(3)}%)`,
    );
    expect(rate).toBeGreaterThan(0.995);
  });

  test('convergence rate under adversarial high packet loss', () => {
    // 40% 丢包 + gossip + 200 轮静默收敛
    let converged = 0;
    let totalDisagree = 0;
    const runs = 500;
    for (let run = 0; run < runs; run++) {
      const result = runSimulation(REPLICAS, CELLS, 200, 200, 0.4, 0.1);
      if (result.converged) converged++;
      totalDisagree += result.disagreementRate;
    }
    const rate = converged / runs;
    console.log(
      `  [MC] 40% drop: converged ${(rate * 100).toFixed(1)}% (avg disagree ${(
        (totalDisagree / runs) *
        100
      ).toFixed(3)}%)`,
    );
    expect(rate).toBeGreaterThan(0.9);
  });

  test('duplicate + out-of-order packets do not cause divergence (idempotence)', () => {
    let converged = 0;
    const runs = 500;
    for (let run = 0; run < runs; run++) {
      const result = runSimulation(REPLICAS, CELLS, 100, 50, 0.0, 0.3);
      if (result.converged) converged++;
    }
    expect(converged).toBe(runs);
  });

  test('eventual convergence after one full peer join cycle', () => {
    const cells = ['c0', 'c1'];
    const replicas = Array.from({ length: 3 }, (_, id) => new Replica(id, cells));
    // peer 0 和 1 各自写 c0、c1
    replicas[0].write('c0', 42);
    replicas[1].write('c1', 99);
    // peer 2 离线，peer 0 和 1 互相同步
    for (let i = 0; i < 10; i++) {
      replicas[0].merge(replicas[1].snapshot());
      replicas[1].merge(replicas[0].snapshot());
    }
    // peer 2 上线：接收 peer 0 和 peer 1 的快照（乱序）
    replicas[2].merge(replicas[1].snapshot());
    replicas[2].merge(replicas[0].snapshot());
    // 最终所有 replica 都应该看到 peer 0 在 c0 的写入 和 peer 1 在 c1 的写入
    const v0 = replicas[0].state.get('c0')!.value;
    const v1 = replicas[1].state.get('c1')!.value;
    for (const r of replicas) {
      expect(r.state.get('c0')!.value).toBe(v0);
      expect(r.state.get('c1')!.value).toBe(v1);
    }
  });
});

// ---------------------------------------------------------------------------
// 结合真实 Model：通过 fast-check 命令序列 + 大量 Monte Carlo 采样，
// 估计独立的模型约束被满足的概率（作为回归预警）。
// ---------------------------------------------------------------------------

describe('Model integrity Monte Carlo (fast-check)', () => {
  test('500 random edit sequences always preserve invariants', () => {
    const runChecks = () => {
      const model = new Model(getMockHooks());
      const { sheetId } = model.addSheet();
      const sheet: IRange = { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 };

      const rows = 30;
      const cols = 8;

      // 随机写入
      for (let i = 0; i < 40; i++) {
        const r = Math.floor(Math.random() * rows);
        const c = Math.floor(Math.random() * cols);
        const v: ResultType =
          Math.random() < 0.5
            ? Math.floor(Math.random() * 200) - 100
            : `s${Math.floor(Math.random() * 100)}`;
        model.setCellValue(v, { ...sheet, row: r, col: c });
      }

      // 随机插入/删除行
      for (let i = 0; i < 8; i++) {
        const r = Math.floor(Math.random() * rows);
        if (Math.random() < 0.5) {
          model.addRow(Math.min(r, rows - 2), 1, Math.random() < 0.5);
        } else {
          model.deleteRow(r, 1);
        }
      }

      // 随机合并
      for (let i = 0; i < 4; i++) {
        const r = Math.floor(Math.random() * (rows - 2));
        const c = Math.floor(Math.random() * (cols - 2));
        const count = 1 + Math.floor(Math.random() * 2);
        model.addMergeCell({ sheetId, row: r, col: c, rowCount: count, colCount: count });
      }

      // 不变量：toJSON 不抛错，merge 范围合法
      const json = model.toJSON();
      for (const merge of Object.values(json.mergeCells)) {
        const info = json.workbook[sheetId];
        expect(merge.row + merge.rowCount).toBeLessThanOrEqual(info.rowCount);
        expect(merge.col + merge.colCount).toBeLessThanOrEqual(info.colCount);
      }

      // 不变量：fromJSON 恢复后再 toJSON 完全相等
      const restored = new Model(getMockHooks());
      restored.fromJSON(json);
      expect(restored.toJSON()).toEqual(json);

      return true;
    };

    // 跑 500 次（比 property test 的 numRuns 多），任何一次失败都立刻报错
    let failures = 0;
    for (let run = 0; run < 500; run++) {
      try {
        runChecks();
      } catch (error) {
        failures++;
        if (failures <= 3) console.warn(`  [MC] run ${run} failed: ${(error as Error).message}`);
      }
    }
    expect(failures).toBe(0);
    console.log(`  [MC] 500/500 random edit sequences preserved invariants`);
  });
});
