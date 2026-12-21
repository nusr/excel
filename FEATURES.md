# Excel 功能清单

本文档基于 `packages/excel-collab/src` 源码梳理，列出尚未实现的 Excel 功能，并给出实现难度评估与落地方案。

> 已实现的功能见 [README.md](./README.md) / [README_zh.md](./README_zh.md)。
>
> 最后更新：2026-12-16

## ❌ 未实现

排序依据：用户可见价值、对已有功能的复用、前置依赖与实现风险。优先完成能复用现有模型、渲染和 XLSX 管线的能力，再投入公式引擎级改造。

| 优先级 | 功能                                 | 类别        | 估计规模 | 依据                                                                                                             |
| ------ | ------------------------------------ | ----------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| P1     | 完整的 Excel 函数与类型转换语义      | 公式        | 很大     | 在 `functions.ts` 建覆盖层，按函数逐个替换，可分批推进                                                           |
| P2     | 组合图                               | 可视化      | 中       | 需按系列记录图表类型，渲染与 XLSX 导出都要分组建图；系列颜色与坐标轴范围已支持                                   |
| P2     | 数据透视表                           | 数据        | 大       | 收益高，但需新增共享集合、汇总纯函数与字段面板，工作量集中                                                       |
| P2     | 外部工作簿引用                       | 公式        | 中       | 依赖宿主提供只读数据快照，无快照时回退 `#REF!`                                                                   |
| P2     | 迭代计算（允许循环引用）             | 公式        | 中       | 改动集中在 `computeFormulas` 的循环检测分支，需求较低频                                                          |
| P3     | 形状、文本框、SmartArt               | 可视化      | 大       | 需扩展 `DrawingElement` 与浮动层渲染；SmartArt 建议降级为静态内容                                                |
| P4     | MD2 / MD4 / WHIRLPOOL 保护哈希的校验 | 导入 / 导出 | 视需求   | 频率极低且无现成实现，仅在真实文件需求出现时补齐；WebCrypto 与 `@noble/hashes` 均不提供，MD5 / RIPEMD-160 已支持 |

> 评估依据：现有样式管线（`StyleType` → `canvas/util.ts` 渲染 → `excelizeStyle.ts` 导入导出）、剪贴板（`controller/clipboard.ts`、`model/worksheet.ts#pasteRange`）、声明式快捷键表（`canvas/shortcut.ts#keyboardEventList`）、画布事件处理器（`containers/canvas/event/`）以及 `excelize-wasm` 已提供的 API 均已就绪，剩余各项均属 1 周以上量级。

## 🔧 实现方案

按类别组织，类别顺序不代表优先级；类别内按优先级排列。

通用落地清单（每项功能都按此检查）：

1. **模型**：在 `types/model.ts` 定义类型；需要协作同步的新集合按「维护约定」登记到 `protocol.ts#SHARED_KEYS`、`types/yjs.ts`、`util/util.ts#KEY_LIST` 与 `Model.ts` 的 manager，区域用 `root.bindRange` 绑定，以便插入 / 删除行列时自动平移。
2. **控制器**：写操作放在 `Controller.ts` 的 `@transaction` 方法中（自动获得撤销 / 重做、`changeSet`、工作表保护拦截），UI 只调用控制器。
3. **渲染**：单元格级效果在 worker 侧 `canvas/offScreenWorker.ts` + `canvas/util.ts#renderCell` 实现；浮动对象走 `drawings` + `containers/FloatElement/`。
4. **导入导出**：优先用 excelize-wasm API（`importExcel.ts` / `exportExcel.ts`）；excelize 不能读取的部分用 `containers/Excel/sheetXml.ts` 直接解析 / 注入 XML。
5. **UI 与 i18n**：对话框放在 `containers/canvas/dialogs/`，统一使用 `react-aria-components` 封装组件；新增 key 同步到 14 个语言文件。
6. **测试**：控制器 / 模型 / 导入导出写在就近 `__tests__/`（含 xlsx 往返用例），交互流程补充 `e2e/`。

### 数据

**数据透视表**

- 模型：新增共享集合 `pivotTables`：`{ id, source: IRange, target: { sheetId, row, col }, rows: number[], cols: number[], values: { col, agg: 'sum'|'count'|'average'|'max'|'min' }[], filters }`。
- 计算：在 `util/pivot.ts` 实现纯函数「源数据 → 分组汇总二维表」，便于单测；控制器 `refreshPivotTable(id)` 把结果写入目标区域，并把目标区域标记为只读输出（编辑时提示）。源数据变化后先提供手动「刷新」，再考虑基于 `changeSet` 自动刷新。
- UI：右侧字段面板（行 / 列 / 值 / 筛选四个拖放区），用 react-aria 的 `ListBox` + 拖放支持。
- 导入导出：excelize 提供 `AddPivotTable` / `GetPivotTables`，字段可直接映射；导出前先写入缓存数据区域。

### 公式

**完整的 Excel 函数与类型转换语义**

- 在 `formula/functions.ts` 建立覆盖层：对 FormulaJS 结果不符合 Excel 语义的函数（日期序列号、文本与数字的隐式转换、错误传播、空单元格处理）逐个实现覆盖版本。
- 用 Excel 计算结果作为基准建立表驱动测试（`formula/__tests__/interpreter/`），优先覆盖常用的查找、统计和文本函数。

**外部工作簿引用**

- 解析：scanner 支持 `[Book.xlsx]Sheet1!A1`；在 `SheetReference` 中增加 `workbook` 字段。
- 数据：宿主通过新的 `externalWorkbookResolver` 选项提供只读数据快照；导入 xlsx 时读取 `externalLinks/*.xml` 中缓存的值作为初始快照。无快照时返回 `#REF!`。

**迭代计算**

- 工作簿设置 `{ enabled, maxIterations, maxChange }`；`computeFormulas` 检测到循环引用时，若已开启迭代则对环内公式按 Gauss-Seidel 方式重复求值，直到变化量小于 `maxChange` 或达到 `maxIterations`，否则保持当前 `#REF!` 行为。

### 可视化

**图表增强**

- 组合图：需要按系列记录图表类型（柱 / 线等），`Chart.tsx` 按类型分组渲染，XLSX 导出时同一图表写入多个 `c:*Chart` 分组。

**形状、文本框、SmartArt**

- 形状 / 文本框：`DrawingElement` 增加 `type: 'shape'`（矩形、椭圆、箭头、文本框等预设、填充、线条、文本）；在 `containers/FloatElement/` 中用 SVG 渲染，复用现有的移动 / 缩放 / 旋转 / 复制逻辑。导出用 excelize 的 `AddShape`，导入解析 drawing XML 中的 `xdr:sp`。
- SmartArt：结构复杂且 excelize 不支持，建议导入时降级为静态图片或占位符，不提供编辑。

### 导入 / 导出

**MD2 / MD4 / WHIRLPOOL 保护哈希校验**

- 剩余 MD2 / MD4 / WHIRLPOOL：WebCrypto 与 `@noble/hashes` 均不提供，`@noble/hashes` 也没有计划支持；如确有需求，可在 `util/hash.ts` 中补充实现后把算法名加入 `LOCAL_FALLBACK_ALGORITHMS`。
- 迭代次数较大时放入 worker 中执行，避免阻塞 UI。

## 🧩 维护约定

- `CellMeta`（`hyperlink / comment / validation`）与样式分离：`util/cell.ts#splitCell`；仅格式粘贴与格式刷不会携带元数据。
- 冻结窗格不变量：`scroll.row >= freezeRow`、`scroll.col >= freezeCol`（`Controller.setScroll` 钳制），布局与命中测试均通过 `controller.getFreeze()` 取偏移；拆分窗格通过 `scroll.panes` 保存象限独立行列位置，布局、命中测试和 worker 均使用同一 pane key；拆分与冻结互斥。
- 手动输入的数据验证拦截统一走 `commitIfAllowed` / `isAllowedByValidation`（`canvas/shortcut.ts`）：列表规则同步判定，其他类型调用异步的 `controller.validateCellInput`（自定义公式在 worker 求值）；程序化写入不受限制。
- 新增共享集合（如 `conditionalFormats`）需同时登记：`protocol.ts#SHARED_KEYS`、`types/yjs.ts`、`util/util.ts#KEY_LIST`、`Model.ts` 中的 manager（`fromJSON / deleteAll`），区域用 `root.bindRange('cf:<id>', range)` 绑定。
- 缩放是控制器级 UI 状态（不持久化、不协作同步）：`Controller.getRowHeight / getColWidth`、geometry、worker `AxisSizes` 与 `renderCell` 都接收 `zoom`；回写行高列宽时必须除以 `zoom`（`MainCanvas`、`resize.ts`）。
- 工作表保护由 `@transaction` 装饰器统一拦截，豁免列表在 `controller/decorator.ts#PROTECTION_EXEMPT`（工作表管理、行高列宽、`setFreeze`、`protectSheet`、`fromJSON` 等）。
- 画布事件处理器顺序（`containers/canvas/event/index.ts`）：分割线 → 表头缩放 → 填充柄 → 拖拽移动 → 选区；`MoveRangeHandler` 的命中带主要落在选区内侧（外扩 1px），否则会抢走对相邻单元格的点击。
- 新增 i18n key 必须同步到 14 个语言文件（`LocaleDictionary` 为必填）。
- excelize-wasm：`GetDataValidations()` 实际返回 `dataValidations`（与类型声明不同）；内联列表的 `Formula1` 需加引号 `"a,b"`；`data_bar` / 色阶的 `SetConditionalFormat` 必须传 `Criteria: '='`；没有读取条件格式 / 筛选条件 / 图表的 API，导入时用 `containers/Excel/sheetXml.ts` 解析工作表和表格 XML，导出时将 AutoFilter 条件注入相应 XML；`_xlnm._FilterDatabase` 定义名称在工作表循环之后处理，不能覆盖已解析出的 `filters`。
- 填充序列：日期列按 `numberFormat` 是否为日期格式判定，内置列表在 `util/fill.ts#FILL_LISTS`，宿主可用 `registerFillList` 扩展；显式序列由 `buildSeriesValues` 生成，趋势由 `buildTrendValues` 拟合（至少 2 个开头数值，等比要求同号非零，否则回退到普通序列）；`fillSeries` 只从数值起点填充并沿用起点样式。
- 选择性粘贴：内部复制走 `model/worksheet.ts#pasteRange`：先把旧的单一模式（`transpose` / `skipBlanks` / `add`…）规范化为「内容模式 + `PasteOptions`」，再由 `buildPastedCell` 生成单元格、`applyPasteOperation` 套用运算（非数字跳过）；只有不带任何开关的 `all` 才会真正剪切移动；外部 HTML / 文本粘贴在 `controller/clipboard.ts` 中同样先 `normalizePasteMode`，转置用 `transposeGrid`（转置时不应用行高列宽），有跳过空单元或运算时由 `writeGrid` 逐格写入，否则整块 `setCell`；并按 `CONTENT_ONLY_MODES`（只写内容、不改行高列宽与样式）与 `EXTERNAL_TEXT_IGNORED`（纯文本无法提供的模式）处理。运算相关工具函数在 `util/paste.ts`，内部与外部粘贴共用。
- 粘贴与条件格式：`pasteRange` 在改写任何单元格之前先用 `copyConditionalFormats` 读出源规则；`all` / `formats` 先 `clearConditionalFormats(目标区域)`（`subtractRect` 把部分覆盖的规则拆成最多 4 块），剪切时再清除源区域，然后写入副本；`allMergingConditionalFormats` 只追加不清除。凡调用 `pasteRange` 的控制器方法（`paste`、`pasteSpecial`、`moveRange`）都要把 `conditionalFormats` 加入 `changeSet`。
- 删除重复项复用排序的整行读写方式（只改动所选区域内的列），空行之间也互为重复；区域选择与标题判断与 `SortDialog` 相同（`getCurrentRegion` / `hasHeaderRow`）。扩展提示由 `util/sort.ts#getExpansionRegion` 决定（仅单列且向外生长后列数变多时出现），对话框切换范围时以区域为 `key` 重建列表，标题与勾选状态随之重置。
- 跨编辑器 / 跨文档粘贴：复制时 `buildClipboardSnapshot` 把选区内的 `CellMeta` 与裁剪后的条件格式（坐标为相对复制起点的偏移）写进 `CustomClipboardData.snapshot`；粘贴端 `clipboardId` 不一致时（即来自其他实例）不读源单元格，而是先走 HTML / 文本粘贴，再由 `parseClipboardSnapshot` 逐字段校验（来自剪贴板，按不可信数据处理：限定长度、颜色格式、运算符白名单、坐标范围）、`placeClipboardSnapshot` 按模式挑选字段并处理转置，最后 `model.applyClipboardSnapshot` 写入。携带规则与同实例粘贴一致：全部 / 边框除外 / 所有合并条件格式带全部元数据，批注 / 验证只带对应字段，全部 / 格式替换条件格式、所有合并条件格式追加；跳过空单元时不清除目标已有元数据。
- 查找替换：`ReplaceOptions.replacementStyle` 合并到命中单元格；查询为空时只有同时提供 `style` 才会执行纯格式替换，避免误改全表。
- 右键菜单作用于选区：`MainHandler.pointerDown` 在多单元格选区内的右键不重置选区（并清空双击计时）；新增右键菜单项若依赖选区请读取 `controller.getActiveRange()`。
- 工作表保护密码：只存 `WorksheetType.protectionHash`——旧式为 4 位十六进制（`legacyPasswordHash`），SHA 系列编码为 `ALG$spinCount$salt$hash`（`encodeModernProtectionHash`）；excelize 只接受明文密码且读取时返回空 `Password`，因此导出用 `injectProtectionPasswords` 写入 XML，导入用 `parseProtectionPassword` 从 XML 读取。同步的 `protectSheet(false)` 无法校验 SHA 哈希（返回 false），UI 统一走异步的 `unprotectSheet`；实际写入由 `setSheetProtection`（在 `PROTECTION_EXEMPT` 中）完成。`updateSheetInfo` 收到 `undefined` 会删除该键。测试环境 jsdom 无 `crypto.subtle`，`scripts/vitest.setup.ts` 用 `node:crypto` 的 `webcrypto` 补齐；100000 次迭代的异步摘要很慢，单元测试用 `createHash` 参考实现校验 excelize 向量，生产代码用小 spinCount 向量测试。
- `LET` / `LAMBDA`：解释器用 `interpreter.ts#scope` 保存绑定，`visitCellExpression` 先查作用域再查定义名称；名称只接受标识符或整列式 token（`A1` 这类单元格写法报 `#NAME?`），同一 `LET` 内重复名称报 `#VALUE!`，嵌套 `LET` 退出时恢复调用前的值。`LAMBDA` 返回 `LambdaFunction` 闭包（参数名、函数体、创建时的作用域快照），parser 的 `invocation()` 让「表达式后紧跟括号」产出 `InvokeExpression`，`visitCallExpression` 先查作用域里的闭包再走 `getFunction`；调用时参数个数不符、或把闭包当普通值参与运算 / 作为结果时返回 `#VALUE!`。`formula/bindings.ts#letNameSpans` 把 `LET` / `LAMBDA` 的绑定名及其引用整体视为文本，避免复制公式或插入行列时被当作区域改写。
- `A1#`：scanner 在单元格 token 之后产出 `SPILL` token（`#` 已从标识符字符集中移除），parser 在 `sheetRange()` 收尾处包成 `SpillExpression`；解释器通过可选的 `CellDataMap#getSpillRange` 取锚点尺寸，该实现由 `eval.ts#parseFormula` 用锚点公式的求值结果补齐，非溢出锚点返回 `#REF!`、锚点报错则原样传播。`interpretResult` 的多单元格区域结果、`=A1#` 都按区域溢出（原先返回 `#REF!`）；`bindings` 会把 `A1` 后的 `#` 记在 `references[].spill` 上，锚点被删除时连同 `#` 一起替换为 `#REF!`。
- 引用交集 / 并集：scanner 只在「引用性 token（`CELL` / `COLUMN` / `ROW` / `R1C1` / `SPILL` / `STRUCTURED_REFERENCE` / `)`）之后、且空格后面紧跟引用起始字符」时产出 `EMPTY_CHAR`，其余空白仍直接丢弃（`SUM( A1 , B1 )`、`A1 > 0` 不受影响），注意 `A1 (` 会被 `addIdentifier` 当成函数名，括号类交集请写成 `(A1) (B1)`。parser 的 `postUnary()` 先走 `intersection()` 再走 `invocation()`，空格连接的引用产出 `IntersectionExpression`；并集只在 `primary()` 的括号分支内解析，出现逗号时产出 `ReferenceListExpression`（单个表达式仍是 `GroupExpression`）。求值：交集要求两侧都是 `SheetRange` 且同表，取矩形重叠，无重叠或跨表返回 `#NULL!`，非区域操作数返回 `#VALUE!`；并集把各操作数展开成矩阵后按行拼接（列宽不同用 `null` 补齐），可直接作为 `SUM` 等函数的参数。
- 图表导出：excelize 只写坐标轴范围与刻度（`scaling/min|max`、`majorUnit`），系列填充由 `sheetXml.ts#injectSeriesColors` 注入 `<c:spPr>`；导入在 `chartOptions()` 中从 `ser/spPr/solidFill/srgbClr@val` 还原系列颜色。
- 批注线程的 `resolved` 标记放在第一条 `CommentItem` 上（`isCommentResolved`），删除第一条时需要迁移；`@提及` 以显示名存入 `CommentItem.mentions`（显示名来自 `resolveUserName`，并通过 awareness 的 `user.name` 发布），实时通知写入 awareness 的 `mention` 字段（`to` 为 Yjs clientID，只在当前会话有效），接收端在 `containers/index.tsx` 用 `collectMentionNotices` 去重；离线提及在文档加载后用 `collectOfflineMentions` 扫描晚于 `excel-collab-mentions-seen:<doc guid>` 的批注，该时间戳只前进不后退，且取「当前时间」与「最新提及时间」的较大值，以防协作者时钟偏差导致重复提示。
- 批注编辑器使用受控的 react-aria `TextArea`；不要直接赋值 `textarea.value`。
- 跨列居中（`EHorizontalAlign.CENTER_CONTINUOUS`）由 worker 的 `centerAcrossSpan` 计算跨度：右侧连续、值为空且同为跨列居中的单元格；`renderCell` 内部按居中处理，填充色只画在本单元格。
