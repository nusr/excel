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
npm run dev
```

## 示例

- [简单示例](https://stackblitz.com/edit/nusr-excel-simple)
- [自定义示例](https://stackblitz.com/edit/nusr-excel-custom)

## 协作示例

```bash
git clone https://github.com/nusr/excel.git
cd excel

yarn install
yarn start
```

根目录的 `start` 脚本先构建各包，再同时启动示例前端和后端。配置和协作持久化说明见
[后端 README](./packages/demo/backend/README.md)。

## 概述

Excel-collab 是一个基于 Web 的电子表格应用程序，支持实时协作、公式计算、格式设置和数据处理。

### 主要特性

- **实时协作**：多个用户可以同时编辑同一个电子表格，基于 CRDT (Yjs) 实现无冲突合并
- **高级公式引擎**：Excel 风格公式，支持 LET/LAMBDA 局部作用域、动态数组溢出及 `#SPILL!` 检测、隐式交集运算符 `A1#`、引用交集与并集运算符、跨工作表引用、结构化表引用、循环依赖检测，以及 FormulaJS 提供的 400+ 函数
- **Office 风格 Ribbon UI**：Home/Insert/Data/Review/View 标签页对齐 Excel Web 版，按目标重组的右键菜单（单元格 / 浮动元素 / 工作表），14 种语言国际化
- **丰富格式设置**：字体、颜色、边框、对齐（分散 / 填充 / 跨列居中）、数字格式、主题（Office / Ocean / Forest）、命名样式、条件格式等
- **数据功能**：带结构化引用和总计行的表格、数据透视表（Insert 选项卡 / 右键菜单）、多级排序、行列分组、迷你图、图表（PDF 导出含雷达图网格与数值刻度标签、轴标题）、冻结 / 拆分窗格、工作表保护与工作簿保护
- **高性能**：OffScreenCanvas 渲染、Web Worker 公式计算、智能差异计算
- **文件兼容性**：支持导入 / 导出 XLSX、XLSM、XLAM、XLTM、XLTX、CSV、JSON 和 PDF

带宏的工作簿在导入后再导出为 XLSM / XLAM / XLTM 时会保留 `vbaProject` 部件，但 VBA 宏始终不会执行；导出为 XLSX / XLTX 会得到无宏工作簿。

## 架构设计

应用程序采用模块化架构，关注点分离清晰：

```
excel/
├── packages/excel-collab/
│   ├── src/
│   │   ├── canvas/          # Canvas 渲染引擎
│   │   │   ├── MainCanvas.ts      # 主画布控制器
│   │   │   ├── offScreenWorker.ts # 离屏画布工作线程
│   │   │   └── worker.ts          # 渲染与公式计算的 Worker 方法
│   │   ├── component/       # 可复用 UI 组件
│   │   ├── containers/      # 编辑器 UI 与应用组合
│   │   │   ├── Excel/             # 导入/导出与编辑器集成
│   │   │   ├── FormulaBar/        # 公式输入和编辑
│   │   │   ├── canvas/            # 画布 UI、对话框和事件
│   │   │   └── store/             # 编辑器状态管理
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
│   │   ├── theme/           # 主题和颜色模式
│   │   ├── i18n/            # 国际化
│   │   └── worker.ts        # Comlink Worker 入口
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

公式功能包括 LET/LAMBDA 局部作用域、定义名称、跨工作表引用、结构化表引用、矩形数组常量、动态数组溢出及 `#SPILL!` 检测、隐式交集 `A1#`、引用交集（空格）与并集（逗号）运算符，以及错误传播（`#REF!`、`#NAME?`、`#VALUE!`、`#NUM!`、`#SPILL!`、`#NULL!`、`#CALC!`）。动态数组函数支持 `FILTER`、`SEQUENCE`、`RANDARRAY`、`SORTBY`、`XLOOKUP`、`UNIQUE`、`SORT`、`TEXTSPLIT`、`HSTACK`、`VSTACK`、`TAKE`、`DROP`、`TOCOL`、`TOROW`、`CHOOSEROWS`、`CHOOSECOLS`、`EXPAND`、`WRAPROWS`、`WRAPCOLS`、`TEXTBEFORE`、`TEXTAFTER`，并支持 LAMBDA 辅助函数（`MAP`、`REDUCE`、`SCAN`、`MAKEARRAY`、`BYROW`、`BYCOL`、`ISOMITTED`）以及 `GROUPBY` 与 `PIVOTBY`（表头、带符号的总计 / 小计层级（总计与小计可置顶、可按层级逐层展开，行轴列轴一致）、排序、筛选、`field_relationship` 0（层级）/ 1（表，各字段独立排序且不出小计），`HSTACK(SUM,COUNT,…)` / `VSTACK(SUM,AVERAGE,…)` 聚合向量（每个值字段按列或按行铺开多种聚合，`VSTACK` 只支持单值列），以及由 `relative_to` 0–4 驱动的 `PERCENTOF` 占比 —— 列总计、行总计、总计、父列总计与父行总计）；外部工作簿引用（单格、区域、定义名称与表格引用）通过注册的只读快照解析；VBA 宏始终不执行，但导出带宏格式时会按字节保留宏部件。完整语法与限制请参阅
[公式兼容性说明](./packages/excel-collab/README.md#formula-compatibility)。

#### 状态管理

- **控制器模式**：通过 `Controller` 类集中管理业务逻辑，它持有工作簿模型，并通过编辑器 context store 暴露给组件
- **Zustand Store**：每个 `<Excel>` 拥有独立的一组 vanilla zustand store。`core`、`activeCell`、`scroll`、`style`、`user`、`document`、`toast` 保存界面状态；`context` 保存 controller 以及协作相关依赖（`provider`、`awareness`、`whenSynced`、`userName`、`mentionDirectory`）。React Context 只负责路由 store 实例，因此同一页面可以并存多个编辑器
- **选择器订阅**：组件通过 `useExcel(selector)`、`useCoreStore(selector)`、`useActiveCell(selector)` 等 hook 读取状态，只有所选分片变化时才重新渲染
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
- [x] 工具栏采用 Ribbon 布局，按 Home / Insert / Data / Review / View 标签页组织，对齐 Excel Web 版；菜单栏承载撤销/重做与 File 菜单，选择性粘贴、排序、删除重复项、数据验证、条件格式、超链接、批注等操作分布在对应标签页
- 窄屏下可水平滚动工具栏，访问所有控件。
- [x] 选择性粘贴（公式 / 值 / 格式 / 数字格式 / 边框除外 / 合并条件格式 / 链接 / 批注 / 验证 / 列宽，可与四则运算、跳过空单元、转置组合；跨编辑器 / 跨文档粘贴保留批注、验证与条件格式）
- [x] 格式刷
- [x] 向下 / 向右填充（Ctrl+D / Ctrl+R）
- [x] 查找和替换（普通 / 通配符 / 正则 / 按格式查找与替换）
- [x] 填充柄（数字、日期、星期 / 月份列表、公式）
- [x] 序列对话框（等差 / 等比 / 日期，步长与终止值，预测趋势）
- [x] 快速填充（Ctrl/Cmd+E；根据相邻列示例推导文本转换，只填充空单元格）
- [x] 拖拽移动单元格区域
- [x] 公式函数自动补全与参数提示

### 公式

- [x] FormulaJS 提供的 400+ 函数（统计、查找、文本、数学、日期、工程）
- [x] `LET` 函数：公式内局部变量命名，支持作用域嵌套与冲突检测
- [x] `LAMBDA` 函数：用户自定义闭包，捕获参数与创建时的作用域快照
- [x] 矩形数组常量（`{1,2;3,4}`），支持逐元素运算
- [x] 数组常量和逐元素表达式的动态数组溢出到相邻空单元格；占用或越界返回 `#SPILL!`
- [x] 动态数组函数：`FILTER`、`SEQUENCE`、`RANDARRAY`、`SORTBY`、`XLOOKUP`、`UNIQUE`、`SORT`、`TEXTSPLIT`、`HSTACK`、`VSTACK`、`TAKE`、`DROP`、`TOCOL`、`TOROW`、`CHOOSEROWS`、`CHOOSECOLS`、`EXPAND`、`WRAPROWS`、`WRAPCOLS`、`TEXTBEFORE`、`TEXTAFTER`
- [x] LAMBDA 辅助函数：`MAP`、`REDUCE`、`SCAN`、`MAKEARRAY`、`BYROW`、`BYCOL`、`ISOMITTED`
- [x] 标量函数对区域参数逐元素广播（1×1 自动解包，形状不匹配返回 `#VALUE!`）
- [x] Excel 隐式类型转换（千分位、百分号、货币符号与日期文本；`="2024-01-15"+1` → 45307）
- [x] `DATEVALUE` / `TIMEVALUE` 不依赖时区解析，`TEXT` 走数字格式引擎渲染
- [x] 查找与条件聚合通配符（`*`、`?`、`~`）及大小写不敏感匹配（`VLOOKUP`、`HLOOKUP`、`COUNTIF(S)`、`SUMIF(S)`、`AVERAGEIF(S)`、`MAXIFS`、`MINIFS`）
- [x] 遗留函数别名（`STDEV`、`VAR`、`MODE`、`RANK`、`PERCENTILE`、`QUARTILE`、`PERCENTRANK`、`COVARIANCE`）与 Excel 错误语义（`LARGE` / `SMALL` 越界 → `#NUM!`）
- [x] 外部工作簿引用（`[Book2.xlsx]Sheet1!A1`、区域、定义名称 `[Book2.xlsx]TaxRate`、表格引用 `[Book2.xlsx]Sales[Amount]`）通过注册的只读快照解析
- [x] 隐式交集运算符 `A1#`：从锚点单元格溢出结果，错误原样传播
- [x] 引用交集（空格连接，如 `A1:C3 B2:D4`）与并集（括号内逗号，如 `SUM((A1,B2,C3))`）；交集要求同表范围（跨表返回 `#NULL!`）
- [x] `INDEX`、`OFFSET`、`INDIRECT` 保留二维范围形状透传到范围参数
- [x] 跨工作表引用
- [x] 定义名称
- [x] 结构化表引用（`Table1[Amount]`、`[@Amount]`、`#All`、`#Data`、`#Headers`、`#Totals`、`#This Row`）
- [x] 循环引用检测（返回 `#REF!`）；可在工作簿设置中开启迭代计算
- [x] Web Worker 公式解析与求值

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
- [x] 条件格式（单元格值 / 色阶 / 数据条 / 前 N 项 / 平均值 / 重复值 / 公式 / 图标集）
- [x] 命名单元格样式与工作簿主题（Office / Ocean / Forest 主题影响引用主题的样式，直接格式优先；XLSX 保留样式名、单元格样式关联、命名样式内的 `theme:` 引用（含 `tint`、第二组文字 / 背景槽位、超链接色与边框颜色）与工作簿主题；格式完全相同的命名样式各自保留独立样式条目）

### 数据操作

- [x] 自动筛选
- [x] 表格（创建 / 转换、共享元数据、条纹样式、每表独立筛选、总计行与常用汇总函数、结构化引用及重命名更新、相邻写入扩展、XLSX 往返）
- [x] 数据透视表（Insert 选项卡或单元格右键菜单；行 / 列 / 值字段与逐字段聚合、总计行、筛选、按值字段或行标签排序、表格 / 大纲 / 紧凑布局、计算字段（如 `Sales*Qty` 的字段公式）按年 / 季 / 月 / 日或数值区间对行 / 列字段分组，以及紧凑布局按单元格缩进级别显示的小计行；定义随文档保存、同步给协作者，并以原生 XLSX 透视缓存与透视表部件往返，含 page field 与 caption filter）
- [x] 排序（单列 / 多列）
- [x] 删除重复项（含扩展选定区域提示）
- [x] 合并单元格
- [x] 插入行/列
- [x] 删除行/列
- [x] 隐藏行/列
- [x] 行高 / 列宽（对话框、拖拽表头、双击自动适配）
- [x] 冻结窗格（分割线可拖拽）
- [x] 拆分窗格（四象限独立滚动、边界可拖动、支持 XLSX 拆分边界和右下窗格起始单元格往返；XLSX 不保存四象限各自的滚动位置）
- [x] 行列分组（嵌套分组、折叠 / 展开控件、右键菜单分组操作及 XLSX 大纲往返）
- [x] 缩放

### 可视化

- [x] 图表
- [x] 组合图（逐系列图表类型；导出为分组绘图区，XLSX 往返）
- [x] 极坐标面积图（Excel 无原生类型，导出为最接近的填充型雷达图，导入时还原）
- [x] 浮动图片
- [x] 形状与文本框（矩形、圆角矩形、椭圆、三角形、箭头等预设；支持填充、线条、文字、字距与旋转；XLSX 往返）
- [x] SmartArt（导入为静态占位形状）
- [x] 迷你图（折线、柱形、盈亏；支持 XLSX 导入/导出）

### 工作表管理

- [x] 插入工作表
- [x] 删除工作表
- [x] 重命名工作表
- [x] 隐藏/取消隐藏工作表
- [x] 工作表颜色
- [x] 复制 / 移动 / 拖拽排序工作表
- [x] 保护工作表（可选密码，支持旧式与 SHA / MD2 / MD4 / MD5 / RIPEMD-160 / WHIRLPOOL 哈希）
- [x] 保护工作簿结构与窗口（可选密码；阻止新增、删除、隐藏、重命名、移动和复制工作表，并锁定冻结 / 拆分窗格；无法校验的哈希算法会原样保留且不能在编辑器中解除）

### 导入/导出

- [x] 导入 XLSX（含数据验证、筛选条件、条件格式、图片、形状）
- [x] 导出 XLSX、XLSM、XLAM、XLTM、XLTX（含图表、形状与图片）
- [x] 导入 CSV
- [x] 导出 CSV
- [x] 导出 PDF（导出可见工作表，页面为栅格图像）

PDF 导出和打印预览会应用每个工作表的页面设置、打印区域、重复行、页边距及页眉/页脚，并支持横向和纵向分页；画布也会按这些设置显示虚线分页符。单元格内容以栅格图像输出，因此文本不可选择；浮动图片、形状与文本框会按其填充色、描边、旋转和文字叠加在单元格之上（文字按词 / 汉字断行）；图表也会画到页面上，支持柱形 / 堆积柱形 / 折线 / 面积 / 堆积面积 / 散点（气泡）/ 饼图（环形、极区）/ 雷达图并应用系列配色、坐标轴标题与范围、图例、标题与组合图的分系列类型（雷达图的数值刻度沿向上的辐条打印）；形状文字在溢出时会自动缩小字号（最小到原字号一半）；drawing 里的字距（`a:rPr@spc`）在编辑器、XLSX 导出与 PDF 排版三处一致，PDF 换行宽度也把字距算进去；框内富文本 `shapeTextRuns`（同一段文字分段颜色）在编辑器、XLSX 导入与导出、PDF 排版四处一致，PDF 按 run 分段着色，形状设置对话框可按段拆分、编辑与上色。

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

访问控制器进行编程操作：`useExcel` 必须在 `StateContext` 内部的组件中调用（`<Excel>` 组件已提供）。传入选择器只订阅单个字段，省略则读取整个上下文。

```tsx
import { useExcel } from 'excel-collab';

// 订阅 controller 实例
const controller = useExcel((state) => state.controller);
// 省略选择器可读取全部：const { controller, provider } = useExcel();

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

外部工作簿引用通过注册到控制器上的只读值快照解析。名称匹配忽略大小写与前导路径，单格、区域、定义名称与表格引用都能取到值：`[Book2.xlsx]Sheet1!A1`、`[Book2.xlsx]Sheet1!A1:B2`（按区域返回矩阵，快照中缺失的单元格视为空）、`[Book2.xlsx]TaxRate`、`[Book2.xlsx]Sales[Amount]`（也支持 `[#Headers]`、`[#Data]`、`[#Totals]`、`[@Amount]`，总计行取自表格部件，数据区会把它排除在外）。快照只包含值：不含样式，也不重算其中的公式。

```ts
await controller.addExternalWorkbook('Book2.xlsx', fileArrayBuffer);
controller.getExternalWorkbookNames(); // ['Book2.xlsx']
controller.removeExternalWorkbook('Book2.xlsx');
```

### 读取编辑器状态

每个编辑器把界面状态存放在 zustand store 中。组件应只订阅自己渲染所需的分片，避免无关变化触发重渲染：

```tsx
import { useCoreStore, useActiveCell } from 'excel-collab';

const currentSheetId = useCoreStore((state) => state.currentSheetId);
const { row, col, rowCount, colCount } = useActiveCell((state) => state);
```

在 React 之外，可以不建立订阅地读取或更新同一批 store：

```ts
import { getEditorStores } from 'excel-collab';

const stores = getEditorStores(controller);
const { sheetList } = stores.core.getState();
stores.core.setState({ ribbonTab: 'data' });
```

仅需在事件处理或副作用中取值时，可用 `useExcelStore(selector)`（`useExcel` 的非响应式版本）。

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
import { ExcelEditor, StateContext, createContextStore, initController, Doc } from 'excel-collab';

const controller = initController({
  worker: new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }),
  doc: new Doc(),
});
controller.addFirstSheet();

// StateContext 承载的是 zustand store，需要用 createContextStore 包裹 controller。
const contextStore = createContextStore({ controller });

<StateContext.Provider value={contextStore}>
  <ExcelEditor />
</StateContext.Provider>;
```

自行管理这些对象时，应在不再需要时销毁 controller、Worker 和 Doc。

## 致谢

- [FormulaJS](https://github.com/formulajs/formulajs) 提供公式实现
- [Yjs](https://github.com/yjs/yjs) 提供协作支持
