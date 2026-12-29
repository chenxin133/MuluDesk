# 木录 MuluDesk

Windows x64 项目和文件工作台。代码按 MIT 许可提供，采用 [Electron](https://github.com/electron/electron)、[React Flow](https://github.com/xyflow/xyflow)、[D3 Hierarchy](https://github.com/d3/d3-hierarchy)、[Leaflet](https://github.com/Leaflet/Leaflet) 等 GitHub 开源项目。业务逻辑独立实现。没有账号、订阅检查、分析埋点或托管云服务。

用户指南见 [使用指南](docs/使用指南.md)，公开功能对照和限制见 [功能核对](docs/功能核对.md)。本地生成的免安装包在 `release`。首选直接使用完整解压的程序目录。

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
npm.cmd run package
```

测试只使用独立的临时根或 `.checks`。桌面回归会打开并关闭木录窗口，目录对话框指向自动生成的样本。`tests/launch.cjs` 支持在环境中指定 `MULU_TEST_EXE` 改测打包版。`MULU_TOOL_EXE` 用于单独验证打包的 MCP 服务。发布脚本从指定源码目录收集文件，不包含测试数据、网盘资料、账号、用户配置或 node_modules。

## 主要模块

- `core/store.cjs` 实现多副本的不可变修订、并发检测和历史恢复。
- `core/paths.cjs`、`core/files.cjs` 管理工作区相对路径、实体移动和引用重定向。
- `core/documents.cjs`、`core/export.cjs` 处理正文提取、模板字段、交付清单与备份。
- `core/main.cjs`、`core/preload.cjs` 提供本地窗口、沙盒内的界面及受限文件调用。
- `core/mcp.cjs` 使用官方 MCP SDK，启动时读取本机授权，每次请求重新核对。
- `ui/graph.mjs`、`ui/board.jsx` 是目录导图和关系编辑，`ui/spatial.js`、`ui/map.jsx` 是空间处理与离线地图。
- `tools/build.mjs` 捆绑本地资源，`tools/package.mjs` 组装 Windows 程序、第三方许可和源代码压缩包。

## 存储约定

一个工作区有一个 UUID。一个 JSON 文件对应一次批量修改，路径为 `_木录数据/记录/<UUID>.json`。每项变更包含记录标识、原有分支编号和完整的新值。移除时写入空值。没有被后续版本引用的分支是当前版本。同一条记录如果产生多个并行分支，主界面显示其中一份并标明待核对，所有分支由同步中心保留。合并后写入一条引用全部分支的新记录。校验值用于发现损坏，不能代替访问控制。

第一版不自动清理历史。操作越多，首次打开需要读取的 JSON 越多。数据文件与配置保持分离，路径、主题、客户端权限等本机设置存入 `%APPDATA%\MuluDesk`。需要备份或迁移请参考用户指南。

第三方软件独立授权，完整许可由 `tools/notices.mjs` 按构建输入汇总。源码包与程序包均含 THIRD-PARTY-NOTICES.txt，程序另带 Chromium、字库等原始许可。
