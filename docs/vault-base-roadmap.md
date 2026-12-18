# Vault / Base v1 路线图

日期：2026-12-08  
状态：v1 规划已定，开始实施  
需求：[vault-base-requirements.md](vault-base-requirements.md)

> 产品名：**KBO**（Knowledge Base Organizer）。`Base` 仍是控制面内部概念；CLI 命令是 `kbo`。
>
> **2026-12-18 迁移完成说明**：Rust 后端已覆盖 CLI、Tauri 桌面壳、Base/Vault/Reader、同步(Git)、快照、secrets、materials、AI 助理、MCP 与 `kbo web`；旧 TypeScript 参考实现 `src/` 已删除。下文早于该日期的 `src/` 路径、TS 测试和“待迁”描述为历史记录，以当前 `web/`、`crates/*`、`apps/*` 为准；下一步与剩余未实现项见 [desktop.md](desktop.md) 与 [vault-base-requirements.md](vault-base-requirements.md)。

## 1. v1 定义

v1 是一个 **PC 优先的个人知识 Vault 管理系统**：

- Base 管理多个 Vault、设备副本、同步和备份。
- 文档以普通文件为事实源，SQLite 只做可重建的文档索引（尚未实现）。
- 同步支持 Git、WebDAV、S3 兼容。
- 快照独立于同步，使用 passphrase 加密。
- 管理只在 PC GUI；Agent 只能读写文档，不能管理 Base。
- CLI/MCP 先做文档工具，不做 Base 管理。
- 手机端只做 replica，不做 Base。

## 2. 原则

1. 契约先行：逻辑 schema、`base.json`、portable JSON 同源。
2. 单一写者：Base 只由 PC GUI 写；CLI/Agent 不写管理数据。
3. Base 只用 `base.json`，进 Git，可 diff、可手改；不直接同步二进制数据库。
4. 同步不是备份；危险操作前先快照。
5. guard hook 失败 fail closed；observer 失败只记录。
6. 不做 GUI 之前，先把 store、doctor、sync provider、CLI 做成可测试的核心。

## 3. 里程碑

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M0 | 需求、契约、Hook、Portable 导出/导入 | 已完成 |
| M1 | Base 目录 + `base.json` | 已完成 |
| M2 | `FileBaseStore` + Doctor | 已完成 |
| M3 | Git SyncProvider | 已完成 |
| M4 | WebDAV/S3 CloudProvider（rclone 内部） | 已完成 |
| M5 | Snapshot / Restore 执行层 | 已完成 |
| M6 | 模板导入/应用执行层 | 已完成 |
| M7 | `kbo` CLI + stdio MCP | 已完成 |
| M8 | PC GUI（Base 管理） | 已完成 |
| M9 | Android AppFunctions（只读文档工具） | 已完成 |
| M10 | Integration（npm 打包、安装包、端到端接线） | 进行中 |
| M11 | 内置 AI 助理（BYOK） | M11.1–M11.3 已完成，写入未实现 |
| M12 | App shell / 命令系统 / Vault 模式 | C0–C3（快捷键部分）已完成，后续见 [commands.md](commands.md) |
| M13 | 普通材料（Ordinary Materials） | 已实现：本机登记、只读工具、Settings 页面 |
| M14 | 附功能（Add-ons） | 已实现：注册表、开关、材料与安全资料门控 |
| M15 | 启动流程 / Welcome | 状态机与 Welcome 页面已实现；三层设置待做 |

## 4. 一步一步

### Step 1：Base 仓库 + base.json（已完成）

交付：

- `src/base/store/file/store.ts`：`FileBaseStore`，读写 `<base-root>/base.json`。
- 原子写入：tmp + rename；写入前 `parseBase` 校验 schema 与凭据字段。
- `src/base/schema.ts`：devices、vaults（含 `description`）、replicas、sync、backup、templates。
- 语义约束：一个 Vault 一个 primary、设备/Vault 唯一、云同步必须 `maxDelete`、快照启用必须有 target。

验收：

- `base.json` 可手改、可 diff、可进 Git。
- 非法数据被拒绝，旧文件不被覆盖。
- 凭据字段被拒绝。
- `base.json` 缺失返回 `base.missing`。

证据：`src/base/store/file/store.test.ts` 通过，输出 `base store: ok`。

### Step 2：BaseStore 文件 adapter + Doctor（已完成）

交付：

- `FileBaseStore`：load/save/verify/status/isEmpty。
- `src/base/doctor.ts`：文件存在、`baseVersion`/`schemaVersion`、schema 校验、模板注册检查。
- `src/base/portable.ts`：带 checksum 的导出/导入封装，保留给后续 Base 备份。

验收：

- 新建 Base → 写 `base.json` → 重新加载内容一致。
- 篡改或写坏 `base.json` 时 Doctor 报错，不静默通过。
- 模板未注册时给出警告。

已完成的证据：

- `src/base/store/file/store.test.ts` → `base store: ok`
- `src/base/doctor.test.ts` → `base doctor: ok`
- 覆盖：roundtrip、revision/checksum、invalid JSON、凭据拒绝、模板警告。

### Step 3：Git SyncProvider（已完成）

交付：

- `SystemGitRunner`：detect、`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`、timeout。
- `GitSyncProvider`：`testConnection`、`plan`、`apply`、`restore`。
- 默认 `allowPush=false`；必须显式允许才 push。
- 默认 `autoCommit=true`；dirty 工作区先 commit 再 push。
- 冲突返回 `CONFLICT`，不自动 merge。
- 系统 git 认证；不存凭据。

验收：

- 本地 bare repo → work → push → restore 到新目录。
- 认证失败快速返回，不挂起。
- 未提交改动触发 upload；apply 自动 commit + push。
- dryRun 不执行任何 git 写操作。
- 不出现 `--force`。

证据：

- `src/sync/git/provider.test.ts` → `git provider: ok`
- `src/sync/git/gitProvider.test.ts` → `git provider integration: ok`

### Step 4：WebDAV / S3 CloudProvider（已完成）

交付：

- `CloudSyncProvider` 内部走 rclone；UI 不出现 rclone。
- WebDAV/S3 共用 provider；binding 负责 remote/path，凭据来自设备本地 env，不进入 Base。
- `testConnection`、`plan`、`apply`、`restore`。
- `maxDelete` 强制校验；`dryRun` 零写操作；默认不传播删除。
- `NodeLocalFileLister`：递归列文件 + sha256 + mtime。
- `SystemRcloneRunner`：系统 rclone、timeout、env 注入。

验收：

- WebDAV/S3 共用 test/plan/apply/restore。
- 批量删除超过 `maxDelete` 被拦截。
- `allowDelete=false` 时删除被拒绝。
- 凭据不进入 Base。
- 集成测试使用 rclone `:local:` 后端，验证 upload/download/conflict/restore。

证据：

- `src/sync/cloud/provider.test.ts` → `cloud provider: ok`
- `src/sync/cloud/cloudProvider.test.ts` → `cloud provider integration: ok`

### Step 5：Snapshot / Restore 执行层（已完成）

交付：

- `crates/snapshot-crypto`：Rust age crate，passphrase 从 stdin 读取，不进入 argv/env/Base。
- `src/vault/snapshot-crypto.ts`：`AgeSnapshotCipher` + `SystemSnapshotCryptoRunner`。
- `src/vault/snapshot-archive.ts`：`tar --zstd` 创建/列出/解压；路径穿越校验。
- `src/vault/snapshot-files.ts`：递归列文件 + sha256。
- `src/vault/snapshot-store.ts`：本地快照存储、列表、读取、删除。
- `src/vault/snapshot-retention.ts`：7 daily / 4 weekly / 12 monthly 保留计划。
- `src/vault/snapshot-service.ts`：
  - 手动 / pre-sync 快照。
  - manifest 写入归档。
  - restore：临时目录 → checksum → age 解密 → tar 解压 → manifest/hash 校验 → 原子替换。
  - 恢复前目标目录改名为 `.bak-<timestamp>`，失败回滚。

验收：

- 删除/修改本地文件后可从快照恢复。
- 错误 passphrase 明确失败，不触碰目标目录。
- checksum 不匹配拒绝恢复。
- 归档路径穿越被拒绝。
- pre-sync policy disabled 时返回 null。
- 恢复后旧目录保留为 backup。

证据：

- `src/vault/snapshotArchive.test.ts` → `snapshot archive: ok`
- `src/vault/snapshotRetention.test.ts` → `snapshot retention: ok`
- `src/vault/snapshotService.test.ts` → `snapshot service: ok`

构建：

```powershell
cd native
cargo build --release -p snapshot-crypto
```

### Step 6：模板导入/应用执行层（已完成）

交付：

- 内置 `plain`、`llm-wiki`（`src/base/template-builtins.ts`）。
- 本地目录、Git、tar 压缩包导入；`TemplateInstaller` 缓存到 `cacheRoot/<id>/<version>`。
- `template.json` manifest 校验；路径安全、脚本/可执行文件拒绝、超大文件拒绝。
- 包级 sha256 checksum；同 id/version 内容变化返回 `VERSION_CONFLICT`。
- `template.lock` 写入新 Vault 根目录。
- `applyTemplateToNewVault`：变量替换、临时目录写入、成功后 rename；不覆盖已有目录。
- `add-missing` / `upgrade` 后续再做。

验收：

- 本地模板、Git 模板、tar 归档模板均可导入并新建 Vault。
- 内置 `plain` 可应用，`{{title}}` 被替换。
- 缺失必填变量、目标已存在、脚本文件、缺失 manifest 文件均明确失败。
- 模板缓存删除后已有 Vault 仍能打开（模板不是运行时依赖）。
- Git 模板缓存不包含 `.git`。

证据：

- `src/base/templateInstaller.test.ts` → `template installer: ok`

### Step 7：CLI + stdio MCP（已完成）

交付：

- `src/vault/document-store.ts`：单 Vault 文件系统 list/search/read/create。
- `src/vault/base-document-store.ts`：按 Base 的 replica 解析多个 Vault；文档 id 为 `<vaultId>:<relative path>`；裸路径歧义时报 `AMBIGUOUS`。
- `src/cli/kbo.ts`：
  - `kbo vaults/list/search/read/create`
  - `kbo mcp --base ...`
  - `--vault <id>` 过滤、`--json`、`--allow-write`
- `src/mcp/kbo-server.ts`：
  - stdio JSON-RPC，无端口。
  - `initialize`、`tools/list`、`tools/call`、`ping`。
  - `listVaults` 返回 Base 元信息与可用 Vault。
  - `searchDocuments` / `listRecent` / `readDocument` 支持 `vaultId`，缺省跨 Vault。
  - 默认只读；`--allow-write` 才暴露 `createDocument`。
- `scripts/kbo.ts`：CLI 入口。
- 不暴露 Base 管理：`base/*` 之类方法返回 `-32601`。

验收：

- MCP `initialize`、`tools/list`、`tools/call` 可用。
- 只读 server 只列出 search/read/list；create 返回 `isError`。
- `--allow-write` 后列出 create 并可写入。
- stdio 多行输入、notification 无响应。
- Agent 不能调用 Base 管理。

证据：

- `src/cli/kbo.test.ts` → `kbo cli: ok`
- `src/mcp/kboServer.test.ts` → `kbo mcp: ok`

### Step 8：PC GUI（已完成）

交付：

- `src/base/service.ts`：Base 管理服务，devices / vaults / replicas / sync / backup / doctor。
- `web/base/BaseApp.tsx`：PC GUI，展示并编辑设备、Vault、副本、同步、备份，运行 Doctor。
- `src/base/ui/http.ts`：GUI -> `/api/base` 的 HTTP client。
- `web/base/index.tsx` + `web/base.html`：Base 页面。
- `src/base/http/server.ts`：独立 Base dev server，接 `FileBaseStore`。
- `scripts/base-dev-server.ts`：默认 `127.0.0.1:5191`；Base 目录默认 `KBO_HOME/base`，可用 `KBO_BASE_ROOT` 指定。
- `vite.config.ts`：只做 `/api/base` proxy，不把 Node 塞进 Vite 中间件。
- `.kbo/` 加入 gitignore。

验收：

- 浏览器打开 `/base.html`，加载 `base.json`。
- 添加设备、Vault、副本。
- 设置 Git / WebDAV / S3 同步（云同步要求 maxDelete）。
- 设置快照 backup target。
- Doctor 显示文件、版本、schema 状态。
- 页面不出现 rclone 品牌。
- GUI 不暴露给 Agent。

证据：

- `src/base/baseService.test.ts` → `base service: ok`
- `web/base/BaseApp.test.tsx` → `base ui: ok`
- `src/base/http/baseHttp.test.ts` → `base http: ok`
- 真实 E2E：独立 dev server `5191` + Vite proxy `5199`；GET `/api/base`、POST addVault、doctor 均返回 `base.json` 持久化后的 Base。
- `vite build` 产出 `dist/base.html` 和 `base-*.js`。

### Step 9：Android AppFunctions（已完成）

交付：

- `android-demo` 只暴露三个只读函数：
  - `listRecent(limit)`
  - `searchDocuments(query, limit)`
  - `readDocument(id)`
- `listDocuments` 已重命名为 `listRecent`，并加 `limit`。
- `app_metadata.xml` 更新为只读约束，指向 `listRecent`。
- `android-demo/scripts/verify-appfunctions.mjs` 静态校验生成的 schema：
  - 只允许三个函数。
  - 拒绝 create/update/delete、Base、Accessibility/GUI 自动化。
- README 更新调用示例和实测记录。

验收：

- 构建成功。
- schema 只包含三个只读函数。
- 模拟器强制停止 App 后，`listRecent` / `searchDocuments` / `readDocument` 均可调用。
- `topResumedActivity` 仍是 launcher；`pidof` 有值，说明没有打开 App UI。
- 不暴露 Base 管理或 GUI 自动化。

证据：

- `BUILD SUCCESSFUL`
- `appfunctions schema: ok ["listRecent","readDocument","searchDocuments"]`
- ADB 实测返回文档 JSON，前台为 NexusLauncherActivity。

### Step 10：Git 同步执行（已完成）

交付：

- `src/base/sync.ts`：`runVaultSync`，把 Base 的 sync policy 交给 `GitSyncProvider`。
- `BaseService.syncVault({ vaultId, deviceId?, dryRun? })`：解析设备 replica、加互斥锁、执行 plan/apply、写回状态。
- `replica.lastSyncError`：失败原因持久化；成功时清空。
- HTTP `POST /api/base { action: 'sync' }`。
- GUI：每个 Vault 的 `Plan` / `Sync now`，展示 status、`lastSyncAt`、`lastSyncError`。
- CLI：`kbo sync --base ... [--vault <id>] [--device <id>] [--plan]`。
- MCP 不暴露 sync，Agent 仍只能读写文档。

验收：

- dry run 只 plan，不写 `base.json`，不 push。
- 脏工作区 → autoCommit → push。
- ahead 和 behind 同时存在 → `CONFLICT`，不自动 merge。
- 失败写 `status=error` + `lastSyncError`；成功写 `status=ready` + `lastSyncAt`。
- WebDAV/S3 返回 `NOT_IMPLEMENTED`，不假装成功。

证据：

- `src/base/baseSync.test.ts` → `base sync: ok`
- `src/base/http/baseHttp.test.ts`、`src/cli/kbo.test.ts` 覆盖 HTTP / CLI 接线。
- 真实 Base `sync --plan`：`notes` 工作区 dirty，`upload 1`，无冲突。

### Step 11：快照接入 Base（已完成）

交付：

- `src/base/snapshot.ts`：`runVaultSnapshot` / `listVaultSnapshots` / `restoreVaultSnapshot`。
- `BaseService.createSnapshot` / `listSnapshots` / `restoreSnapshot`：解析 replica、校验策略和 target。
- pre-sync：`syncVault` 在真正执行前按 `beforeSync` 创建快照；没有 passphrase 直接拒绝同步。
- GUI：Backup 卡片里的 passphrase 输入、`Snapshot now`、`List`。
- CLI：`kbo snapshot --base ... [--list|--restore <name>] [--passphrase-env]`。
- passphrase 只从环境变量或 GUI 输入读取，不写入 `base.json`。

验收：

- 创建快照生成 `.tar.zst.age`，checksum 和 manifest 写入 artifact。
- 列表按时间倒序。
- restore 前校验 checksum 和 manifest，目标目录改名为 `.bak-<ts>` 后原子替换。
- 错误 passphrase 拒绝恢复。
- retention 在创建后自动执行。
- `beforeSync` 开启时，无 passphrase 的 sync 被拒绝。

证据：

- `src/base/baseSnapshot.test.ts` → `base snapshot: ok`
- `src/base/baseSync.test.ts` 覆盖 pre-sync 快照和缺失 passphrase 拒绝。
- `src/cli/kbo.test.ts` 覆盖 `snapshot --list` 和空 passphrase。

### Step 12：Base 首开 / 加入（已完成）

交付：

- `kbo init --base <path> --device <id> [--name] [--platform]`：创建 `base.json` 和本机 device。
- `kbo join --base <path> --device <id> [--vault <id>=<path>] [--clone]`：注册或更新设备，添加/更新该设备的 replica，Git Vault 可选直接 clone。
- `BaseService.joinDevice`：设备 upsert、replica upsert、clone 前置检查。
- 重复 join 幂等：不重复 device/replica；目标已经是 git 仓库时不再 clone。

验收：

- 新设备 + 空目录 + Git 远端 → clone 成功，能通过该设备读到文档。
- 重复 join 不产生重复记录。
- 非空的非 git 目录拒绝 clone 并报错。
- WebDAV/S3 Vault 拒绝 clone。
- 缺 `--device`、重复 `init` 都有明确错误。

证据：

- `src/base/service.test.ts` → `base join: ok`
- `src/cli/kbo.test.ts` 覆盖 `init` / `join` / 重复 init / 缺 `--device`。
- 真实远端：复制 `kbo-base` 的 `base.json`，`join --clone` 成功拉取 `notes`。

### Step 13：同步触发（已完成）

交付：

- `src/base/scheduler.ts`：`BaseSyncScheduler`。
  - `onOpen`：Base 启动时执行一次。
  - `interval`：按每个 Vault 的 `intervalMinutes`（默认 30，最小 5）循环调度。
  - 同一时刻只跑一轮；失败只记录，不阻塞其他 Vault。
- `syncPolicySchema` 新增 `intervalMinutes`。
- Base dev server 启动时启动 scheduler，退出时停止。
- GUI Sync 表单新增 trigger 选择和 interval 输入。

验收：

- `trigger=onOpen` 的 Vault 在 Base 启动后自动执行。
- 缺少 pre-sync passphrase 时日志明确报错，不改 `base.json`。
- `trigger=interval` 按分钟调度，并在上一轮结束后重新排期。
- `manual` 不自动执行。

证据：

- `src/base/baseScheduler.test.ts` → `base scheduler: ok`
- 真实 Base 启动日志：`[sync] notes onOpen: error Vault notes requires a pre-sync snapshot; passphrase is missing`，`kbo-base` 保持 clean。

### Step 14：Desktop 壳（Electron 已完成，2026-12-18 已切换为 Tauri 2）

交付：

> 2026-12-18：Electron 壳已整体移除，改为 Tauri 2 壳 `apps/gui/` + Rust 后端（`crates/base`、`crates/vault`、`crates/service`）直连；Node host sidecar 也已移除，CLI 迁至 `apps/cli/`（Rust）。前端走 Tauri `invoke(base_call)`；旧 TS `src/` 已删除。详见 [desktop.md](desktop.md)。下文为 Electron 时期的历史记录。
- （旧 Electron，已删除）preload 通过 `contextBridge` 暴露 `window.KBO.base.call`。
- `src/base/dispatch.ts`：HTTP 和 IPC 共用的 action 分发。
- `src/base/ui/index.ts`：统一 action 表；Tauri 调 `base_call`，浏览器走 HTTP（旧 Electron 走 preload IPC）。
- `app://` 自定义协议提供 `dist/` 静态资源，不开 HTTP 端口。
- 打包：旧 Electron 用 esbuild + Forge；现为 `pnpm desktop:build`（Tauri CLI），无 Node sidecar 构建步骤。
- 单实例锁、外链交给系统浏览器、禁止 `app://` 之外的导航。
- `KBO_ELECTRON_SMOKE=1`：隐藏窗口，等 UI 出现 `Devices` / `Doctor` 后退出。

验收：

- smoke 通过，renderer 通过 IPC 拿到 Base 数据。
- 不依赖 Vite 或 Base dev server。
- `onOpen` 在桌面壳启动时执行。
- 退出时停止 scheduler 和 IPC handler。

证据：

- `dist-electron/main.cjs`、`dist-electron/preload.cjs` 构建成功。
- Electron smoke 输出 `[base] electron smoke: ok`，退出码 0。
- 真实 Base：onOpen 日志与 dev server 一致，`kbo-base` 保持 clean。

### Step 15：KBO web MVP（已完成）

交付：

- `kbo web --base <path> [--port 0] [--no-open] [--no-sync]`。
- 本地服务只绑定 `127.0.0.1`；一次性 token URL 换 HttpOnly cookie；`/api/*` 校验 cookie 或 Bearer；校验 Host / Origin。
- `/api/docs/{vaults,recent,search,read}` 只读接口，复用 `BaseDocumentStore`。
- `reader.html` + `web/reader/index.tsx`：Vault 切换、搜索、最近文档、Markdown 阅读、深浅色。
- `kbo:build` 产出 `dist-cli/kbo.mjs`。

验收：

- 不带 token 的 API 返回 401；token URL 返回 302 并写入 cookie；Bearer 可用。
- 阅读页能列出 Vault、搜索、读取文档。
- `dist` 缺失时给出明确错误。
- 静态资源路径穿越返回 404。

证据：

- `src/base/http/kboWeb.test.ts` → `kbo web: ok`
- `vite build` 产出 `dist/reader.html` 与 reader 资源。
- 真实 Base E2E：`302` 换 cookie、`/api/docs/vaults` 200、`/reader.html` 200。
- 打包后的 `dist-cli/kbo.mjs web` 同样可启动。

### Step 16：内置 AI 助理（M11，只读 MVP 已完成）

详细设计：[ai-assistant.md](ai-assistant.md)。

交付拆分：

- M11.1 Provider profile + OS Key 存储（Tauri 壳 OS 凭据库）+ 测试连接 + 模型列表。已完成。
- M11.2 聊天核心：流式、只读工具、会话文件、停止/恢复。已完成。
- M11.3 `ai.html`：会话列表、消息流、引用跳转、模型设置。已完成。
- M11.4 写提案：`createDocument` / `updateDocument` + diff + 批准/冲突。未开始。
- M11.5 整理提案：移动/改名/标签/删除到 `.trash` + 批量批准。未开始。
- M11.6 LLM Wiki 流程、导出对话到 Vault、空态快捷动作。未开始。

硬约束：

- 现状（Rust 后端）：Key 存 OS 凭据库（不可用时退化为会话内存）。`kbo web` 用 `KBO_AI_KEY` / 会话 Key；与设备密码解耦。
- 写操作只产生提案，应用前重新校验 hash。
- 不做 Base 管理、secrets 工具、shell、任意文件。
- 会话存 `~/.kbo/ai/`，不进 Base、不进 Git。

### Step 17：App shell / 命令系统（M12，C0–C3 快捷键部分已完成）

详细设计：[commands.md](commands.md)。

范围：

- 统一命令注册表：命令面板、快捷键、右键菜单、设置页共用。
- `Ctrl+R` Vault 切换器；首次引导；最近 Vault。
- `Ctrl+,` 设置与管理。
- Vault 打开方式：reader / agent / workspace；按设备保存在本机，不写 `base.json`。
- `Ctrl+W` 关闭标签（桌面壳）；`Ctrl+O` 预留给 Open Folder as Vault，当前不实现。
- 普通材料 / 加密材料 / BYOK 的概念拆分；Base 只作为 data 区，不作为 Vault 打开。
- BYOK 从 `secrets.enc` 解耦，使用 OS 凭据存储；Secure Materials 保持可选。（已实现）
- 快捷键分层：全局、Vault、文档、Agent、Workspace；浏览器保留键在 `kbo web` 中降级。

C0 证据：

- `src/ui/prefs.test.ts` 通过。
- Web E2E：首次引导 → 选择 Vault → `ai.html?vault=vault-a`；重启后按最近 Vault 自动进入。
- `Ctrl+Shift+P` 打开命令面板；`Ctrl+,` 打开设置；`Ctrl+R` 打开 Vault 切换器。
- 桌面壳（旧 Electron smoke）：`Ctrl+R` / `Ctrl+,` 打开对应覆盖层。
- C1 证据：`Ctrl+P` Quick Open 默认最近文档并支持搜索；`Ctrl+Shift+F` 全库搜索；Workspace preview 可打开。
- `workspace.html`：Workspace preview（文档列表 + 只读 Markdown），文件树/编辑器/终端后续。
- C2 证据：`Keyboard Shortcuts` 录制/恢复默认/单命令重置/全局冲突检测；默认组合键 `Ctrl+K Ctrl+S`、`Ctrl+K Ctrl+T`；keymap 存 `~/.kbo/ui.json`。
- C3 证据：`Ctrl+L` 聚焦 Assistant 输入框，`Esc` 停止生成，`Ctrl+Alt+N` 新会话；旧 Electron smoke 验证 `Ctrl+L` 后焦点在 textarea（Tauri 壳待补自动化 smoke）。

### Step 18：普通材料（M13，已完成）

详细设计：[materials.md](materials.md)。

交付：

- `src/materials/store.ts`：`KBO_HOME/materials.json`，条目 CRUD、原子写、坏文件回退默认。
- `src/materials/access.ts`：只读访问已登记根目录；realpath 前缀校验，拒绝 `..`、绝对路径和链接逃逸；跳过隐藏文件与依赖目录；扫描/搜索/读取上限。
- `src/materials/service.ts`：列表、搜索、读取、启停；环境变量只返回名称与用途。
- `src/ai/materials-tools.ts`：`listMaterials` / `searchMaterials` / `readMaterial`，接入 Assistant。
- `src/base/dispatch.ts` + `src/base/ui/http.ts` / `bridge.ts`：`materials*` action，HTTP 与 IPC 双传输。
- Settings 新增「普通材料」：添加目录/代码根/环境变量、启停、删除、文件数。

验收：

- 只允许访问已登记根目录内的文件；越权路径返回错误。
- `node_modules`、`dist`、隐藏文件不出现在搜索结果里。
- 停用的材料不出现在搜索结果里，也不能读取。
- 材料登记不进 Base、不进 Git、不需要设备密码。
- `src/materials/store.test.ts`、`src/materials/access.test.ts` 通过。

### Step 19：附功能（M14，已完成）

详细设计：[addons.md](addons.md)。

交付：

- `src/addons/store.ts`：`KBO_HOME/addons.json`，设备级开关，默认全关，损坏文件视为全关。
- `secure` / `materials` / `clipboard` / `inbox` 四个内置 id。
- Settings 新增「附功能」：开关与说明；未实现的项显示「即将支持」。
- 安全资料开启必须输入设备密码（已有资料则解锁）；关闭必须确认并清空 `secrets.enc`；Base 页支持修改密码（需要原密码）。
- `materials` 关闭时：设置页不出现材料区，Assistant 不注册材料工具。
- `secure` 关闭时：Base 页不出现 Secrets 卡片。
- dispatch / HTTP / IPC 新增 `addons`、`addonsSet`、`secureEnable`、`secureDisable`、`secureChangePassphrase`。

边界：

- 锁定策略、剪贴板、收件箱、MCP 解锁流程未实现。
- 加密快照已复用设备密码（会话解锁时自动取用），不再单独输入口令；CLI 仍可用 `KBO_SNAPSHOT_PASSPHRASE` 覆盖。

### Step 20：启动流程 / Setup（M15，已实现状态机）

详细设计：[startup.md](startup.md)。

交付：

- `startup` action：`lastVaultId`、`vaultCount`、`deviceId`；失效的 lastVault 不返回。
- `startupTarget()`：`vault → base → welcome`。
- `setup.html` + `web/setup/index.tsx`：Base 必须先连接同步远程；支持继续上次 Vault、列出已有 Vault，并通过共用流程添加 Vault。
- reader / workspace / ai 在没有 Vault 且没有 lastVault 时跳到 Setup；Base 页不跳。
- 品牌：`public/logo.svg` 作为 favicon，`apps/gui/icons/icon.png` / `icon.ico` 作为应用图标。

边界：

- 自动 clone、`.db` 初始化、`settings.json` 拆分未接入。
- Base 的 Global / Device / User 三层设置仍是设计稿。
- 添加 Vault 的来源选择与目录检测见 [add-vault.md](add-vault.md)；Setup 与 Base 共用。


## 5. v1 不做

- 手机 Base。
- 远程设备编排。
- 自动 push、双主同步：现在只有显式 `sync` 会推送，没有后台 daemon 或 onOpen 自动触发。
- Google Drive / OneDrive / Dropbox。
- 原生手机 WebDAV/S3。
- 用户自定义 hook / shell hook。
- 在线模板市场。
- 实时协作。

## 6. 当前进度

- M0 已完成：需求文档、Base schema、SyncProvider、Template、Snapshot/Restore plan、Hook、Portable export/import。
- M1 已完成：Base 目录 + `base.json`；`FileBaseStore` 原子读写、schema 与凭据校验。
- M2 已完成：`FileBaseStore` load/save/verify/status，`doctor` 检查文件、版本、schema、模板注册。
- M3 已完成：系统 git runner、GitSyncProvider、detect/auth/test/plan/apply/restore、默认不 push、集成测试。
- M4 已完成：CloudSyncProvider、SystemRcloneRunner、NodeLocalFileLister、maxDelete/dry-run/allowDelete、rclone `:local:` 集成测试。
- M5 已完成：age passphrase native helper、tar.zst、本地 snapshot store、retention、restore 校验与原子替换、集成测试。
- M6 已完成：内置模板、本地/Git/tar 导入、manifest/checksum 校验、template.lock、新建 Vault 应用、集成测试。
- M7 已完成：文件系统 DocumentStore、CLI `vaults/list/search/read/create`、stdio MCP、`--base` 解析 Base、`listVaults`、`vaultId` 过滤、只读默认、`--allow-write`。
- M8 已完成：BaseService + `base.json`、BaseApp、`/base.html`、独立 `/api/base` dev server + Vite proxy、UI/service/HTTP/E2E 测试。
- M9 已完成：Android demo 只读三工具、schema 校验、模拟器 ADB 实测。
- M10 进行中：`D:/kbo-base` 作为 Base 仓库，`notes` 作为从属 Vault；CLI/MCP 统一走 `--base`；Git 同步和快照端到端打通；`init` / `join` / `kbo web` 可用。

### 6.1 当前 Base 仓库

`D:/kbo-base`（`<your-base-repo>`）：

| 项 | 值 |
|---|---|
| 配置文件 | `D:/kbo-base\base.json` |
| 设备 | `ada-pc` |
| Vault | `notes` → `D:/notes` |
| 同步 | Git `<your-vault-repo>`，`onOpen`，双向，`autoPush` |
| 模板 | 无 |

规则：Base 只存配置，不存正文；`replicas[].path` 是设备本地路径，换设备时由该设备自己注册，不照抄盘符。同步策略已声明，执行器尚未接入。

### 6.2 参考调研

`docs/obsidian-headless-research.md`：Obsidian Headless 的命令面、状态库、文件锁、同步模式与退出契约。可直接采纳：Vault 级文件锁、`sync-state.db`、`sync-status` / `unlink`、`pull-only` / `mirror-remote`、`--watch`。

### 6.3 前端与主题

- `docs/frontend-selection.md`：RN 壳 + WebView 阅读器；Tauri 桌面壳复用同一阅读包。
- `docs/theme-plan.md`：内置 10 套 MIT 主题，token-only，不做商店。

### 6.4 分发

- `docs/distribution.md`：核心 GitHub + 后期 npm；Tauri 壳只发 GitHub Release；移动端私有。
- 开发期不发布 npm；`kbo@0.0.1` 只占名，先用 `npm pack` 本地验证。
- Tauri 2 壳 + Rust 后端迁移已完成（`apps/gui/`、`apps/cli/`、`crates/base`、`crates/vault`、`crates/service`、`web/`，根 Cargo workspace）：Tauri 直连 `crates/service::AppState`，无 Node host sidecar；旧 TS `src/` 已删除。详见 [desktop.md](desktop.md)。

### 6.5 存储位置

- `docs/storage-layout.md`：L0 环境目录 / L1 Base / L2 Vault 三层规范。
- 新增任何持久化数据前先登记；`AGENTS.md` 与本文同源。

## 7. 下一步：M10 Integration

M0–M9 是能力切片，不是完整产品闭环。下一步不是继续加模块，而是把已有能力接起来。

| 优先级 | 任务 | 状态 | 验收 |
|---|---|---|---|
| P0 | Base 仓库 + `base.json` | 已完成 | `D:/kbo-base` 可 clone 即用；CLI/MCP 按 replica 解析 Vault |
| P0 | 统一 Vault 数据层 | 进行中 | 同一份 `base.json` 驱动 Base/CLI/MCP；Android 仍未接入 |
| P0 | 新建 Vault 端到端 | 进行中 | Base GUI 新建 Vault → 建目录 → CLI/MCP 立刻能搜到 |
| P1 | 同步端到端（Git） | 已完成 | GUI/CLI 触发 plan/apply，状态和错误写回 replica；WebDAV/S3 未接 |
| P1 | 同步触发（onOpen / interval） | 已完成 | Base 启动时跑 `onOpen`；`interval` 按 Vault 的 `intervalMinutes` 调度 |
| P1 | 快照端到端 | 已完成 | GUI/CLI 创建与列表，CLI restore，retention 自动执行，pre-sync 快照 |
| P2 | Base 首开/加入流程 | 已完成 | `init` 建 Base；`join` 注册设备、分配 replica、可选 clone Git Vault |
| P2 | per-device DB / peer cache | 未开始 | owner 写 state.db，peer overwrite 只读缓存，Vault 互导提示 |
| P1 | 同步可靠性 | 未开始 | Vault 级文件锁 + 心跳、`sync-state.db`、`sync-status` / `unlink`、语义化退出码 |
| P1 | 同步模式 | 未开始 | `pull-only` / `mirror-remote`、`--watch`、选择性同步真正生效 |
| P2 | 主题系统 | 未开始 | CSS token、本地主题导入；商店只收允许再分发的许可证 |
| P3 | `kbo web` MVP | 已完成 | token 本地服务、阅读页、只读 docs API、AI SSE、Base 管理 API |
| P3 | CLI 打包 | 进行中 | Rust 二进制 `kbo`；Release workflow 产出 Linux tar.gz（含 `dist/` 与 `snapshot-crypto`），Windows/macOS 安装器待做 |
| P4 | 桌面壳（Tauri 2 + Rust 后端） | 已完成（未签名） | `apps/gui/` 持有 `Arc<AppState>`，Tauri `invoke(base_call)` / `ai_start` 直调 `crates/service`；全部 action 与 `kbo web`/MCP/AI/secrets/materials 已迁；安装包未签名 |
| P2 | 内置 AI 助理（M11） | 进行中 | M11.1–M11.3 已完成：BYOK、只读问答、工具调用、会话；写入提案未开始。详见 [ai-assistant.md](ai-assistant.md) |

当前最该做的是 **桌面分发与签名**：为 Windows/macOS 产出签名安装包，并把 `dist/`、`snapshot-crypto` 与 `kbo` 二进制打包；之后是 WebDAV/S3 同步 provider、模板安装与 AI 写入提案。

## 8. 当前可测 / 不可测

现在可以测：

- Base GUI：添加 Device/Vault/Replica，设置 Sync/Backup，Run Doctor，刷新后持久化到 `base.json`。
- Base 校验：重复 Device/Vault、云同步缺 `maxDelete`、快照启用缺 target、凭据字段。
- Git 同步：GUI 的 `Plan` / `Sync now`，或 CLI `sync --plan`；状态、`lastSyncAt`、`lastSyncError` 写回 `base.json`。
- 快照：GUI passphrase + `Snapshot now` / `List`；CLI `snapshot --list`、`snapshot`、`snapshot --restore`；`beforeSync` 时同步前自动快照。
- 同步触发：`kbo web` / 桌面壳启动时执行 `onOpen`；`interval` 按 `intervalMinutes` 调度；缺少 passphrase 会拒绝并记录日志。
- 桌面壳（Tauri + Rust）：`pnpm desktop:dev`；`cargo test --workspace`；`pnpm desktop:build` 出安装包（未签名）。
- `kbo web`：token URL → cookie，Base 管理 API、只读 docs API、AI SSE、静态前端。
- Secrets / Materials / AI：`kbo secret` CLI；GUI 的 Secure/材料面板；AI profile、模型列表缓存、只读工具对话与会话持久化。
- CLI/MCP：`--base` 读 Base；`vaults` 列 Vault；`list/search/read/create` 支持 `vaultId`；MCP 只读默认、`--allow-write` 才可 create。
- Android：`listRecent` / `searchDocuments` / `readDocument`，强制停止 App 后调用，前台仍是 launcher。
- Vite dev：`base.html` + `pnpm dev:base`（Rust web server）+ `/api/base` proxy。

现在还不能从 GUI 测：

- WebDAV/S3 实际执行：schema/UI 接受配置，执行层只接 Git，云 provider 尚未实现。
- 模板导入/应用、Base 便携导出/导入：未迁入 Rust。
- AI 写入提案：`createDocument` / `updateDocument` 等提案与批准流程尚未实现。
- 真实 WebDAV/S3 认证与同步状态 DB / 文件锁。
- Tauri 安装包签名/自动更新：尚未开始。

## 9. 验证命令

```powershell
pnpm typecheck
pnpm test
pnpm web:build
cargo test --workspace
cargo build -p gui
pnpm desktop:build

# 真实 Base
pnpm kbo vaults --base D:/kbo-base
pnpm kbo search meeting --base D:/kbo-base --limit 5
```
