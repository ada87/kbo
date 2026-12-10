# AGENTS.md

KBO（Knowledge Base Organizer）— local-first 个人知识库。本地文件是事实源，Base 是控制面，AI 助理只读为主。

## 必读

1. `docs/vault-base-requirements.md` — 需求与契约
2. `docs/vault-base-roadmap.md` — 里程碑与当前进度
3. `docs/storage-layout.md` — **存储位置规范，强制**
4. `docs/commands.md` / `docs/ai-assistant.md` — 按任务选读

工作区里的 `_doc/` 是本地笔记、草稿和交接文档，已在 `.gitignore` 中，**不要提交，也不要当产品文档引用**。

## 常用命令

```powershell
pnpm typecheck
pnpm test
pnpm web:build
pnpm kbo:build
pnpm --filter kbo-desktop build:main
pnpm --filter kbo-desktop start
```

真实环境变量：`KBO_BASE_ROOT` 指定 Base 目录；测试必须用 `KBO_UI_FILE`、`KBO_AI_FILE`、`KBO_SECRETS_FILE` 等覆盖，禁止读写真实 `~/.kbo`。

## 存储位置（强制）

任何新增持久化数据，先在本节或 `docs/storage-layout.md` 登记，再写代码。

```text
L0 环境目录  KBO_HOME（PC `~/.kbo`；移动端应用容器内 `kbo/`）  本机、私有、可丢弃、不同步
L1 Base      <KBO_HOME>/base（可用 KBO_BASE_ROOT 覆盖）       控制面，Git 仓库
L2 Vault     <vault>/documents/ ...                           库，文档正文事实源
```

| 数据 | 放哪 | 进 Git |
|---|---|---|
| 文档、附件 | Vault（移动端 `KBO_HOME/vaults/`） | 是 |
| 删除的文档 | `Vault/.trash/<timestamp>/` | 否 |
| 索引、同步状态、锁 | `Vault/.kbo/`（SQLite） | 否 |
| 设备、Vault、同步/备份策略 | `Base/base.json` | 是 |
| 设备状态/索引 | `Base/devices/<deviceId>.db` | 是 |
| 其它设备 DB 缓存、模板缓存、临时目录 | `Base/local/` | 否 |
| UI 偏好、快捷键 | `KBO_HOME/ui.json` | 否 |
| AI profile、会话、模型缓存 | `KBO_HOME/ai.json`、`KBO_HOME/ai/` | 否 |
| AI API Key、记住的设备密码 | `KBO_HOME/ai-keys.bin`、`secrets-unlock.bin`（safeStorage） | 否 |
| Secure Materials | `KBO_HOME/secrets.enc` | 否 |
| 普通材料登记 | `KBO_HOME/materials.json` | 否 |

硬规则：

- CLI、`kbo web`、Electron 共用同一个 `KBO_HOME`；Electron `userData` 只放 Chromium profile。
- `base.json` 不放密钥、令牌、密码、正文。
- 密钥、会话、缓存、偏好不进 Base、不进 Vault、不进快照。
- 快照不放在 Vault 内。
- 环境变量只登记名称和用途，值不落盘。
- 路径集中解析（目标 `src/paths.ts`）；业务代码不散落 `homedir()` 拼接。
- 原子写：同目录 `*.tmp` → `rename`；敏感文件 `0600`。
- 配置格式保持 JSON（`base.json`、`ui.json`、`ai.json`、`materials.json`）；SQLite 只用于可重建的索引/状态/会话，不作为唯一副本。
- `KBO_HOME` 不放进 OneDrive、iCloud Drive、Dropbox 等第三方同步目录；移动端 `KBO_HOME` 排除系统备份。

## 代码约定

- TypeScript strict，React 19 + Vite 8；包管理只用 `pnpm`。
- 代码与注释用英语；UI 文案与文档用中文。
- 遵循单一职责与 DRY；删除死代码，不保留注释掉的实现。
- 前端：Reader 用 `reader.css` + CSS token；Base / Assistant / Shell 用 Tailwind + `src/web/app.css` 语义 token（`--kbo-app-*`）。
- 传输分层：`src/base/dispatch.ts` 是 IPC 与 HTTP 共用的 action 分发；renderer 不直接碰文件系统。
- AI 工具默认只读；写操作只能产生提案，应用前校验 `expectedHash`。
- 工具与文档边界：Agent 不能管理 Base、不能读密钥、不能访问未登记路径。

## 测试与提交

- 改动后至少跑：`pnpm typecheck` + `pnpm test`；涉及前端再跑 `pnpm web:build`；涉及 Electron 再跑 `build:main` 和 smoke。
- 提交信息用英语、Conventional Commits，例如 `feat: add bring-your-own-key assistant`。
- 一个提交只做一件事；文档与实现同批提交。
- 不提交 `_doc/`、`dist/`、`dist-cli/`、`node_modules/`、真实 `base.json`、任何密钥或凭据。
