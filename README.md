# 木录 MuluDesk

Windows x64 项目和文件工作台。代码按 MIT 许可提供，采用 [Electron](https://github.com/electron/electron)、[React Flow](https://github.com/xyflow/xyflow)、[D3 Hierarchy](https://github.com/d3/d3-hierarchy)、[Leaflet](https://github.com/Leaflet/Leaflet) 等 GitHub 开源项目。业务逻辑独立实现。没有账号、订阅检查、分析埋点或托管云服务。

用户指南见 [使用指南](docs/使用指南.md)，公开功能对照和限制见 [功能核对](docs/功能核对.md)。本地生成的免安装包在 `release`。首选直接使用完整解压的程序目录。

## 0.4.0 网盘加密增量备份

- 在「同步与历史 → 网盘与备份」支持 **WebDAV 网盘**（免开发者认证，内置坚果云、OpenList / AList 挂载百度/夸克网盘、群晖 NAS / Nextcloud 与自定义预设，兼容 HTTP Basic 与 Digest 认证）、**百度网盘**（开放平台扫码登录）、**Google Drive**（本机回环 + PKCE，`drive.file` 最小权限）及 **本机或同步文件夹**（配合百度网盘客户端同步空间或移动硬盘/NAS）。
- 上传前在客户端使用 **AES-256-GCM** 加密文件内容与清单、HMAC 去重，网盘方无法查看明文项目名、文件名或正文；支持增量上传、按 6 小时/每天/每周定时自动备份、保留份数自动清理、完整性核验及跨电脑一键恢复到空文件夹。
- 网盘授权令牌、WebDAV 密码与记住的备份主密钥均通过 Windows `safeStorage` 加密保存在本机，不写入工作区目录；未配置网盘备份时程序保持默认离线。

## 0.3.1 知识页

- 首页提供目录、最近编辑和收藏。支持拖放子页、段落转换、可编辑表格、多附件、提示框、自定义模板和沉浸写作。
- 输入 `/` 插入内容，`@` 提及页面、项目、资料、联系人、主题或文件。可从目标查看提及来源。
- 自动保存、命名版本、差异报告、整组回收恢复。可从本地仓库批量导入，支持 Word、PDF、Markdown 和附带文件的 ZIP 导出。

## 文档工作流

- 在「知识库 → Obsidian」连接本地仓库，按标题、正文或标签搜索，查看双链、反向链接和嵌入图片，直接编辑 Markdown。
- 用空格预览 Word、Excel 或 PDF。内置阅读器可离线使用。已安装 Microsoft Office 时，可对可信文件选择「Office 原版式」生成打印页面。
- 在「文件历史」保存首版，按时间回溯原件，对照上一次保存或工作文件。可导出原件、CSV 记录、HTML 高亮报告和文本差异。
- 从旧版升级前先备份记录和资料。使用同一工作区的设备请一并升级。自动记录范围、比较限制及恢复步骤见[使用指南](docs/使用指南.md)。

## 开发与构建

在 Windows x64 使用 Node.js 22.13 或更新的兼容版本和 npm。需要联网下载安装依赖和官方 Electron 运行时。锁文件固定本次构建所用版本。默认开发配置与正式版共享本机资料路径，开发时建议在新建的空目录设置专用 `MULU_TEST_DATA`。

```powershell
npm.cmd ci --ignore-scripts
node node_modules/electron/install.js
npm.cmd run build
npm.cmd test
npm.cmd start
```

结束开发版后可以运行桌面测试和构建。

```powershell
node tests/e2e.cjs
node tests/views.cjs
node tests/previews.cjs
node tests/library.cjs
node tests/obsidian.cjs
node tests/knowledge.cjs
node tests/workbook.cjs
node tests/pdf-viewer.cjs --stress
node tests/history.cjs
npm.cmd run package
```

`npm.cmd run package` 会先重新构建，再生成 Windows 包、源码包和 SHA256SUMS.txt。安装了 Microsoft Word 的电脑还可以运行 `node tests/history.cjs --office` 核对打印版式比较。

测试只使用独立的临时根或 `.checks`。桌面回归会打开并关闭木录窗口，目录对话框指向自动生成的样本。`tests/launch.cjs` 支持在环境中指定 `MULU_TEST_EXE` 改测打包版。`MULU_TOOL_EXE` 用于单独验证打包的 MCP 服务。发布脚本从指定源码目录收集文件，不包含测试数据、网盘资料、账号、用户配置或 node_modules。

### 可选的本机发布同步

如需把每次发行的免安装程序同步到同一位置，在未纳入 Git 的 `.checks/local-release.json` 中写入 `{"target":"D:/Apps/MuluDesk"}`，使用已创建的独立程序目录。完整打包后会按版本在「发行存档」保留程序包、源码包及校验清单，核对原版后更新程序。运行中的程序、改动过的程序文件和同版本不同内容的存档会阻止覆盖。可在关闭程序后执行 `npm.cmd run sync-release` 重试。未配置时仅在 release 目录生成文件。

## 主要模块

- `core/store.cjs` 实现多副本的不可变修订、并发检测和历史恢复。
- `core/paths.cjs`、`core/files.cjs` 管理工作区相对路径、实体移动和引用重定向。
- `core/documents.cjs`、`core/export.cjs` 处理正文提取、模板字段、交付清单与备份。
- `core/revisions.cjs`、`core/revision-monitor.cjs` 负责原件快照、跟踪与恢复，`core/comparison.cjs` 负责差异计算与导出。
- `core/obsidian.cjs` 和 `ui/obsidian.jsx` 处理本机仓库，`ui/word.jsx`、`ui/workbook.jsx`、`ui/pdf-viewer.jsx` 提供本地预览。
- `core/cloud/` 与 `ui/cloud.jsx` 负责 AES-256 加密增量备份引擎及 WebDAV、百度网盘、Google Drive、本机目录驱动。
- `core/main.cjs`、`core/preload.cjs` 提供本地窗口、沙盒内的界面及受限文件调用。
- `core/mcp.cjs` 使用官方 MCP SDK，启动时读取本机授权，每次请求重新核对。
- `ui/graph.mjs`、`ui/board.jsx` 是目录导图和关系编辑，`ui/spatial.js`、`ui/map.jsx` 是空间处理与离线地图。
- `tools/build.mjs` 捆绑本地资源，`tools/package.mjs` 组装 Windows 程序、第三方许可和源代码压缩包。

## 存储约定

一个工作区有一个 UUID。一个 JSON 文件对应一次批量修改，路径为 `_木录数据/记录/<UUID>.json`。每项变更包含记录标识、原有分支编号和完整的新值。移除时写入空值。没有被后续版本引用的分支是当前版本。同一条记录如果产生多个并行分支，主界面显示其中一份并标明待核对，所有分支由同步中心保留。合并后写入一条引用全部分支的新记录。校验值用于发现损坏，不能代替访问控制。

原件快照按 SHA-256 去重，存放在 `_木录数据/文件版本`。程序不自动清理历史。操作越多，首次打开需要读取的 JSON 越多。数据文件与配置保持分离，路径、主题、客户端权限等本机设置存入 `%APPDATA%\MuluDesk`。需要备份或迁移请参考用户指南。

第三方软件独立授权，完整许可由 `tools/notices.mjs` 按构建输入汇总。源码包与程序包均含 THIRD-PARTY-NOTICES.txt，程序另带 Chromium、字库等原始许可。
