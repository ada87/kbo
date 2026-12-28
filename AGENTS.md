# AGENTS.md

KBO（Knowledge Base Organizer）是 local-first 个人知识库：Rust workspace（CLI、Tauri 2 桌面壳、核心库）+ React 19 / Vite 8 前端。本地文件是事实源，Base 是控制面，AI/MCP 默认只读。renderer 不直接访问文件系统。

## 必读

- `docs/storage-layout.md`：新增或移动任何持久化数据前必读；先登记路径规则，再写代码。
- `docs/vault-base-requirements.md`、`docs/vault-base-roadmap.md`：需求与当前阶段。
- `docs/commands.md`、`docs/ai-assistant.md`、`docs/desktop.md`、`docs/startup.md`：按任务选读。
- 仓库代码与配置是最终事实源；旧文档可能保留迁移前路径或计划状态。
- `_doc/` 是 gitignored 的本地笔记/草稿，不要提交或当产品文档引用。

## 常用命令

```powershell
pnpm install
pnpm typecheck          # tsc --noEmit
pnpm test               # cargo test --workspace --exclude gui
pnpm web:build          # Vite 多页产物到 dist/
cargo test -p base      # 也可 -p vault / service / cli
cargo build -p gui
pnpm desktop:dev        # Tauri + Vite（5181）
pnpm desktop:build      # Tauri 安装包
cargo build --release -p snapshot-crypto
```

- 改动后至少跑 `pnpm typecheck` + `pnpm test`；改前端再跑 `pnpm web:build`；改桌面壳再跑 `cargo build -p gui` 或 `pnpm desktop:build`。
- 当前仓库作为 `all-in-ts/package/kbo` 工作区成员开发，`ehi` / `shared` / `app` 走 workspace 引用，依赖由 `all-in-ts` 根目录统一安装；独立发布前需将 `ehi` 切回 npm 版本并解耦私有 workspace 包。
- 快照测试需要 `target/release/snapshot-crypto`（或设置 `KBO_SNAPSHOT_CRYPTO`）；未构建时相关测试会跳过，先 `cargo build --release -p snapshot-crypto`。
- 发布工作流：`.github/workflows/release.yml` 用 `v*` tag（tag 必须等于 `package.json` 版本），产出 Linux CLI 包；`desktop-release.yml` 用 `desktop-v*` 或手动触发，产出 Windows/macOS 桌面安装包。

## 本地调试（5181 / 5191）

- `pnpm dev`：Vite 开发服务器 `http://127.0.0.1:5181`。
- `pnpm dev:base`：启动 `kbo web` 在 `127.0.0.1:5191`；依赖 `dist/reader.html`，首次先跑 `pnpm web:build`。
- `kbo web` 的 API 有随机 token 认证：首次打开终端打印的 `?token=...` URL 后写入 HttpOnly cookie，之后靠 cookie 或 `Authorization: Bearer` 访问 `/api/*`。不要删除这层认证或改成固定 token。
- `dev:base` 通过隐藏参数 `--dev-token-file node_modules/.cache/kbo-web-token` 把本次 token 写到文件（正常退出删除）；`vite.config.ts` 的 `/api` proxy 每次请求读取该文件并附加 Bearer。浏览器只访问 `5181`，无需手动打开 `5191`。
- 桌面壳不经过 HTTP/token：`apps/gui/` 直接持有 `Arc<service::AppState>`；不要给它加 Node sidecar。

## 架构边界

```text
web/                          React + Vite 前端（Renderer）
apps/gui/                     Tauri 2 壳：窗口、单实例、外链、持有 AppState
apps/cli/                     Rust CLI（二进制名 kbo，clap）
crates/base/                  base.json schema/store/路径解析/doctor/BaseService/Git sync/快照
crates/vault/                 Markdown 文档读写、BaseDocumentStore、目录检测
crates/service/               AppState + action dispatch、prefs/addons/secrets/materials/AI/HTTP/MCP
crates/snapshot-crypto/       age 快照加密 helper（依赖 tar + zstd）
```

- 传输链路：Tauri `invoke('base_call')` → `apps/gui/src/commands.rs` → `service::AppState::call`；浏览器/`kbo web` → `crates/service/src/http.rs`（`/api/base`、`/api/docs/*`、`/api/ai/*`）→ 同一个 `AppState`。前端统一经 `web/utils/api.ts`。
- `AppState` 启动时 `ensure_initialized()` 会自动创建空 `base.json`；首次启动用“无 Vault/无有效 lastVault”判断进入 Setup，而不是判断 Base 目录是否存在。
- AI 工具默认只读；写操作只能产生提案，应用前校验 `expectedHash`。Agent 不能管理 Base、不能读密钥、不能访问未登记路径。
- `kbo mcp` 是 stdio JSON-RPC，默认只读，不暴露 Base 管理；`--allow-write` 才暴露受限写入。

## 前端约定（web/）

```text
web/
  <name>.html + <name>.tsx     五个入口：ai/base/reader/setup/workspace（同名小写）
  Ai/ Base/ Reader/ Setup/ Workspace/
                              页面目录，首字母大写；index.tsx 导出同名 FC（如 export const Reader: FC）
  components/                 跨页面共享 UI 组件与 CSS（AppShell、kit、Markdown、shell.css 等）
  hooks/                      React hooks 与 zustand hooks（useAddons、useSettingStore）
  utils/                      纯工具与客户端（api、chatClient、routing、commands、platform）
  global.d.ts                 跨页面/API 共享的领域类型（declare type）+ declare module '*.css'
```

- 入口 `.tsx` 导入页面必须写 `./<Name>/index`，不要写 `./<Name>`：Windows 大小写不敏感会把 `./Reader` 解析成入口 `reader.tsx` 自身导致循环/类型错误。
- hook 文件放 `web/hooks/useXxx.ts`，文件名与导出名一致；不依赖 React 的纯函数和客户端放 `web/utils/`。
- 跨页面/API 共享的领域类型放 `global.d.ts`，用 `declare type` 全局可见、无需 import；页面私有类型放各自 `<Page>/types.ts`，单组件 Props 和局部类型放组件内，方法专用类型放方法文件内，不要把组件/方法专用类型塞进 `global.d.ts`。运行时常量（如 `AI_PRESETS`）放 `web/utils/aiPresets.ts`，不能只放 `.d.ts`。
- 样式：Reader 用 `web/reader.css` + CSS token；Setup/Base/Ai/Workspace 使用 Tailwind + HeroUI/ehi + `web/app.css` 语义 token（`--kbo-app-*`）；共享组件自带的 `shell.css`、`assistant.css` 位于 `components/`。
- 交互组件优先用 `ehi`（Modal / Select / Switch 等），不要重新引入 Headless UI；`web/app.css` 负责 `@heroui/styles` 与 `ehi/styles/ehi.css`，主题通过 `data-theme="light|dark"` 同步。
- TypeScript strict 且开启 `noUnusedLocals`/`noUnusedParameters`；删除无用 import。代码与注释用英语，UI 文案用中文。
- 浏览器调试只用 `127.0.0.1:5181`；`vite.config.ts` 将 `/api` 代理到 `5191` 并自动附带 dev token。

## 存储与测试隔离

- L0 环境目录：`KBO_HOME` 默认 `~/.kbo`；Base 默认 `<KBO_HOME>/base`，可用 `KBO_BASE_ROOT` 覆盖已有克隆。路径统一在 `crates/base/src/paths.rs` 解析，业务代码不要自行拼 `homedir()`。
- 文档正文/附件只在 Vault；配置只在 Base；密钥、偏好、会话、缓存只在 `KBO_HOME` 或 OS 凭据库（service `com.xdnote.kbo`，accounts `ai-keys` / `secrets-unlock`）。禁止把密钥、token、密码写入 `base.json`、Vault、快照或日志；快照不放 Vault 内。
- 配置保持 JSON 并带 `version`；原子写用同目录临时文件 + rename；敏感文件 `0600`。SQLite 只存可重建派生数据。
- 测试必须用 `tempfile`/临时目录并覆盖环境变量，禁止读写真实 `~/.kbo` 或真实 Base。常用覆盖：`KBO_HOME`、`KBO_BASE_ROOT`、`KBO_CORE_VAULT`、`KBO_UI_FILE`、`KBO_AI_FILE`、`KBO_AI_SESSIONS_DIR`、`KBO_AI_MODELS_FILE`、`KBO_SECRETS_FILE`、`KBO_SECRETS_PASSPHRASE`、`KBO_MATERIALS_FILE`、`KBO_ADDONS_FILE`、`KBO_AI_KEY`（`kbo web` 会话注入）。完整列表见 `docs/storage-layout.md`。
- 不提交 `node_modules/`、`dist/`、`target/`、`apps/gui/gen/`、`_doc/`、真实 `base.json`、任何密钥或凭据。

## 提交与文档

- 提交信息用英语 Conventional Commits（如 `feat: ...`、`fix: ...`）；一个提交只做一件事。
- 实现与相关文档同批提交；新增持久化数据必须先登记到 `docs/storage-layout.md`。
