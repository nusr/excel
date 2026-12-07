# 在线协作 Excel

[![CI](https://github.com/nusr/excel/actions/workflows/ci.yml/badge.svg)](https://github.com/nusr/excel/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/nusr/excel/branch/main/graph/badge.svg?token=ZOC8RHD3Z1)](https://codecov.io/gh/nusr/excel)
![GitHub](https://img.shields.io/github/license/nusr/excel.svg)
![GitHub code size in bytes](https://img.shields.io/github/languages/code-size/nusr/excel.svg)

[English](./README.md) | 中文

[在线演示](https://nusr.github.io/excel)

![演示](./scripts/demo.gif)

## 安装

```bash
npm i --save excel-collab
```

## 快速开始

1. 创建 React 应用

```bash
npm create vite@latest my-app -- --template react-ts
cd my-app
npm i
```

2. 安装依赖

```bash
npm i --save excel-collab
```

3. 修改 main.tsx 文件

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import { Excel } from 'excel-collab';
import 'excel-collab/style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Excel style={{ height: '100vh' }} />
  </StrictMode>,
);
```

4. 启动应用

```bash
npm run start
```

## 示例

- [简单示例](https://stackblitz.com/edit/nusr-excel-simple)
- [自定义示例](https://stackblitz.com/edit/nusr-excel-custom)

## 协作示例

```bash
git clone https://github.com/nusr/excel.git
cd excel

yarn install
npm run build # 构建 packages/excel-collab/lib，示例后端依赖该产物
npm run start
```

根目录的 `start` 脚本会同时启动示例前端和后端。

## 概述

Excel-collab 是一个基于 Web 的电子表格应用程序，支持实时协作、公式计算、格式设置和数据处理。

### 主要特性

- **实时协作**：多个用户可以同时编辑同一个电子表格，并具有冲突解决机制
- **公式计算**：支持 Excel 风格公式、跨工作表引用及 FormulaJS 提供的函数；编辑时以彩色框标记引用，并突出光标所在参数
- **丰富格式设置**：字体、颜色、边框、对齐、数字格式等
- **高性能**：使用 OffScreenCanvas 渲染和 Web Worker 公式计算
- **文件兼容性**：支持导入/导出 XLSX、XLSM、XLAM、XLTM、XLTX 和 CSV

## 架构设计

应用程序采用模块化架构，关注点分离清晰：

```
excel/
├── packages/excel-collab/
│   ├── src/
│   │   ├── canvas/          # Canvas 渲染引擎
│   │   │   ├── MainCanvas.ts      # 主画布控制器
│   │   │   ├── offScreenWorker.ts # 离屏画布工作线程
│   │   │   └── worker.ts          # Web Worker 处理复杂计算
│   │   ├── components/      # 可复用 UI 组件
│   │   ├── containers/      # 应用程序容器和业务逻辑
│   │   │   ├── Excel/             # 主编辑器容器
│   │   │   ├── FormulaBar/        # 公式输入和编辑
│   │   │   ├── CanvasContainer/   # 画布包装器
│   │   │   └── store/             # 状态管理
│   │   ├── controller/      # 业务逻辑控制器
│   │   │   ├── Controller.ts      # 主控制器
│   │   │   └── decorator.ts       # 事务装饰器
│   │   ├── formula/         # 公式解析器和求值器
│   │   │   ├── parser.ts          # 表达式解析器
│   │   │   ├── scanner.ts         # 词法扫描器
│   │   │   ├── interpreter.ts     # 表达式解释器
│   │   │   └── eval.ts            # 公式求值
│   │   ├── model/           # 数据模型
│   │   ├── types/           # TypeScript 类型定义
│   │   ├── util/            # 工具函数
│   │   └── i18n/            # 国际化
```

### 核心组件

#### Canvas 渲染引擎

Canvas 渲染系统使用 **OffScreenCanvas** 实现高性能渲染：

- **MainCanvas**：连接 React 组件与 Canvas 渲染
- **OffScreenWorker**：在独立线程中处理渲染操作
- **Worker**：管理主线程与工作线程之间的通信

这种架构确保即使在处理大型电子表格时也能保持流畅的 UI 交互。

#### 公式解析器

公式系统实现了经典的编译器架构：

```
公式字符串 → 扫描器 → 解析器 → 解释器 → 结果
              ↓        ↓         ↓
           词法单元   抽象语法树   值
```

**扫描器** (`scanner.ts`)：将公式字符串分解为词法单元

- 识别数字、字符串、单元格引用、函数、运算符
- 处理 Excel 错误值（#REF!, #NAME? 等）
- 支持定义名称和 R1C1 引用

**解析器** (`parser.ts`)：构建抽象语法树 (AST)

- 实现递归下降解析
- 支持运算符优先级（指数 → 一元 → 乘除 → 加减）
- 处理带参数的函数调用
- 支持单元格范围和数组表达式

**解释器** (`interpreter.ts`)：求值 AST

- 使用访问者模式遍历表达式树
- 解析单元格引用和范围
- 调用 Excel 函数并正确处理参数
- 管理循环依赖检测

公式功能包括定义名称、跨工作表引用、矩形数组常量以及错误传播。目前
不支持动态数组溢出和部分高级 Excel 引用类型。完整语法与限制请参阅
[公式兼容性说明](./packages/excel-collab/README.md#formula-compatibility)。

#### 状态管理

- **控制器模式**：通过 `Controller` 类集中管理业务逻辑
- **事务支持**：批量操作并支持撤销/重做
- **事件系统**：用于组件通信的事件发射器
- **不可变更新**：确保状态变化的可预测性

#### 协作功能

基于 **Yjs** 的 CRDT 实现实时协作：

- 无冲突的并发编辑
- 用户在线状态感知协议
- 离线支持和同步

## 支持的功能

### 编辑操作

- [x] 在线协作
- [x] 创建文件
- [x] 更改文件名
- [x] 撤销/重做
- [x] 复制/剪切/粘贴
- [x] 选择性粘贴（公式 / 值 / 格式 / 数字格式 / 边框除外 / 合并条件格式 / 链接 / 批注 / 验证 / 列宽，可与四则运算、跳过空单元、转置组合；跨编辑器 / 跨文档粘贴保留批注、验证与条件格式）
- [x] 格式刷
- [x] 向下 / 向右填充（Ctrl+D / Ctrl+R）
- [x] 查找和替换（普通 / 通配符 / 正则 / 按格式查找与替换）
- [x] 填充柄（数字、日期、星期 / 月份列表、公式）
- [x] 序列对话框（等差 / 等比 / 日期，步长与终止值，预测趋势）
- [x] 拖拽移动单元格区域
- [x] 公式函数自动补全与参数提示

### 公式

- [x] FormulaJS 支持的函数
- [x] 矩形数组常量
- [x] 跨工作表引用
- [x] 定义名称
- [x] 循环引用检测
- [x] Web Worker 公式解析

### 格式设置

- [x] 字体
- [x] 字号
- [x] 字体颜色
- [x] 填充颜色
- [x] 加粗/斜体/删除线/下划线
- [x] 边框
- [x] 文本对齐（左 / 中 / 右 / 两端 / 分散 / 填充 / 跨列居中）
- [x] 缩进
- [x] 文字旋转和竖排文字
- [x] 文本换行
- [x] 数字格式
- [x] 日期/时间格式
- [x] 自定义格式
- [x] 条件格式（单元格值 / 色阶 / 数据条）

### 数据操作

- [x] 自动筛选
- [x] 排序（单列 / 多列）
- [x] 删除重复项（含扩展选定区域提示）
- [x] 合并单元格
- [x] 插入行/列
- [x] 删除行/列
- [x] 隐藏行/列
- [x] 行高 / 列宽（对话框、拖拽表头、双击自动适配）
- [x] 冻结窗格（分割线可拖拽）
- [x] 缩放

### 可视化

- [x] 图表
- [x] 浮动图片
- [ ] 迷你图

### 工作表管理

- [x] 插入工作表
- [x] 删除工作表
- [x] 重命名工作表
- [x] 隐藏/取消隐藏工作表
- [x] 工作表颜色
- [x] 复制 / 移动 / 拖拽排序工作表
- [x] 保护工作表（可选密码，支持旧式与 SHA 哈希）

### 导入/导出

- [x] 导入 XLSX（含数据验证、筛选条件、条件格式、图片）
- [x] 导出 XLSX、XLSM、XLAM、XLTM、XLTX（含图表与图片）
- [x] 导入 CSV
- [x] 导出 CSV
- [ ] 导出 PDF

### 其他功能

- [x] 暗黑模式
- [x] 国际化 (i18n)
- [x] 键盘快捷键
- [x] 上下文菜单
- [x] 数据验证（列表 / 整数 / 小数 / 日期 / 文本长度 / 自定义公式）
- [x] 超链接（外部 / 内部）
- [x] 批注线程（回复 / 编辑 / 删除 / 已解决 / @提及，在线实时与离线提醒）

## 性能优化

### Web Workers

公式解析和求值在 Web Workers 中运行，以避免阻塞主线程：

- 带有嵌套函数的复杂公式
- 跨多个单元格的批量公式更新
- 循环依赖检测

### OffScreenCanvas

渲染操作被转移到 OffScreenCanvas：

- 大型电子表格渲染
- 滚动/缩放时的频繁重绘
- 后台渲染操作

### 高效更新

- 智能差异计算单元格变化
- 防抖渲染
- 选择性重绘受影响的区域

## API 参考

### 基本用法

```tsx
import { Excel } from 'excel-collab';
import 'excel-collab/style.css';

// 简单用法
<Excel style={{ height: '100vh' }} />

// 自定义配置
<Excel
  style={{ height: '100vh' }}
  menubarLeftChildren={<自定义菜单 />}
  toolbarChildren={<自定义工具栏 />}
  sheetBarChildren={<自定义工作表栏 />}
/>
```

### 控制器 API

访问控制器进行编程操作：

```tsx
import { useExcel } from 'excel-collab';

// 获取控制器实例
const { controller } = useExcel();
const sheetId = controller.getCurrentSheetId();
const range = { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 };

// 单元格操作
controller.setCellValue('Hello', range);
const value = controller.getCell(range)?.value;

// 范围操作
controller.setActiveRange(range);
await controller.copy();
controller.setActiveRange({ ...range, row: 1 });
await controller.paste();

// 工作表操作
const addedSheet = controller.addSheet();
if (addedSheet) {
  controller.renameSheet('Data', addedSheet.sheetId);
  controller.deleteSheet(addedSheet.sheetId);
}

// 公式会在值更新后自动重新计算
controller.setCellValue('=SUM(1,2)', range);
```

### 事件处理

```tsx
const unsubscribeRender = controller.on('renderChange', ({ changeSet }) => {
  // 处理变化
});

const unsubscribeRange = controller.on('rangeChange', (range) => {
  // 处理选区变化
});

// 不再需要时移除监听
unsubscribeRender();
unsubscribeRange();
```

`renderChange` 会在所属事务提交之后触发一次，监听器读到的始终是最终的文档状态。

### 嵌入到页面

- **同页多个编辑器**：每个 `<Excel>` 拥有独立的选区、滚动位置、提示消息和撤销历史。在 React
  之外可以通过 `getEditorStores(controller)` 访问某个编辑器的界面状态（例如
  `getEditorStores(controller).core.getState()`）。
- **键盘与剪贴板**：快捷键只在用户操作编辑器时生效，不会影响页面上你自己的输入框、
  `contenteditable` 区域，也不会在用户点击页面其他位置后继续拦截按键。
- **布局**：表格跟随容器尺寸变化，而不仅仅是窗口 resize。
- **多语言**：英文随主包发布，其他语言按需加载；切换语言不再刷新页面。
- **自行托管 Worker**（例如在严格的内容安全策略下）：基于 `excel-collab/worker` 构建 Worker，
  并传给 `initController`。

```ts
// my-worker.ts
import { expose } from 'comlink';
import { workerMethod } from 'excel-collab/worker';
expose(workerMethod);
```

```tsx
import { ExcelEditor, StateContext, initController, Doc } from 'excel-collab';

const controller = initController({
  worker: new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }),
  doc: new Doc(),
});
controller.addFirstSheet();

<StateContext value={{ controller }}>
  <ExcelEditor />
</StateContext>;
```

### 从 0.1.x 升级

- `workerMethod`、`getFunction`、`getCustomError` 移到了 `excel-collab/worker`。
- `initController` 现在必须传入 `{ worker, doc }`。
- `useCoreStore`、`useActiveCell`、`useScrollStore`、`useStyleStore`、`useUserInfo`
  改为每个编辑器独立的 hook，必须在 `StateContext` 内调用；原来的静态 `getState` /
  `setState` 请改用 `getEditorStores(controller)`。
- 移除了 `isTestEnv`。

## 致谢

- [FormulaJS](https://github.com/formulajs/formulajs) 提供公式实现
- [Yjs](https://github.com/yjs/yjs) 提供协作支持
