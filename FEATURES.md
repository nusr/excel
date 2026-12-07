# Excel 功能清单

本文档基于 `packages/excel-collab/src` 源码梳理，列出已实现与未实现的 Excel 功能，并给出剩余功能的难度评估。

> [README.md](./README.md) / [README_zh.md](./README_zh.md) 的功能列表已与本文档同步：尚未实现的条目（迷你图、导出 PDF）以 `[ ]` 标注。
>
> 最后更新：2026-12-07

## ✅ 已实现

### 文件与协作

- 新建文件、重命名文件（菜单栏 File）
- 基于 Yjs 的实时协作，显示协作者光标/选区与名称（`containers/canvas/Collaboration.tsx`）
- 稳定的用户显示名：宿主可通过 `<Excel userName>` 传入，否则自动生成并保存在 localStorage，跨会话保持不变；用于批注作者、@提及与协作者标签
- 批注 @提及：在线协作者可实时收到 toast，离线协作者下次打开文档时收到汇总提示；宿主还可通过用户目录提供站外收件人，并监听 `mention` 事件接入邮件 / IM 通知
- 只读模式（`setReadOnly`）
- 导入：`.xlsx` / `.xlsm` / `.xlam` / `.xltm` / `.xltx` / `.csv`
  - 导入内容：单元格值、公式、样式（含缩进、文字旋转、全部对齐方式含跨列居中）、合并单元格、行高/列宽、隐藏行列、工作表标签颜色、定义名称、自动筛选范围与筛选条件、超链接（外部 / 内部）、批注、全部类型的数据验证、冻结窗格、条件格式（单元格值 / 色阶 / 数据条）、工作表保护状态与密码哈希（旧式 16 位及 SHA-1 / 256 / 384 / 512）、浮动图片、从 drawing / chart XML 读取的图表
- 导出：`xlsx` / `xlsm` / `xlam` / `xltm` / `xltx` / `csv`（CSV 带 BOM）
  - 导出内容：单元格值、公式、样式（含缩进、文字旋转、全部对齐方式含跨列居中）、合并单元格、行高/列宽、隐藏行列、工作表标签颜色、定义名称、自动筛选范围与筛选条件、超链接（外部 / 内部）、批注、全部类型的数据验证、冻结窗格、条件格式、工作表保护（原样写回旧式或 SHA 密码哈希）、图表（折线 / 柱状 / 饼 / 散点 / 雷达 / 环形 / 气泡）、浮动图片

### 编辑

- 单元格输入、双击/回车进入编辑、公式栏编辑
- 撤销 / 重做
- 复制 / 剪切 / 粘贴（工具栏、右键菜单、快捷键、系统剪贴板，带复制虚线框）；与 Excel 一样，普通粘贴会带上源区域的条件格式并替换目标区域原有规则（部分覆盖的规则自动拆分保留未覆盖部分），剪切粘贴与拖拽移动会把规则一起移走
- 选择性粘贴：仅粘贴值 / 仅粘贴格式（右键菜单直达），以及与 Excel 一致的「选择性粘贴…」对话框：粘贴内容（全部、公式、值、格式、批注、验证、边框除外、列宽、公式和数字格式、值和数字格式、所有合并条件格式、粘贴链接）× 运算（无 / 加 / 减 / 乘 / 除）× 跳过空单元 × 转置可自由组合（`controller.pasteSpecial(mode, options)`），从其他应用复制的 HTML / 纯文本同样支持这些开关；「全部」「格式」会替换目标区域的条件格式，「所有合并条件格式」则把源区域内的规则裁剪、平移（转置时交换行列）后追加到目标区域；粘贴到另一个编辑器实例或另一个文档时，同样会按所选模式带上批注、数据验证、超链接与条件格式（复制时随剪贴板附带一份快照，粘贴端校验后还原）
- 格式刷（工具栏，选中目标区域后自动应用，Esc 取消）
- 删除单元格内容（Backspace / Delete）
- 选区：单元格、拖拽区域、整行、整列、全选（Ctrl/Cmd + A）、Shift + 方向键扩选
- 键盘导航：Enter、Tab、方向键、Ctrl/Cmd + 方向键翻页、Home、Ctrl/Cmd + Home / End
- 向下 / 向右填充（Ctrl/Cmd + D / R）、F2 进入编辑
- 填充柄：拖拽选区右下角小方块自动填充（数字等差、日期按日 / 月 / 年步进、星期 / 月份 / 季度等内置列表（中英文）、`registerFillList` 注册自定义列表、文本尾号递增 / 递减、公式相对引用平移、向上 / 向左反向填充、其余循环复制）
- 填充「序列…」对话框（右键菜单）：按行 / 按列，等差 / 等比 / 日期（日 / 工作日 / 月 / 年），步长值与终止值；「预测趋势」按开头已有数值做最小二乘拟合（等差为直线、等比为指数），并用拟合值替换原值（`controller.fillSeries`）
- 拖拽移动单元格区域：拖动选区边框把内容（含格式、元数据）搬到新位置
- 在多单元格选区内右键会保留选区，右键菜单中的排序 / 序列 / 条件格式 / 数据验证等均作用于整个选区
- 查找与替换（Ctrl/Cmd + F / H、工具栏按钮）：区分大小写、整单元格匹配、搜索公式、搜索整个工作簿、普通 / 通配符（`*` `?`）/ 正则三种模式、按格式查找（取活动单元格格式作为过滤条件，可单独使用或与文本组合）、按格式替换（取活动单元格格式作为替换格式，可与文本替换组合，也可只换格式）、上一个 / 下一个、替换 / 全部替换
- 超链接：插入 / 编辑 / 打开（右键菜单），蓝色下划线渲染，Ctrl/Cmd + 点击打开，悬停提示；支持 `#Sheet1!A1` 形式的内部跳转
- 批注线程：插入 / 回复 / 编辑单条 / 删除单条 / 删除全部（右键菜单打开面板），记录作者与时间，线程可标记为已解决 / 重新打开；回复时可点选在线协作者或宿主提供的外部用户目录成员插入 `@提及`，在线协作者通过 awareness 收到 toast，离线时下次打开文档会收到汇总提示；外部收件人通过控制器 `mention` 事件交给宿主处理（编辑器不直接发送邮件 / IM）；提及在线程中高亮显示；单元格右上角显示红色标记（已解决为灰色），悬停显示内容；兼容旧的纯文本批注
- 数据验证：下拉列表（逗号分隔值或区域引用，活动单元格显示下拉箭头）、整数、小数、日期、文本长度（介于 / 不介于 / 等于 / 不等于 / 大于 / 小于 / 大于等于 / 小于等于，边界可为常量或单元格引用）、自定义公式（在 worker 中求值）；手动输入不满足规则会被拒绝并提示
- 公式自动补全：输入 `=su` 弹出函数名列表（↑ / ↓ 选择，Tab / Enter 接受），光标位于函数括号内时显示参数签名提示；编辑时公式中的单元格 / 区域引用与网格中的引用框以不同颜色标记，光标所在参数的引用框加粗
- 合并单元格：合并后居中、合并单元格、合并内容；取消合并

### 格式

- 字体、字号、字体颜色、填充颜色
- 粗体、斜体、删除线、下划线（单下划线 / 双下划线）
- 水平对齐（左 / 中 / 右 / 两端对齐 / 分散对齐 / 填充 / 跨列居中）、垂直对齐（上 / 中 / 下）；跨列居中把文字居中显示在该单元格及其右侧连续的空白同对齐单元格之上，不合并单元格
- 缩进（增加 / 减少）
- 文字旋转（±45°、±90°）和竖排文字（Excel 的 255° 堆叠方向）
- 自动换行
- 边框：上/下/左/右/所有/外框/粗外框/无边框，可选线条颜色与线型（含 12 种常规线型、斜线及对角线）
- 数字格式：常规、数字、千分位、货币、百分比、科学计数、分数、日期、时间、自定义格式代码
- 条件格式（右键菜单「条件格式…」）：单元格值规则（比较运算符 + 覆盖样式）、双色 / 三色色阶、数据条；规则存入共享模型并随协作同步

### 行、列与工作表

- 插入行（上方/下方）、插入列（左侧/右侧）、删除行/列
- 隐藏 / 取消隐藏行列
- 通过对话框设置行高、列宽；拖拽表头边界调整行高 / 列宽，双击边界自动适配
- 冻结窗格：在活动单元格 / 行表头 / 列表头右键「冻结窗格」，冻结首 N 行 / 首 M 列，取消冻结；冻结分割线可拖拽到其他行 / 列边界重新冻结，拖回表头取消
- 缩放：工具栏缩放下拉（50%–200%）、Ctrl/Cmd + `=` / `-` / `0`，范围 25%–400%；只影响显示，行高列宽按未缩放值存储
- 底部栏追加指定数量的行
- 工作表：新增、删除、重命名、隐藏、取消隐藏、标签颜色、复制、左移 / 右移、拖拽排序
- 工作表保护：标签右键「保护工作表 / 撤销保护」，可选设置密码（存储 Excel 旧式 16 位哈希）；从 xlsx 导入的 SHA-1 / 256 / 384 / 512 哈希（salt + spinCount）用 WebCrypto 异步校验（`controller.unprotectSheet`），与 Excel / excelize 互通；受保护时锁定单元格不可编辑，明确解锁的单元格仍可编辑
- 单元格锁定 / 解锁：右键菜单切换 `locked` 样式；在受保护工作表上按操作影响范围检查锁定状态
- 分列：右键菜单支持分隔符和固定宽度两种方式；支持引号限定符、连续分隔符合并，目标区域有内容或锁定单元格时拒绝覆盖

### 数据

- 自动筛选（AutoFilter）
  - 按值筛选（含搜索）、按颜色筛选（填充色/字体色）
  - 数字 / 文本条件筛选，支持两个条件的 与 / 或 组合
  - 运算符：等于、不等于、包含、不包含、开头是、结尾是、大于、大于等于、小于、小于等于、介于、不介于、为空、不为空
  - 清除单列筛选、清除全部筛选
- 排序：单列升序 / 降序（右键菜单、筛选面板）、「自定义排序…」对话框多列排序（逐列添加排序键，各自升 / 降序）；自动识别筛选区域 / 选区 / 连续数据区域及表头行
- 删除重复项（右键菜单「删除重复项…」）：作用于选区或活动单元格所在的连续数据区域；选区只有一列且旁边还有数据时，像 Excel 一样可选「扩展选定区域」（默认）或「以当前选定区域删除」；可勾选参与比较的列与「数据包含标题」，按显示文本且不区分大小写比较，保留首行并上移其余行，提示删除的行数；包含合并单元格时拒绝执行
- 定义名称（名称框，大小写不敏感）
- 跨工作簿复制 / 移动工作表：复制单元格内容、公式、格式、合并区域、条件格式、绘图、筛选和行列尺寸；工作表引用公式会改写为新表名

### 公式

- 自研 Scanner → Parser → Interpreter，在 Web Worker 中计算
- 函数由 FormulaJS 提供（含 `NORM.DIST` 等带点名称，兼容 `_xlfn.` / `_xlws.` 前缀）
- `IF`、`CHOOSE`、`IFERROR`、`IFNA` 短路求值
- `INDEX`、`OFFSET`、`INDIRECT` 可返回引用
- 算术、比较、连接（`&`）、百分号、科学计数、转义字符串
- A1 与 R1C1 引用、绝对/相对引用、跨工作表引用（含带引号的表名）
- 矩形数组常量（如 `{1,2;3,4}`）
- 错误值：`#REF!`、`#NAME?`、`#VALUE!`、`#NUM!`、`#DIV/0!`、`#N/A`、`#NULL!`
- 循环引用检测（返回 `#REF!`）、跨所有工作表重算

### 图表与图片

- 插入图表：折线图、柱状图、饼图、散点图、雷达图、极坐标面积图（类型定义中另有 bubble、doughnut）
- 图表：修改标题、选择数据区域、更改图表类型
- 浮动图片：插入、旋转
- 浮动元素：移动、缩放、重置大小、复制/剪切/粘贴、创建副本、另存为图片、删除
- XLSX 图表导入：解析工作表 drawing 关系、图表类型、锚点位置与数据范围；当前导入范围为一张表内的连续单元格引用

### 其他

- 快捷键：Ctrl/Cmd + B / I / U / 5（删除线）/ Z / Y / A / D / R / F / H / `=` / `-` / `0` / Home / End、Shift + 方向键、F2、Home、Esc
- 单元格右键菜单、工作表标签右键菜单、浮动元素右键菜单
- 深色模式
- 国际化：14 种语言（ar-EG、ar-SA、de-DE、en-US、es-ES、fr-FR、it-IT、ja-JP、ko-KR、nl-NL、pt-BR、pt-PT、zh-CN、zh-HK），按需加载
- OffscreenCanvas 渲染、页面内多个编辑器实例

## ❌ 未实现

### 数据

- 条件格式的更多规则（图标集、前 N 项 / 高于平均值、重复值、公式规则；单元格值 / 色阶 / 数据条已支持）
- 数据透视表
- 分组 / 分级显示（大纲）
- 快速填充
- 表格（Table / ListObject）

### 视图与格式

- 真正的拆分窗格（两组独立滚动位置；目前以可拖拽的冻结分割线替代）
- 单元格样式 / 主题样式

### 公式

- 动态数组溢出（Spill）及逐元素数组运算
- 引用并集（`,`）/ 交集（空格）运算符
- 外部工作簿引用
- 结构化表引用（`Table1[Col]`）
- 迭代计算（允许循环引用）
- 完整的 Excel 函数与类型转换语义（受 FormulaJS 限制）

### 可视化

- 迷你图（Sparklines）
- 形状、文本框、SmartArt
- 更多图表类型与图表细节设置（坐标轴、图例、数据标签等）

### 导入 / 导出与其他

- XLSX 导出极坐标面积图（excelize 无对应类型，导出时跳过）
- 导出 PDF、打印 / 打印预览、页面设置
- 工作簿保护（结构 / 窗口）
- MD2 / MD4 / MD5 / RIPEMD / WHIRLPOOL 保护哈希的校验（WebCrypto 不支持，导入此类文件时只保留受保护状态；旧式与 SHA 系列已支持）
- 宏 / VBA 执行（xlsm 仅作为文件格式支持）

## 🧩 维护约定

- `CellMeta`（`hyperlink / comment / validation`）与样式分离：`util/cell.ts#splitCell`；仅格式粘贴与格式刷不会携带元数据。
- 冻结窗格不变量：`scroll.row >= freezeRow`、`scroll.col >= freezeCol`（`Controller.setScroll` 钳制），布局与命中测试均通过 `controller.getFreeze()` 取偏移。
- 手动输入的数据验证拦截统一走 `commitIfAllowed` / `isAllowedByValidation`（`canvas/shortcut.ts`）：列表规则同步判定，其他类型调用异步的 `controller.validateCellInput`（自定义公式在 worker 求值）；程序化写入不受限制。
- 新增共享集合（如 `conditionalFormats`）需同时登记：`protocol.ts#SHARED_KEYS`、`types/yjs.ts`、`util/util.ts#KEY_LIST`、`Model.ts` 中的 manager（`fromJSON / deleteAll`），区域用 `root.bindRange('cf:<id>', range)` 绑定。
- 缩放是控制器级 UI 状态（不持久化、不协作同步）：`Controller.getRowHeight / getColWidth`、geometry、worker `AxisSizes` 与 `renderCell` 都接收 `zoom`；回写行高列宽时必须除以 `zoom`（`MainCanvas`、`resize.ts`）。
- 工作表保护由 `@transaction` 装饰器统一拦截，豁免列表在 `controller/decorator.ts#PROTECTION_EXEMPT`（工作表管理、行高列宽、`setFreeze`、`protectSheet`、`fromJSON` 等）。
- 画布事件处理器顺序（`containers/canvas/event/index.ts`）：分割线 → 表头缩放 → 填充柄 → 拖拽移动 → 选区；`MoveRangeHandler` 的命中带主要落在选区内侧（外扩 1px），否则会抢走对相邻单元格的点击。
- 新增 i18n key 必须同步到 14 个语言文件（`LocaleDictionary` 为必填）。
- excelize-wasm：`GetDataValidations()` 实际返回 `dataValidations`（与类型声明不同）；内联列表的 `Formula1` 需加引号 `"a,b"`；`data_bar` / 色阶的 `SetConditionalFormat` 必须传 `Criteria: '='`；没有读取条件格式 / 筛选条件 / 图表的 API，导入时用 `containers/Excel/sheetXml.ts` 直接解析 `xl/worksheets/sheetN.xml`，导出时 `injectAutoFilters` 把筛选条件注入 XML；`_xlnm._FilterDatabase` 定义名称在工作表循环之后处理，不能覆盖已解析出的 `filters`。
- 填充序列：日期列按 `numberFormat` 是否为日期格式判定，内置列表在 `util/fill.ts#FILL_LISTS`，宿主可用 `registerFillList` 扩展；显式序列由 `buildSeriesValues` 生成，趋势由 `buildTrendValues` 拟合（至少 2 个开头数值，等比要求同号非零，否则回退到普通序列）；`fillSeries` 只从数值起点填充并沿用起点样式。
- 选择性粘贴：内部复制走 `model/worksheet.ts#pasteRange`：先把旧的单一模式（`transpose` / `skipBlanks` / `add`…）规范化为「内容模式 + `PasteOptions`」，再由 `buildPastedCell` 生成单元格、`applyPasteOperation` 套用运算（非数字跳过）；只有不带任何开关的 `all` 才会真正剪切移动；外部 HTML / 文本粘贴在 `controller/clipboard.ts` 中同样先 `normalizePasteMode`，转置用 `transposeGrid`（转置时不应用行高列宽），有跳过空单元或运算时由 `writeGrid` 逐格写入，否则整块 `setCell`；并按 `CONTENT_ONLY_MODES`（只写内容、不改行高列宽与样式）与 `EXTERNAL_TEXT_IGNORED`（纯文本无法提供的模式）处理。运算相关工具函数在 `util/paste.ts`，内部与外部粘贴共用。
- 粘贴与条件格式：`pasteRange` 在改写任何单元格之前先用 `copyConditionalFormats` 读出源规则；`all` / `formats` 先 `clearConditionalFormats(目标区域)`（`subtractRect` 把部分覆盖的规则拆成最多 4 块），剪切时再清除源区域，然后写入副本；`allMergingConditionalFormats` 只追加不清除。凡调用 `pasteRange` 的控制器方法（`paste`、`pasteSpecial`、`moveRange`）都要把 `conditionalFormats` 加入 `changeSet`。
- 删除重复项复用排序的整行读写方式（只改动所选区域内的列），空行之间也互为重复；区域选择与标题判断与 `SortDialog` 相同（`getCurrentRegion` / `hasHeaderRow`）。扩展提示由 `util/sort.ts#getExpansionRegion` 决定（仅单列且向外生长后列数变多时出现），对话框切换范围时以区域为 `key` 重建列表，标题与勾选状态随之重置。
- 跨编辑器 / 跨文档粘贴：复制时 `buildClipboardSnapshot` 把选区内的 `CellMeta` 与裁剪后的条件格式（坐标为相对复制起点的偏移）写进 `CustomClipboardData.snapshot`；粘贴端 `clipboardId` 不一致时（即来自其他实例）不读源单元格，而是先走 HTML / 文本粘贴，再由 `parseClipboardSnapshot` 逐字段校验（来自剪贴板，按不可信数据处理：限定长度、颜色格式、运算符白名单、坐标范围）、`placeClipboardSnapshot` 按模式挑选字段并处理转置，最后 `model.applyClipboardSnapshot` 写入。携带规则与同实例粘贴一致：全部 / 边框除外 / 所有合并条件格式带全部元数据，批注 / 验证只带对应字段，全部 / 格式替换条件格式、所有合并条件格式追加；跳过空单元时不清除目标已有元数据。
- 查找替换：`ReplaceOptions.replacementStyle` 合并到命中单元格；查询为空时只有同时提供 `style` 才会执行纯格式替换，避免误改全表。
- 右键菜单作用于选区：`MainHandler.pointerDown` 在多单元格选区内的右键不重置选区（并清空双击计时）；新增右键菜单项若依赖选区请读取 `controller.getActiveRange()`。
- 工作表保护密码：只存 `WorksheetType.protectionHash`——旧式为 4 位十六进制（`legacyPasswordHash`），SHA 系列编码为 `ALG$spinCount$salt$hash`（`encodeModernProtectionHash`）；excelize 只接受明文密码且读取时返回空 `Password`，因此导出用 `injectProtectionPasswords` 写入 XML，导入用 `parseProtectionPassword` 从 XML 读取。同步的 `protectSheet(false)` 无法校验 SHA 哈希（返回 false），UI 统一走异步的 `unprotectSheet`；实际写入由 `setSheetProtection`（在 `PROTECTION_EXEMPT` 中）完成。`updateSheetInfo` 收到 `undefined` 会删除该键。测试环境 jsdom 无 `crypto.subtle`，`scripts/vitest.setup.ts` 用 `node:crypto` 的 `webcrypto` 补齐；100000 次迭代的异步摘要很慢，单元测试用 `createHash` 参考实现校验 excelize 向量，生产代码用小 spinCount 向量测试。
- 批注线程的 `resolved` 标记放在第一条 `CommentItem` 上（`isCommentResolved`），删除第一条时需要迁移；`@提及` 以显示名存入 `CommentItem.mentions`（显示名来自 `resolveUserName`，并通过 awareness 的 `user.name` 发布），实时通知写入 awareness 的 `mention` 字段（`to` 为 Yjs clientID，只在当前会话有效），接收端在 `containers/index.tsx` 用 `collectMentionNotices` 去重；离线提及在文档加载后用 `collectOfflineMentions` 扫描晚于 `excel-collab-mentions-seen:<doc guid>` 的批注，该时间戳只前进不后退，且取「当前时间」与「最新提及时间」的较大值，以防协作者时钟偏差导致重复提示 react-aria 的 `TextArea` 内部受控，不要直接赋值 `textarea.value`。
- 跨列居中（`EHorizontalAlign.CENTER_CONTINUOUS`）由 worker 的 `centerAcrossSpan` 计算跨度：右侧连续、值为空且同为跨列居中的单元格；`renderCell` 内部按居中处理，填充色只画在本单元格。

## 🛠 剩余未实现功能难度分级

评估依据：现有样式管线（`StyleType` → `canvas/util.ts` 渲染 → `excelizeStyle.ts` 导入导出）、剪贴板（`controller/clipboard.ts`、`model/worksheet.ts#pasteRange`）、声明式快捷键表（`canvas/shortcut.ts#keyboardEventList`）、画布事件处理器（`containers/canvas/event/`）以及 `excelize-wasm` 已提供的 API。

### 🟠 中等（2–4 天）

| 功能                                                               | 说明                                                                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| 条件格式更多规则（图标集、前 N 项 / 高于平均值、重复值、公式规则） | 当前支持单元格值、双色 / 三色色阶和数据条；新增规则需扩展 `ConditionalFormatRule`、渲染、导入导出和对话框     |
| 真正的拆分窗格（两组独立滚动）                                     | 在可拖拽冻结分割线之上为每个象限维护独立 `scroll`，影响 geometry、`getHitInfo`、worker `visibleAxis` 与滚动条 |

### 🔴 较难（1 周以上）

- 动态数组溢出（Spill）与逐元素数组运算
- 引用并集 / 交集运算符、外部工作簿引用、结构化表引用、迭代计算、完整的 Excel 函数与类型转换语义
- 数据透视表
- 表格（Table / ListObject）、快速填充
- 旧哈希算法（MD4 / MD5 / RIPEMD / WHIRLPOOL）的保护校验：需自带哈希实现
- 分组 / 分级显示（大纲）
- 迷你图、形状 / 文本框 / SmartArt、更多图表类型与细节设置（坐标轴、图例、数据标签）
- 导出 PDF、打印 / 打印预览、页面设置
- 宏 / VBA 执行
- 单元格样式 / 主题样式（涉及渲染与导入导出的大范围改动）
- 工作簿级保护（结构 / 窗口）
- XLSX 导出极坐标面积图：excelize 无对应图表类型，除非自行写入 chart XML，否则只能跳过

## 🔧 未实现功能实现方案

通用落地清单（每项功能都按此检查）：

1. **模型**：在 `types/model.ts` 定义类型；需要协作同步的新集合按「维护约定」登记到 `protocol.ts#SHARED_KEYS`、`types/yjs.ts`、`util/util.ts#KEY_LIST` 与 `Model.ts` 的 manager，区域用 `root.bindRange` 绑定，以便插入 / 删除行列时自动平移。
2. **控制器**：写操作放在 `Controller.ts` 的 `@transaction` 方法中（自动获得撤销 / 重做、`changeSet`、工作表保护拦截），UI 只调用控制器。
3. **渲染**：单元格级效果在 worker 侧 `canvas/offScreenWorker.ts` + `canvas/util.ts#renderCell` 实现；浮动对象走 `drawings` + `containers/FloatElement/`。
4. **导入导出**：优先用 excelize-wasm API（`importExcel.ts` / `exportExcel.ts`）；excelize 不能读取的部分用 `containers/Excel/sheetXml.ts` 直接解析 / 注入 XML。
5. **UI 与 i18n**：对话框放在 `containers/canvas/dialogs/`，统一使用 `react-aria-components` 封装组件；新增 key 同步到 14 个语言文件。
6. **测试**：控制器 / 模型 / 导入导出写在就近 `__tests__/`（含 xlsx 往返用例），交互流程补充 `e2e/`。

### 数据

**条件格式更多规则**

- 模型：扩展 `ConditionalFormatRule` 联合类型：`{ type: 'top10'; rank; percent?; bottom?; style }`、`{ type: 'aboveAverage'; below?; equal?; stdDev?; style }`、`{ type: 'duplicateValues'; unique?; style }`、`{ type: 'expression'; formula; style }`、`{ type: 'iconSet'; iconSet; thresholds; reverse?; showValue? }`。
- 计算：在 `util/conditionalFormat.ts` 把 `RangeStats` 扩展为按规则惰性计算（排序后的数值、均值 / 标准差、值出现次数）；worker 的 `statsCache` 继续按规则缓存，`renderChange` 时失效。公式规则需要逐单元格求值，放在公式 worker 中计算后把命中结果（`Set<cellKey>`）随渲染数据下发，规则内的相对引用用 `formula/bindings.ts#shiftFormulaReferences` 按偏移平移。
- 渲染：图标集在 `renderCell` 中于文本左侧绘制内置图标（Canvas 路径即可，不依赖图片资源），`showValue: false` 时只画图标。
- UI：`ConditionalFormatDialog` 的 `KINDS` 增加对应类型和参数表单。
- 导入导出：`sheetXml.ts` 的 `cfRule` 解析补充 `top10` / `aboveAverage` / `duplicateValues` / `expression` / `iconSet`；导出用 `SetConditionalFormat` 的对应 `Type`（`top`、`bottom`、`average`、`duplicate`、`unique`、`formula`、`icon_set`），并补往返测试。
- 剪贴板：`util/clipboardSnapshot.ts#parseClipboardSnapshot` 为新类型增加白名单校验。

**数据透视表**

- 模型：新增共享集合 `pivotTables`：`{ id, source: IRange, target: { sheetId, row, col }, rows: number[], cols: number[], values: { col, agg: 'sum'|'count'|'average'|'max'|'min' }[], filters }`。
- 计算：在 `util/pivot.ts` 实现纯函数「源数据 → 分组汇总二维表」，便于单测；控制器 `refreshPivotTable(id)` 把结果写入目标区域，并把目标区域标记为只读输出（编辑时提示）。源数据变化后先提供手动「刷新」，再考虑基于 `changeSet` 自动刷新。
- UI：右侧字段面板（行 / 列 / 值 / 筛选四个拖放区），用 react-aria 的 `ListBox` + 拖放支持。
- 导入导出：excelize 提供 `AddPivotTable` / `GetPivotTables`，字段可直接映射；导出前先写入缓存数据区域。

**分组 / 分级显示（大纲）**

- 模型：扩展 `CustomItem` 为 `{ len, isHide, outlineLevel?, collapsed? }`，复用 `customHeight` / `customWidth` 集合，无需新增共享键。
- 控制器：`groupRows / ungroupRows / groupCols / ungroupCols / toggleOutline(level)`，折叠时批量设置 `isHide`，展开时只恢复因折叠而隐藏的行列（需要与手动隐藏区分，可记录 `hiddenByOutline`）。
- 渲染：在行列表头外侧预留大纲栏，`geometry.ts` 增加偏移；绘制层级线和 `+ / −` 按钮，点击命中在 `containers/canvas/event/` 新增 `OutlineHandler`。
- 导入导出：excelize 的 `GetRowOutlineLevel / SetRowOutlineLevel`、`GetColOutlineLevel / SetColOutlineLevel`。

**快速填充（Flash Fill）**

- 算法：在 `util/flashFill.ts` 实现基于示例的字符串程序推导：把输出拆成「源列子串（按分隔符 / 位置 / 大小写变换）+ 常量」的组合，枚举候选程序，保留与所有示例一致的程序，取最简单的一个应用到其余行。
- 控制器：`flashFill(range)` 以当前列已填写的行为示例、相邻列为输入；无唯一解时提示而不写入。
- 交互：`Ctrl/Cmd + E` 快捷键注册到 `canvas/shortcut.ts#keyboardEventList`，右键菜单增加入口。

**表格（Table / ListObject）**

- 模型：新增共享集合 `tables`：`{ id, name, range, headerRow, totalRow, style, columns: { name, totalFunction? }[] }`，区域用 `bindRange` 绑定。
- 行为：插入表格时自动开启筛选；在表格正下方 / 右侧输入时自动扩展区域；表名注册到定义名称体系，供结构化引用使用。
- 渲染：在 worker 里按条纹样式计算底色（作为条件格式之前的基础样式）。
- 导入导出：excelize 的 `AddTable / GetTables`。

### 视图与格式

**真正的拆分窗格**

- 模型：拆分属于视图状态，不进入协作文档；在 editor store 中保存 `split: { row, col }` 和每个象限的 `scroll`。
- 几何：`controller/geometry.ts`、`getHitInfo`、worker 的 `visibleAxis` 改为按象限计算，绘制时对四个象限分别 `clip` 后渲染。
- 交互：在现有冻结分割线拖拽逻辑（`event/divider.ts`）基础上区分「冻结」和「拆分」，每个象限显示各自的滚动条。
- 导入导出：excelize 的 `GetPanes / SetPanes` 同时支持 `frozen` 与 `split`。

**单元格样式 / 主题样式**

- 模型：新增共享集合 `namedStyles`：`{ name, style: Partial<StyleType> }`，单元格存 `styleName` 引用；工作簿主题（颜色、字体）存放在工作簿级配置。
- 渲染：解析顺序为「主题 → 命名样式 → 单元格直接样式 → 条件格式」，在 worker 中合并。
- 导入导出：`cellStyleXfs` 与主题 XML 由 excelize 暴露有限，需要在 `sheetXml.ts` 中补充 `styles.xml` / `theme1.xml` 的解析与注入。

### 公式

**动态数组溢出（Spill）与逐元素数组运算**

- 解释器：`formula/interpreter.ts` 的二元 / 一元运算支持矩阵广播（标量 × 矩阵、同形矩阵逐元素），函数调用返回矩阵时保留二维结构。
- 计算：`formula/eval.ts#computeFormulas` 在结果为矩阵时把它写入「溢出区域」（只写计算值，不写公式）；目标区域非空时返回 `#SPILL!`。需要为溢出单元格维护来源映射，使依赖这些单元格的公式在重算时排在源公式之后。
- 引用：支持 `A1#` 溢出区域引用（scanner 新增 token）。
- 渲染：溢出区域边框用浅色虚线提示；编辑溢出单元格时显示来源公式（灰色、不可编辑）。

**引用并集（`,`）/ 交集（空格）运算符**

- 解析：在 `formula/parser.ts` 的 `cellRange()` 与 `unary()` 之间增加 `intersection()` 层（空格分隔两个引用）；并集只在括号内作为引用运算符解析（`(A1:B2,C3)`），避免与函数参数分隔符冲突。scanner 需要保留引用之间的空格 token。
- 求值：新增 `ReferenceListExpression`，交集计算矩形重叠（无重叠返回 `#NULL!`），并集返回多区域引用；`SUM` 等聚合函数展开多区域。

**外部工作簿引用**

- 解析：scanner 支持 `[Book.xlsx]Sheet1!A1`；在 `SheetReference` 中增加 `workbook` 字段。
- 数据：宿主通过新的 `externalWorkbookResolver` 选项提供只读数据快照；导入 xlsx 时读取 `externalLinks/*.xml` 中缓存的值作为初始快照。无快照时返回 `#REF!`。

**结构化表引用（`Table1[Col]`）**

- 依赖「表格」功能。scanner 识别 `Name[...]` 语法，parser 生成 `StructuredReferenceExpression`；求值时根据表定义解析为普通区域（支持 `[#Headers]`、`[#Data]`、`[#Totals]`、`[@Col]`）。
- 表格扩展或重命名列时通过 `bindings.ts` 重写引用文本。

**迭代计算**

- 工作簿设置 `{ enabled, maxIterations, maxChange }`；`computeFormulas` 检测到循环引用时，若已开启迭代则对环内公式按 Gauss-Seidel 方式重复求值，直到变化量小于 `maxChange` 或达到 `maxIterations`，否则保持当前 `#REF!` 行为。

**完整的 Excel 函数与类型转换语义**

- 在 `formula/functions.ts` 建立覆盖层：对 FormulaJS 结果不符合 Excel 语义的函数（日期序列号、文本与数字的隐式转换、错误传播、空单元格处理）逐个实现覆盖版本。
- 用 Excel 计算结果作为基准建立表驱动测试（`formula/__tests__/interpreter/`），优先覆盖常用的查找、统计和文本函数。

### 可视化

**迷你图（Sparklines）**

- 模型：新增共享集合 `sparklines`：`{ id, location: IRange, source: IRange, type: 'line'|'column'|'winLoss', color, markers? }`，两个区域都用 `bindRange` 绑定。
- 渲染：在 worker 中读取源区域数值，在目标单元格内绘制折线 / 柱形 / 盈亏图；`renderChange` 涉及源区域时重绘。
- UI 与导入导出：右键菜单「插入迷你图…」对话框；excelize 的 `AddSparkline` 负责导出，导入需在 `sheetXml.ts` 中解析 `x14:sparklineGroups` 扩展节点。

**形状、文本框、SmartArt**

- 形状 / 文本框：`DrawingElement` 增加 `type: 'shape'`（矩形、椭圆、箭头、文本框等预设、填充、线条、文本）；在 `containers/FloatElement/` 中用 SVG 渲染，复用现有的移动 / 缩放 / 旋转 / 复制逻辑。导出用 excelize 的 `AddShape`，导入解析 drawing XML 中的 `xdr:sp`。
- SmartArt：结构复杂且 excelize 不支持，建议导入时降级为静态图片或占位符，不提供编辑。

**更多图表类型与图表细节设置**

- 在图表模型中增加坐标轴（标题、最小 / 最大值、刻度、数字格式）、图例位置、数据标签、系列颜色等配置，映射到 Chart.js 选项。
- 新增面积图、堆叠柱形 / 条形图、组合图；导出时映射到 excelize `Chart` 的 `XAxis` / `YAxis` / `Legend` / `PlotArea` 配置，并扩展 drawing / chart XML 的导入解析。

### 导入 / 导出与其他

**XLSX 导出极坐标面积图**

- excelize 无对应类型：导出时在 `sheetXml.ts` 中生成 `c:radarChart`（`radarStyle="filled"`）作为最接近的 Excel 等价图表，或者直接写入完整的 chart XML 并注入关系文件；同时补导入映射，保证往返一致。

**导出 PDF、打印 / 打印预览、页面设置**

- 页面设置：每个工作表保存 `pageSetup`（纸张、方向、缩放 / 适应页数、页边距、打印区域、标题行、页眉页脚），导入导出用 excelize 的 `GetPageLayout / SetPageLayout`、`SetPageMargins`、`SetHeaderFooter`。
- 分页：根据行高列宽和页面尺寸计算分页位置，在 `util/pagination.ts` 中实现，并在画布上用虚线显示分页符。
- 输出：复用 worker 的 `renderCell` 把每页渲染到 OffscreenCanvas，打印预览以图片显示并调用 `window.print()`；PDF 可懒加载 `pdf-lib` 按页嵌入图片（可选依赖，避免增大主包体积，并在 `scripts/check-bundle.mjs` 中验证）。若需要可选中文本，则改为输出 PDF 文本对象。

**工作簿保护（结构 / 窗口）**

- 模型：在工作簿级保存 `{ lockStructure, lockWindows, protectionHash }`，哈希格式复用工作表保护的 `legacyPasswordHash` / `encodeModernProtectionHash`。
- 控制器：工作表新增 / 删除 / 重命名 / 隐藏 / 移动 / 复制等方法在结构受保护时拒绝执行；可在 `controller/decorator.ts` 中增加类似 `PROTECTION_EXEMPT` 的结构级检查。
- 导入导出：excelize 的 `ProtectWorkbook` 只接受明文密码，因此与工作表保护相同，通过 XML 注入 / 解析 `workbookProtection` 保留哈希。

**MD2 / MD4 / MD5 / RIPEMD / WHIRLPOOL 保护哈希校验**

- WebCrypto 不支持这些算法；在 `util/password.ts` 中按需懒加载纯 JS 实现（如 `@noble/hashes` 中可用的算法，缺失的算法再单独实现），并复用现有 salt + spinCount 迭代流程。
- 用 Excel / excelize 生成的已知向量做单元测试；迭代次数较大时放入 worker 中执行，避免阻塞 UI。

**宏 / VBA 执行**

- 不建议在浏览器中执行 VBA（安全风险高、需要完整解释器）。可行替代：保留 `vbaProject.bin` 往返（当前已支持 xlsm 文件格式）；如需自动化，提供基于控制器 API 的 JavaScript 脚本接口，在沙箱 iframe / worker 中运行，并只暴露白名单方法。

## 📌 建议优先级

1. 补齐 README 中仍标为未实现的功能：**迷你图 → 导出 PDF**
2. 用户感知强且成本可控：**条件格式更多规则 → 真正的拆分窗格**
