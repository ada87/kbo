# Desktop shell

日期：2026-12-18  
状态：Rust 迁移完成（无 host sidecar）；Tauri 2 壳直连 Rust 后端，旧 TS 核心已删除，安装包签名待接入

## 1. 结论

PC 桌面壳使用 **Tauri 2**，后端全部由 **Rust 直接持有状态**，不使用 Node host sidecar；CLI 也是 Rust。

```text
apps/gui/（Tauri 2 Rust 壳）   窗口、命令桥、单实例、外链
apps/cli/                      Rust CLI（clap）：web/init/join/vaults/list/search/read/create/sync/snapshot/secret/mcp
crates/base/                   schema / base.json store / doctor / BaseService / git / sync / snapshot
crates/vault/                  FsDocumentStore / BaseDocumentStore / detect
crates/service/                AppState + base_call dispatch / ui prefs / addons / http / mcp / ai / secrets / materials
crates/snapshot-crypto/        age 快照 helper（tar --zstd）
web/                           React + Vite 前端（含 web/lib 传输与共享类型）
```

目录结构参考 bau：根 `Cargo.toml` 管理 Rust workspace（members：`apps/gui`、`apps/cli`、`crates/base`、`crates/vault`、`crates/service`、`crates/snapshot-crypto`），Rust 产物统一在根 `target/`。

## 2. 数据流

```text
Renderer
  └─ invoke('base_call', { action, payload })   （浏览器 / kbo web 走 HTTP /api/base）
       └─ apps/gui/src/commands.rs
            └─ service::AppState::call(action, payload)
                 ├─ action 分发（与旧 dispatchBaseAction 同名的 52 个 JSON action）
                 ├─ crates/base（BaseService / FileBaseStore / doctor / git / 同步 / 快照）
                 ├─ crates/vault（BaseDocumentStore / FsDocumentStore / detect）
                 └─ crates/service（prefs / addons / secrets / materials / ai / http / mcp）
```

- Renderer 不直接碰文件系统；所有 action 经 `AppState` 的 Mutex 串行分发。
- 桌面壳模式不开 HTTP 端口、无 Node 子进程、无 `window.KBO` preload；`kbo web` 在同一套 `AppState` 外提供 loopback HTTP 服务。
- `ai_start` / `ai_stop` 通过 Tauri 事件 `ai:event` 传递流式事件；浏览器使用 `POST /api/ai/chat` SSE。
- 文本生成后端使用阻塞 `ureq` 请求（OpenAI-compatible / Anthropic），支持多步只读工具调用（含 materials 工具，受 addons 开关控制）。
- `kbo mcp` 使用 stdio JSON-RPC；默认只读，`--allow-write` 才暴露 `createDocument`；Base 管理不暴露。

## 3. Rust 模块

| 模块 | 内容 |
|---|---|
| `crates/base` | `base.json` schema 与语义校验、原子写、sha256 revision、doctor、`BaseService`（ensure/addDevice/addVault/addReplica/updateSync/updateBackup/joinDevice/syncVault/createSnapshot/restoreSnapshot）、`read_base_git` / `link_base`、Git sync provider、快照归档/加密/保留/恢复 |
| `crates/vault` | 文档 list/search/read/create、frontmatter/tags、路径安全、`.kbo/idempotency.json`、`BaseDocumentStore`、目录检测 |
| `crates/service` | `AppState`、`ui.json` 偏好、`addons.json`、secrets 存储与会话（scrypt + AES-256-GCM，OS 凭据库可选）、materials 访问/搜索/读取、AI profile/session/provider/tools、MCP server、axum HTTP server（静态页 + `/api/base` / `/api/docs/*` / `/api/ai/*`） |
| `apps/gui` | Tauri 2 壳直接 `Arc<AppState>`，`base_call` / `ai_start` / `ai_stop` 调用 Rust 后端 |
| `apps/cli` | Rust CLI：`web`、`init`、`join`、`vaults`、`list`、`search`、`read`、`create`、`sync`、`snapshot`、`secret`、`mcp` |

Rust 测试：`cargo test --workspace`（base 5、vault 3、base snapshot/sync 3、CLI 5、service 9；含同步/快照/密钥/材料/AI/HTTP/MCP 集成测试）。

## 4. 未实现 / 后续

- WebDAV/S3 同步 provider：Base schema 与 UI 已接受配置，执行层只接 Git，云 provider 尚未实现。
- 模板安装/应用与 Base 便携导出/导入：未迁入 Rust。
- AI 写操作提案（`createDocument` / `updateDocument` 等）与 diff/批准流程。
- 同步状态 DB / 文件锁、`sync-status` / `unlink`、`pull-only` / `mirror-remote` 等高级同步模式。
- Tauri 安装包签名与自动更新。

## 5. 构建与运行

```powershell
# Rust 检查与测试
cargo test --workspace

# CLI（开发期）
cargo run -q -p cli -- --help
cargo run -q -p cli -- vaults --base D:/kbo-base
# 或 pnpm kbo vaults --base D:/kbo-base

# 前端与类型检查
pnpm typecheck
pnpm web:build

# 本地 Web UI
pnpm kbo web --base D:/kbo-base

# 桌面壳开发（Vite: http://127.0.0.1:5181）
pnpm desktop:dev

# 桌面壳安装包
pnpm desktop:build
```

- `apps/gui/tauri.conf.json`：`beforeDevCommand` = `pnpm dev`，`beforeBuildCommand` = `pnpm web:build`，`frontendDist` = `../../dist`。
- 浏览器开发（Vite 5181 + `pnpm dev:base` 5191）：`dev:base` 将本次随机 token 写入 `node_modules/.cache/kbo-web-token`（退出时删除），Vite `/api` proxy 自动附加 `Authorization: Bearer`，只需访问 `http://127.0.0.1:5181/`，无需手工打开 5191 的 token URL。
- 构建只需 Node 22+（Vite）与 Rust 工具链；不再需要 Node 26 SEA、esbuild CLI 打包或 Node sidecar。
- 产物在 `target/release/bundle/`（Windows 实测：`msi/KBO_0.1.0_x64_en-US.msi` 约 4.6 MiB、`nsis/KBO_0.1.0_x64-setup.exe` 约 3.2 MiB，已无 Node sidecar 体积）。
- 快照测试需要先 `cargo build --release -p snapshot-crypto`（或设置 `KBO_SNAPSHOT_CRYPTO`）。

## 6. 验证

```powershell
pnpm typecheck
pnpm test                         # cargo test --workspace --exclude gui
pnpm web:build
cargo test --workspace
cargo build -p gui
pnpm desktop:build
```

验证记录：

- `cargo test --workspace` 全部通过（含 Base/Vault/sync/snapshot/CLI/service 集成测试）。
- `pnpm typecheck`、`pnpm web:build` 通过；前端已全部改用 `web/lib/*`，不再引用旧 TS 核心。
- `apps/cli` 集成测试覆盖 init/重复 init、vaults/list/search/read/create（含 `--allow-write`）、join 注册 replica、`secret` CLI 往返、`mcp` 只读工具与拒绝写入。
- `crates/service` 集成测试覆盖密钥库往返、materials 搜索/读取/逃逸拦截、AI mock provider 对话与事件流、MCP 工具、HTTP 鉴权与静态资源。
- 此前 release / debug `kbo-gui.exe` 冒烟已通过：WebView 加载 `http://tauri.localhost/reader.html`，通过 WebView2 CDP 调用 `base_call` 返回 Rust 结果，无 `kbo-host` 子进程。

## 7. 与 Electron / sidecar 架构的差异

| 项 | Electron（已移除） | Tauri + sidecar（已移除） | 当前 Tauri + Rust 直连 |
|---|---|---|---|
| 进程结构 | main + preload + renderer | Rust 壳 + Node host 子进程 + WebView | Rust 壳（持有 `AppState`）+ WebView |
| 传输 | `window.KBO` preload IPC | Tauri invoke + stdio JSON-lines | Tauri `invoke('base_call')` → `AppState::call` |
| 静态资源 | `app://` | `frontendDist` | `frontendDist` |
| 核心实现 | TypeScript | TypeScript（sidecar） | Rust（`crates/*` + `apps/cli`） |
| 构建依赖 | Electron / Node | Node 26 SEA + Rust | Node（仅 Vite）+ Rust |
