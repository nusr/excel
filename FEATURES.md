# Excel 功能清单

本文档基于 `packages/excel-collab/src` 源码梳理 Excel 功能覆盖情况，并记录实现方案与维护约定。

> 已实现的功能见 [README.md](./README.md) / [README_zh.md](./README_zh.md)。
>
> 最后更新：2026-12-22

## ✅ 已实现（v0.2.0 新增）

以下功能此前未实现，现已在 v0.2.0 中完成：

| 功能                 | 说明                                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 动态数组溢出         | 矩形数组常量与逐元素表达式溢出到相邻空单元格，占用或越界返回 `#SPILL!`                                                                                                                                                               |
| `LET` 函数           | 公式内局部命名，支持作用域嵌套、冲突检测                                                                                                                                                                                             |
| `LAMBDA` 函数        | 用户自定义闭包，捕获参数和创建时的作用域快照                                                                                                                                                                                         |
| 隐式交集 `A1#`       | 从锚点单元格溢出结果，错误传播，依赖变化时自动重算                                                                                                                                                                                   |
| 引用交集 / 并集      | 空格作为交集运算符、括号内逗号作为并集运算符；同表范围取重叠，多范围拼接                                                                                                                                                             |
| 循环引用检测（默认） | 检测到循环依赖返回 `#REF!`（迭代计算关闭时）                                                                                                                                                                                         |
| 迭代计算             | 工作簿设置 `{ enabled, maxIterations, maxChange }`；开启后对环内公式按 Gauss-Seidel 方式逐次求值，直到变化量小于阈值或达到迭代上限                                                                                                   |
| 外部工作簿引用       | Scanner 支持 `[Book.xlsx]Sheet1!A1` 裸写法与 `'[Book.xlsx]Sheet1'!A1` 带引号写法；`SheetReference.workbook` 字段传递到 `CellExpression`；Interpreter 遇到外部前缀时走 `CellDataMap.getExternalCell` 宿主只读快照，无快照返回 `#REF!` |
| 形状与文本框         | `DrawingElement` 新增 `type: 'shape'`（矩形 / 圆角矩形 / 椭圆 / 三角形 / 箭头等预设 + 文本框），SVG 渲染，复用浮动元素的移动 / 缩放 / 旋转 / 复制；导出 `AddShape` 并注入旋转与文字对齐，导入解析 `xdr:sp`                           |
| SmartArt             | 导入时识别 `graphicFrame` 内的 SmartArt 关系并降级为静态占位形状（保留位置与尺寸，可移动 / 删除，不提供结构编辑）                                                                                                                    |
| 保护哈希校验         | 现代 `sheetProtection` / `workbookProtection` 哈希新增 MD2、MD4、WHIRLPOOL 校验；无法验证的算法继续以不透明串保存并原样导出                                                                                                          |

## ✅ 已实现（Excel 函数与类型转换语义）

此前 P1 功能「完整的 Excel 函数与类型转换语义」已完成，覆盖层在 `formula/excelFunctions.ts`：

| 能力                      | 说明                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 标量函数动态数组广播      | 文本 / 数学 / 日期 / 财务等标量函数收到区域参数时逐元素广播并溢出（1×1 自动解包为标量，形状不匹配返回 `#VALUE!`）                                                   |
| Excel 隐式类型转换        | 算术与聚合的文本参数支持千分位、百分号、货币符号与日期时间文本（`="2024-01-15"+1` → 45307）；文本拼接数字按 General 格式保留 15 位有效数字                          |
| 日期序列号                | `DATEVALUE` / `TIMEVALUE` / `HOUR` / `MINUTE` / `SECOND` 自实现解析，不受时区影响；`YEAR` 等日期函数统一走「序列号 → 日期」管线                                     |
| 查找通配符与大小写        | `VLOOKUP` / `HLOOKUP` 精确匹配支持 `*` `?` 通配符与大小写不敏感；近似匹配按类型排序取最后一个 ≤ 目标的键                                                            |
| 条件函数通配符            | `COUNTIF` / `SUMIF(S)` / `AVERAGEIF(S)` / `MAXIFS` / `MINIFS` 支持 `*` `?` `~` 转义、大小写不敏感相等与数值宽松匹配；无匹配时返回 Excel 错误                        |
| 聚合函数的区域 / 参数二分 | 区域参数忽略文本、布尔与空单元格（`SUM` 直接文本参数报 `#VALUE!`）；`COUNT` / `COUNTA` / `MEDIAN` / `MODE` 等按 Excel 语义重新实现                                  |
| 遗留函数别名              | 补齐 FormulaJS 缺失的 `STDEV` / `VAR` / `MODE` / `RANK` / `PERCENTILE` / `QUARTILE` / `PERCENTRANK` / `COVARIANCE`                                                  |
| `TEXT` 对齐渲染           | `TEXT` 使用 numfmt 格式引擎，与单元格显示一致（`TEXT(45292,"yyyy-mm-dd")` → "2024-01-01"）                                                                          |
| 修正错误码与崩溃          | `LARGE` / `SMALL` 越界返回 `#NUM!`、`MODESNGL` 无众数返回 `#N/A`、`FLOOR` 符号规则、`REPT` 负数报错；`SUBSTITUTE` / `HLOOKUP` / `TEXT` 收到数字或数组不再抛原生异常 |

表驱动测试见 `formula/__tests__/interpreter/excelSemantics.test.ts`，以 Excel 计算结果为基准覆盖查找、统计、文本与日期函数。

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

**数据透视表（已实现）**

- 模型：新增共享集合 `pivotTables`（登记于 `protocol.ts#SHARED_KEYS`、`types/yjs.ts#YjsModelJson`、`util/util.ts#KEY_LIST`）；结构为 `{ id, name, source: IRange, target: IRange, headerRow, rowFields, colFields, valueFields, filterFields?, showGrandTotals?, refreshOnCalc? }`。`PivotTableManager` 实例化于 `Model`，提供 `createPivotTable / getPivotTables / updatePivotTable / refreshPivotTable / refreshPivotTablesForRange / deletePivotTable`。
- 计算：`util/pivot.ts#buildPivotTable` 是纯函数，接受源数据二维矩阵 + 字段配置，输出 header + body 的二维结果表。支持 rowFields / colFields / filterFields（=`<>/</<=/>=/contains`）、valueFields 多字段 + 多聚合（sum / count / counta / average / min / max）、Grand Totals 行。数值字符串用 `Number()` 容错，非数字自动跳过。
- 刷新：`refreshPivotTable(id)` 读源区域 → buildPivotTable → 用 `setCellValue` 写入 target 区域；`refreshPivotTablesForRange(range)` 在源数据范围内所有 pivot 上自动刷新（`refreshOnCalc === false` 的跳过）。Controller 层所有写操作走 `@transaction()`，`changeSet.add('pivotTables')` 通知 UI。
- 范围绑定：source / target 各自绑定到 root anchor `pivotSource:<id>` / `pivotTarget:<id>`，行列插入时自动平移；删除时用 `anchors.delete()` 清除。
- 导入导出：`PivotTableManager.fromJSON / deleteAll` 已实现；excelize `AddPivotTable / GetPivotTables` OOXML 映射待后续补齐（核心逻辑已在纯函数层就绪）。

### 可视化

**图表增强**

- 组合图（已实现）：`ChartDisplayOptions.seriesTypes?: ChartType[]` 按系列记录图表类型（柱 / 线 / 面积 / 饼 / 雷达 / 散点）；`Chart.tsx` 利用 Chart.js dataset-level `type` override（root `type` 取首 series 类型，后续 dataset 用自己的 `type` 字段），Cartesian series 共享同一对 `x/y scales`。导出 `sheetXml.ts#injectMixedChartTypes` 把单一 `<c:*Chart>` 按 series 分组拆开重写成多个 plotArea 分组；导入 `chartSeriesTypes()` 扫描 plotArea 所有分组，按 `<c:ser><c:idx val="N"/></c:ser>` 顺序重组为 `seriesTypes` 数组。

**形状、文本框、SmartArt**

- 形状 / 文本框（已实现）：`DrawingElement` 增加 `type: 'shape'` 与 `shapeType`（`rect` / `roundRect` / `ellipse` / `triangle` / `diamond` / 各方向箭头 / 五边形 / 六边形 / `chevron` / `star5` / `cloud` / `heart` / `textBox`）、`shapeText`、填充 / 线条 / 文字颜色、线宽、字号与粗斜体；`containers/FloatElement/Shape.tsx` 用 SVG 渲染并复用浮动元素的移动 / 缩放 / 旋转 / 复制。导出走 `AddShape`；excelize 不支持旋转与对齐，因此 `sheetXml.ts#injectShapeOptions` 再向 drawing XML 注入 `a:xfrm@rot`、`bodyPr@anchor` 与 `pPr@algn`。导入 `parseShapes()` 解析 `xdr:sp`（含 `spPr` / `style` 填充、线条、文字与 `xfrm@rot`）；无填充且无描边的矩形按文本框还原（excelize 对所有形状都写 `txBox="true"`，不能作为判据）。
- SmartArt（已实现导入降级）：结构复杂且 excelize 不支持编辑，导入时把带 `dgm:relIds` 的 `graphicFrame` 转成静态占位形状，保留位置与尺寸，可移动 / 删除，不提供结构编辑。

### 导入 / 导出

**MD2 / MD4 / WHIRLPOOL 保护哈希校验**

- `util/hash.ts` 的 `getLocalDigest()` 在 WebCrypto 之外补充本地摘要：MD5 / RIPEMD-160 复用 `@noble/hashes`，MD2 / MD4 / WHIRLPOOL 由 `util/legacyHashes.ts` 按 RFC 1319、RFC 1320、ISO/IEC 10118-3 实现（WebCrypto 与 `@noble/hashes` 均不提供）。
- 算法名加入 `util/password.ts#LOCAL_FALLBACK_ALGORITHMS` 后，`isModernAlgorithm()` 会让导入端不再把哈希标记为不支持，`verifyProtectionPassword()` 也能校验密码；无法验证的算法仍走 `!unsupported!` 不透明编码并原样导出。
- 迭代次数较大时放入 worker 中执行，避免阻塞 UI。

## 🧩 维护约定

- `CellMeta`（`hyperlink / comment / validation`）与样式分离：`util/cell.ts#splitCell`；仅格式粘贴与格式刷不会携带元数据。
- 冻结窗格不变量：`scroll.row >= freezeRow`、`scroll.col >= freezeCol`（`Controller.setScroll` 钳制），布局与命中测试均通过 `controller.getFreeze()` 取偏移；拆分窗格通过 `scroll.panes` 保存象限独立行列位置，布局、命中测试和 worker 均使用同一 pane key；拆分与冻结互斥。
- 手动输入的数据验证拦截统一走 `commitIfAllowed` / `isAllowedByValidation`（`canvas/shortcut.ts`）：列表规则同步判定，其他类型调用异步的 `controller.validateCellInput`（自定义公式在 worker 求值）；程序化写入不受限制。
- 新增共享集合（如 `conditionalFormats`）需同时登记：`protocol.ts#SHARED_KEYS`、`types/yjs.ts`、`util/util.ts#KEY_LIST`、`Model.ts` 中的 manager（`fromJSON / deleteAll`），区域用 `root.bindRange('cf:<id>', range)` 绑定。
- 缩放是控制器级 UI 状态（不持久化、不协作同步）：`Controller.getRowHeight / getColWidth`、geometry、worker `AxisSizes` 与 `renderCell` 都接收 `zoom`；回写行高列宽时必须除以 `zoom`（`MainCanvas`、`resize.ts`）。
- 工作表保护由 `@transaction` 装饰器统一拦截，豁免列表在 `controller/decorator.ts#PROTECTION_EXEMPT`（工作表管理、行高列宽、`setFreeze`、`protectSheet`、`fromJSON` 等）。
- 本地摘要算法集中在 `util/legacyHashes.ts`：新增算法须补 RFC/NIST 标准测试向量（`util/__tests__/hash.test.ts`），并加入 `util/hash.ts#LOCAL_DIGESTS` 与 `util/password.ts#LOCAL_FALLBACK_ALGORITHMS`。
- 画布事件处理器顺序（`containers/canvas/event/index.ts`）：分割线 → 表头缩放 → 填充柄 → 拖拽移动 → 选区；`MoveRangeHandler` 的命中带主要落在选区内侧（外扩 1px），否则会抢走对相邻单元格的点击。
- 新增 i18n key 必须同步到 14 个语言文件（`LocaleDictionary` 为必填）。
- excelize-wasm：`GetDataValidations()` 实际返回 `dataValidations`（与类型声明不同）；内联列表的 `Formula1` 需加引号 `"a,b"`；`data_bar` / 色阶的 `SetConditionalFormat` 必须传 `Criteria: '='`；没有读取条件格式 / 筛选条件 / 图表的 API，导入时用 `containers/Excel/sheetXml.ts` 解析工作表和表格 XML，导出时将 AutoFilter 条件注入相应 XML；`_xlnm._FilterDatabase` 定义名称在工作表循环之后处理，不能覆盖已解析出的 `filters`。
- 填充序列：日期列按 `numberFormat` 是否为日期格式判定，内置列表在 `util/fill.ts#FILL_LISTS`，宿主可用 `registerFillList` 扩展；显式序列由 `buildSeriesValues` 生成，趋势由 `buildTrendValues` 拟合（至少 2 个开头数值，等比要求同号非零，否则回退到普通序列）；`fillSeries` 只从数值起点填充并沿用起点样式。
- 选择性粘贴：内部复制走 `model/worksheet.ts#pasteRange`：先把旧的单一模式（`transpose` / `skipBlanks` / `add`…）规范化为「内容模式 + `PasteOptions`」，再由 `buildPastedCell` 生成单元格、`applyPasteOperation` 套用运算（非数字跳过）；只有不带任何开关的 `all` 才会真正剪切移动；外部 HTML / 文本粘贴在 `controller/clipboard.ts` 中同样先 `normalizePasteMode`，转置用 `transposeGrid`（转置时不应用行高列宽），有跳过空单元或运算时由 `writeGrid` 逐格写入，否则整块 `setCell`；并按 `CONTENT_ONLY_MODES`（只写内容、不改行高列宽与样式）与 `EXTERNAL_TEXT_IGNORED`（纯文本无法提供的模式）处理。运算相关工具函数在 `util/paste.ts`，内部与外部粘贴共用。
- 粘贴与条件格式：`pasteRange` 在改写任何单元格之前先用 `copyConditionalFormats` 读出源规则；`all` / `formats` 先 `clearConditionalFormats(目标区域)`（`subtractRect` 把部分覆盖的规则拆成最多 4 块），剪切时再清除源区域，然后写入副本；`allMergingConditionalFormats` 只追加不清除。凡调用 `pasteRange` 的控制器方法（`paste`、`pasteSpecial`、`moveRange`）都要把 `conditionalFormats` 加入 `changeSet`。
- 删除重复项复用排序的整行读写方式（只改动所选区域内的列），空行之间也互为重复；区域选择与标题判断与 `SortDialog` 相同（`getCurrentRegion` / `hasHeaderRow`）。扩展提示由 `util/sort.ts#getExpansionRegion` 决定（仅单列且向外生长后列数变多时出现），对话框切换范围时以区域为 `key` 重建列表，标题与勾选状态随之重置。
- 迭代计算：`parseFormula` 第 6 个参数 `ParseOptions` 包含 `relaxCycle` / `staleResolver`；`computeFormulas` 检测到 `RequestFormulas.iteration?.enabled` 时会构造 `createMutableCellDataMap` 副本并做多轮 Gauss-Seidel 松弛（每轮结束把新值写回副本，下一轮生效），收敛判定为 `maxNumericDelta < maxChangeThreshold`；未开启迭代时保持原 `#REF!` 行为不变。设置存储在 `excel:workbookSettings` 的 `TypedMap<{settings: WorkbookSettings}>` 里，由 `protocol.ts#toJSON / hydrateDocument` 和 `util/util.ts#KEY_LIST` 登记。
- 跨编辑器 / 跨文档粘贴：复制时 `buildClipboardSnapshot` 把选区内的 `CellMeta` 与裁剪后的条件格式（坐标为相对复制起点的偏移）写进 `CustomClipboardData.snapshot`；粘贴端 `clipboardId` 不一致时（即来自其他实例）不读源单元格，而是先走 HTML / 文本粘贴，再由 `parseClipboardSnapshot` 逐字段校验（来自剪贴板，按不可信数据处理：限定长度、颜色格式、运算符白名单、坐标范围）、`placeClipboardSnapshot` 按模式挑选字段并处理转置，最后 `model.applyClipboardSnapshot` 写入。携带规则与同实例粘贴一致：全部 / 边框除外 / 所有合并条件格式带全部元数据，批注 / 验证只带对应字段，全部 / 格式替换条件格式、所有合并条件格式追加；跳过空单元时不清除目标已有元数据。
- 查找替换：`ReplaceOptions.replacementStyle` 合并到命中单元格；查询为空时只有同时提供 `style` 才会执行纯格式替换，避免误改全表。
- 右键菜单作用于选区：`MainHandler.pointerDown` 在多单元格选区内的右键不重置选区（并清空双击计时）；新增右键菜单项若依赖选区请读取 `controller.getActiveRange()`。
- 工作表保护密码：只存 `WorksheetType.protectionHash`——旧式为 4 位十六进制（`legacyPasswordHash`），SHA 系列编码为 `ALG$spinCount$salt$hash`（`encodeModernProtectionHash`）；excelize 只接受明文密码且读取时返回空 `Password`，因此导出用 `injectProtectionPasswords` 写入 XML，导入用 `parseProtectionPassword` 从 XML 读取。同步的 `protectSheet(false)` 无法校验 SHA 哈希（返回 false），UI 统一走异步的 `unprotectSheet`；实际写入由 `setSheetProtection`（在 `PROTECTION_EXEMPT` 中）完成。`updateSheetInfo` 收到 `undefined` 会删除该键。测试环境 jsdom 无 `crypto.subtle`，`scripts/vitest.setup.ts` 用 `node:crypto` 的 `webcrypto` 补齐；100000 次迭代的异步摘要很慢，单元测试用 `createHash` 参考实现校验 excelize 向量，生产代码用小 spinCount 向量测试。
- `LET` / `LAMBDA`：解释器用 `interpreter.ts#scope` 保存绑定，`visitCellExpression` 先查作用域再查定义名称；名称只接受标识符或整列式 token（`A1` 这类单元格写法报 `#NAME?`），同一 `LET` 内重复名称报 `#VALUE!`，嵌套 `LET` 退出时恢复调用前的值。`LAMBDA` 返回 `LambdaFunction` 闭包（参数名、函数体、创建时的作用域快照），parser 的 `invocation()` 让「表达式后紧跟括号」产出 `InvokeExpression`，`visitCallExpression` 先查作用域里的闭包再走 `getFunction`；调用时参数个数不符、或把闭包当普通值参与运算 / 作为结果时返回 `#VALUE!`。`formula/bindings.ts#letNameSpans` 把 `LET` / `LAMBDA` 的绑定名及其引用整体视为文本，避免复制公式或插入行列时被当作区域改写。
- `A1#`：scanner 在单元格 token 之后产出 `SPILL` token（`#` 已从标识符字符集中移除），parser 在 `sheetRange()` 收尾处包成 `SpillExpression`；解释器通过可选的 `CellDataMap#getSpillRange` 取锚点尺寸，该实现由 `eval.ts#parseFormula` 用锚点公式的求值结果补齐，非溢出锚点返回 `#REF!`、锚点报错则原样传播。`interpretResult` 的多单元格区域结果、`=A1#` 都按区域溢出（原先返回 `#REF!`）；`bindings` 会把 `A1` 后的 `#` 记在 `references[].spill` 上，锚点被删除时连同 `#` 一起替换为 `#REF!`。
- 引用交集 / 并集：scanner 只在「引用性 token（`CELL` / `COLUMN` / `ROW` / `R1C1` / `SPILL` / `STRUCTURED_REFERENCE` / `)`）之后、且空格后面紧跟引用起始字符」时产出 `EMPTY_CHAR`，其余空白仍直接丢弃（`SUM( A1 , B1 )`、`A1 > 0` 不受影响），注意 `A1 (` 会被 `addIdentifier` 当成函数名，括号类交集请写成 `(A1) (B1)`。parser 的 `postUnary()` 先走 `intersection()` 再走 `invocation()`，空格连接的引用产出 `IntersectionExpression`；并集只在 `primary()` 的括号分支内解析，出现逗号时产出 `ReferenceListExpression`（单个表达式仍是 `GroupExpression`）。求值：交集要求两侧都是 `SheetRange` 且同表，取矩形重叠，无重叠或跨表返回 `#NULL!`，非区域操作数返回 `#VALUE!`；并集把各操作数展开成矩阵后按行拼接（列宽不同用 `null` 补齐），可直接作为 `SUM` 等函数的参数。
- 外部工作簿引用：scanner 在 `[` 分支里先尝试 `scanWorkbookPrefix()` 消费 `[Book.xlsx]`（包括裸形式和引号内形式），匹配成功后将其暂存到 `pendingWorkbook`，紧随的 sheet 名（标识符或引号字符串）由 `addSheetName()` 一并挂到 `SheetReference.workbook`；否则回退到 structuredReference。`Parser` 接收 scanner 的 `sheetReferences` 数组作为可选构造参数，`sheetRange()` 按 SHEET_NAME token 顺序从 `sheetRefs` 里取 workbook 挂到 `CellExpression.workbook`。`Interpreter.visitCellExpression` 先检查 workbook 前缀，存在时走 `CellDataMap.getExternalCell(workbook, sheetName, cellRef)` 委托给宿主只读快照——返回 `undefined` 则抛 `#REF!`，返回的 `IRange` 会被包成 `SheetRange` 用于后续区域处理。
- 图表导出：excelize 只写坐标轴范围与刻度（`scaling/min|max`、`majorUnit`），系列填充由 `sheetXml.ts#injectSeriesColors` 注入 `<c:spPr>`；导入在 `chartOptions()` 中从 `ser/spPr/solidFill/srgbClr@val` 还原系列颜色。
- 形状 / 文本框：模型字段全部可选（`shapeType` 必填），`model/drawing.ts#validateDrawing` 用 `SHAPE_TYPES` 白名单校验；新增预设需同时补 `types/model.ts#SHAPE_TYPES`、`util/constant.ts#SHAPE_TYPE_LIST`（插入菜单与设置对话框）、`FloatElement/Shape.tsx` 的几何与 `sheetXml.ts#SHAPE_PRESETS`（导入映射）。导出时 `AddShape` 只接受预设几何名，`textBox` 映射为无填充无描边的 `rect`；导入无填充 + 无描边的矩形即视为文本框。`injectShapeOptions` 按 drawing XML 中 `xdr:sp` 的出现顺序对齐 `model.drawings` 的同表顺序，因此不要调整导出循环的分组方式。
- 批注线程的 `resolved` 标记放在第一条 `CommentItem` 上（`isCommentResolved`），删除第一条时需要迁移；`@提及` 以显示名存入 `CommentItem.mentions`（显示名来自 `resolveUserName`，并通过 awareness 的 `user.name` 发布），实时通知写入 awareness 的 `mention` 字段（`to` 为 Yjs clientID，只在当前会话有效），接收端在 `containers/index.tsx` 用 `collectMentionNotices` 去重；离线提及在文档加载后用 `collectOfflineMentions` 扫描晚于 `excel-collab-mentions-seen:<doc guid>` 的批注，该时间戳只前进不后退，且取「当前时间」与「最新提及时间」的较大值，以防协作者时钟偏差导致重复提示。
- 批注编辑器使用受控的 react-aria `TextArea`；不要直接赋值 `textarea.value`。
- 跨列居中（`EHorizontalAlign.CENTER_CONTINUOUS`）由 worker 的 `centerAcrossSpan` 计算跨度：右侧连续、值为空且同为跨列居中的单元格；`renderCell` 内部按居中处理，填充色只画在本单元格。
- 动态数组溢出：`dynamicArray.ts` 管理 spill 区域的分配与冲突检测，`expression.ts` 新增多单元格结果的传播；`computeFormulas` 遇到数组常量或逐元素表达式时，自动计算溢出范围并写入 spill 单元格。溢出单元格标记为只读，公式只存在于锚点。
- Excel 函数语义覆盖层在 `formula/excelFunctions.ts`（经 `functions.ts#LOCAL_FUNCTIONS` 注册，优先于 FormulaJS）：标量函数通过 `broadcast` 包装逐元素广播（1×1 解包、形状不匹配 `#VALUE!`）；聚合与查找函数不广播、自行区分「区域参数忽略文本 / 直接参数强制转换」；日期函数一律先归一化为序列号（`serialFromParts` 用 numfmt 的 `dateToSerial`，FormulaJS 自带的受 1900 年 LMT 时区偏移影响）；条件族匹配器支持 `*` `?` `~` 转义与大小写不敏感相等。新增覆盖函数时按「标量 → `BROADCAST_OVERRIDES`，区域感知 → `PLAIN_OVERRIDES`，纯别名 → `ALIASES`」归类注册。
