# KBO 存储位置规范

日期：2026-12-10
状态：规范（新增持久化数据前必须先读本文件）

本文是 KBO 所有运行时数据的唯一位置规范。任何新增文件、缓存、索引、密钥、会话、日志，都必须先在这里登记，再写代码。

## 1. 三层结构

```text
L0 环境目录    本机、私有、可丢弃、绝不同步（KBO_HOME）
L1 Base        控制面，一个 Git 仓库，只有配置和本机运行态
L2 Vault       库（正文事实源），每个 Vault 一个目录，可同步、可备份
```

| 层 | 是什么 | 进 Git | 跨设备同步 | 可重建 |
|---|---|---|---|---|
| L0 环境目录 | 设备上的应用状态：偏好、密钥、会话、缓存 | 否 | 否 | 多数可 |
| L1 Base | `base.json` + 设备状态 DB + 本机运行态 | 部分 | 部分（`base.json`） | 否（配置） |
| L2 Vault | Markdown 正文、附件 | 可选 | 是（同步策略） | 否（事实源） |

原则：

```text
文档正文只放 Vault。
配置只放 Base。
密钥、偏好、会话、缓存只放环境目录。
```

### 1.1 KBO_HOME

所有平台共用同一个逻辑根 `KBO_HOME`，物理路径由平台决定：

| 平台 | KBO_HOME | 说明 |
|---|---|---|
| PC（Windows / macOS / Linux） | `~/.kbo` | CLI、`kbo web`、Tauri 桌面壳共用同一份 |
| 移动端（iOS / Android） | 应用容器内的 `kbo/` | 由系统分配，不写死绝对路径 |

解析顺序：`KBO_HOME` 环境变量 > 平台默认值 >（仅沙盒发行版）桌面壳容器目录。

规则：

- 同一台 PC 上，Rust CLI、`kbo web`、Tauri 桌面壳必须读写**同一个** `KBO_HOME`；不允许各自维护一份。
- Tauri WebView 的浏览器 profile（Local Storage、IndexedDB、GPU cache）由系统 WebView 管理，不属于 KBO 数据，不迁移、不备份。
- `KBO_HOME` 只存「这台设备自己的东西」；需要跨设备的内容放 Base 或 Vault。

## 2. L0 环境目录

### 2.1 内容

| 文件 / 目录 | 内容 | 加密 | 状态 |
|---|---|---|---|
| `base/` | Base 默认位置（见第 3 节），可被 `KBO_BASE_ROOT` 覆盖 | 否 | 已实现（Rust） |
| `ui.json` | `lastVaultId`、`vaultModes`、`firstRunDone`、`keybindings` | 否 | 已实现（Rust） |
| `ai.json` | AI provider profile（服务商、模型、baseUrl），**不含 Key** | 否 | 已实现（Rust） |
| `ai/sessions/<id>.json` | 会话记录（后续迁入 `ai/state.db`） | 否 | 已实现（Rust） |
| `ai/models.json` | 模型列表缓存，TTL 1 天 | 否 | 已实现（Rust） |
| `ai/state.db` | 会话、消息、审计（SQLite，派生） | 否 | 计划 |
| `ai/audit.jsonl` | AI 写入提案审计 | 否 | 计划 |
| `secrets.enc` | Secure Materials（scrypt + AES-256-GCM） | 是 | 已实现（Rust） |
| `materials.json` | 普通材料登记（目录、代码根、环境变量名） | 否 | 已实现（Rust） |
| `addons.json` | 附功能开关（设备级） | 否 | 已实现（Rust） |
| `logs/` | 本机日志 | 否 | 计划 |

OS 凭据库（不在 `KBO_HOME` 内；Rust 后端经 `keyring` 使用同名条目，无 keyring 时退化为会话内存/不记住）：

| 条目 | 内容 | 状态 |
|---|---|---|
| service `com.xdnote.kbo` / account `ai-keys` | JSON `{ [profileId]: apiKey }`，AI API Key | 已实现（Rust，可选） |
| service `com.xdnote.kbo` / account `secrets-unlock` | 本机记住的设备密码 | 已实现（Rust，可选） |

规则：

- 环境目录的任何内容都不进 Git、不进 Base、不进快照、不同步。
- OS 凭据库由系统保护（Windows Credential Manager / macOS Keychain / Linux Secret Service），不写入 `KBO_HOME` 文件；`kbo web` 无 OS 凭据时退化为进程内存 Key。
- 旧 Electron 的 `KBO_HOME/ai-keys.bin`、`secrets-unlock.bin` 已废弃，不再读取；Rust 后端通过 `keyring` 读写 `com.xdnote.kbo` 的 `ai-keys` / `secrets-unlock` 条目，不可用时退化为会话内存或每次手动解锁。
- 密钥类文件（`secrets.enc`）必须以 `0600` 写入。
- 删掉环境目录 = 丢本机偏好和密钥，不丢文档。

### 2.2 移动端

```text
<应用容器>/kbo/              KBO_HOME
  base/                      Base（只读镜像；手机不做 Base 管理）
  vaults/<vaultId>/          replica 正文
  ui.json  materials.json  ai.json  secrets.enc  ai/
<应用容器>/Library/Caches/kbo/  （iOS）纯缓存
<应用容器>/cache/kbo/           （Android）纯缓存
```

- 用平台 API 解析，禁止硬编码 `Document/2` 之类的绝对路径。
- 不使用用户可见的 `Documents` / 外部存储目录放活数据：iOS 会暴露给 Files 并进 iCloud，Android 可能进 Google Drive；两边都会与 KBO 自己的同步产生重复文件和冲突副本。
- **整个 `KBO_HOME` 排除系统备份**：iOS 设 `NSURLIsExcludedFromBackupKey`；Android 设 `android:allowBackup=false` 或用备份规则排除 `kbo/`。备份职责统一交给 KBO 的快照和同步，避免云端同时持有两份数据。
- 纯缓存（模型列表、缩略图、预览、临时解压）放系统缓存目录，操作系统可以随时清理。
- 需要把文档给外部应用时，复制导出，不让外部应用直接指向活目录。

## 3. L1 Base

Base 是控制面，位置固定、由 KBO 管理（类似 Enpass 的 vault）：

- 桌面默认 `KBO_HOME/base`，可用 `KBO_BASE_ROOT` 指向已有的 Git 克隆（例如 `D:/kbo-base`）。
- 移动端固定 `KBO_HOME/base`，只读镜像，不提供管理界面。

```text
Base/
  base.json                     # 唯一事实源，进 Git
  devices/
    <deviceId>.db               # 设备状态 / 索引，owner 设备写
    <deviceId>.status.json      # 高频状态（可选，避免 DB 频繁写）
  local/                        # 本机运行态，gitignore
    peers/
      <deviceId>.db             # 该设备对其他设备 DB 的只读缓存
    cache/
      templates/<id>/<version>/
    temp/
```

| 路径 | 写入方 | 进 Git | 说明 |
|---|---|---|---|
| `base.json` | Base 管理面 | 是 | 设备、Vault、Replica、同步/备份策略、模板登记 |
| `devices/<deviceId>.db` | 该设备自己 | 是 | 设备索引与状态；只存索引，不存正文、不存凭据 |
| `devices/<deviceId>.status.json` | 该设备自己 | 是 | `lastSeen`、健康状态等高频小数据 |
| `local/peers/<deviceId>.db` | 非 owner 设备 | 否 | 覆盖式下载的只读缓存，可删除重建 |
| `local/cache/templates/` | 本机 | 否 | 模板缓存；删除不影响已有 Vault |
| `local/temp/` | 本机 | 否 | 解压、校验、恢复的中间目录 |

规则：

- `base.json` 是 Base 的唯一事实源；`Base` 不是 Vault，不能被文档工具索引。
- 除 `base.json`、`devices/*.db`、`devices/*.status.json`、`local/` 之外，不要往 Base 根目录加任何东西。
- `.db` 只放可重建的索引/状态，不放正文、不放凭据、不放密钥。
- 共享 JSON（`base.json`）用 Git 文本合并；不要对共享文件用覆盖式同步。
- 不直接打开同步目录里的 live SQLite：先下载到 `local/temp/`，校验 checksum 和 `PRAGMA integrity_check`，再只读打开。
- `local/` 必须出现在 `.gitignore`；Base 仓库按同样规则维护。
- 移动端只读：不回写 `base.json`，只拉取。

## 4. L2 Vault（库）

Vault 就是库：正文的事实源。核心库（Core Vault）默认位于 `{data_dir}/com.xdnote.kbo/main`（Windows 为 `%APPDATA%\com.xdnote.kbo\main`），可用 `KBO_CORE_VAULT` 覆盖；不放在 `KBO_HOME` 内，避免清理 L0 环境目录时丢失文档。

目录结构由模板决定，KBO 只约定内部保留目录：

```text
<Vault>/
  corevault.json                # 核心库标记与身份，仅核心库有；进 Git、进快照
  documents/                    # 或模板定义的其它正文目录
  attachments/
  .kbo/                         # 本机索引与状态，gitignore
    index.db                    # 可重建索引（SQLite）
    sync-state.db               # 同步状态，可重建
    sync.lock/                  # 同步互斥 + 心跳
    audit.log                   # 本机审计
  .trash/<timestamp>/<path>     # 删除落点，可恢复
  .git/                         # Git provider 管理；WebDAV/S3 模式没有
```

| 路径 | 进 Git | 进快照 | 说明 |
|---|---|---|---|
| `corevault.json` | 是 | 是 | 核心库标记：`version`、`tag: "corevault"`、`id`、`name`、`description`、`createdAt` |
| `documents/`、`attachments/` | 是 | 是 | 事实源 |
| `.kbo/` | 否 | 否 | 索引、同步状态、锁、本机审计 |
| `.trash/` | 按 Vault 策略 | 否 | 可恢复的删除区 |
| `.git/` | — | 否 | 由 provider 管理 |

规则：

- 文件是事实源；`.kbo/` 里的东西都可以删掉重建。
- 快照不进 Vault 内部，放独立备份目标，避免递归和同步冲突。
- 删除不直接 unlink，先进 `.trash/<timestamp>/`。
- 不允许把密钥、设备密码、API Key 写进 Vault 的任何文件。
- 移动端 Vault 在 `KBO_HOME/vaults/<vaultId>`，桌面位置由该设备的 replica 路径决定。

## 5. 数据格式

### 5.1 配置用 JSON

`base.json`、`ui.json`、`addons.json`、`ai.json`、`materials.json` 保持 JSON，不换 YAML / TOML。

- 这些文件由程序写入、原子替换、需要 Git diff 和文本合并。
- YAML 需要额外依赖、隐式类型陷阱多，且自动重写会丢失注释；TOML 没有 null，`devices → vaults → replicas` 这类嵌套数组表达笨重。
- 可读性靠稳定 key 顺序和 `docs/` 示例保证；不靠换格式。
- 以后若要支持手写注释，优先增加只读的 `jsonc` 解析，而不是改配置格式。

### 5.2 索引与状态用 SQLite

| 数据 | 存储 | 理由 |
|---|---|---|
| Base 配置、UI 偏好、材料登记、AI profile | JSON | 需 diff、合并、手改 |
| Vault 文档索引、同步状态 | `Vault/.kbo/*.db` | 高频、可重建 |
| AI 会话 / 消息 / 审计 | `KBO_HOME/ai/state.db` | 追加型、按会话和时间查询 |
| Base 设备状态 | `Base/devices/<id>.db` | 设备私有索引 |
| 模型列表、缩略图、预览 | 内存 + 缓存文件 | 纯缓存 |

- **SQLite 只用于派生数据**，任何时候都能从文件重建；不作为唯一副本。
- 迁移前先评估两套原生栈的成本：Node 侧 `.node` 原生模块需要按 Node 版本与 SEA 宿主重新打包；RN 侧是另一套实现，schema 必须能各自重建。
- 移动端 v1 可以不落地 SQLite，只读 replica 用内存索引；接口按可替换设计。

## 6. 新数据放哪：决策表

| 数据类型 | 位置 | 进 Git | 跨设备 | 需要设备密码 | 丢了会怎样 |
|---|---|---|---|---|---|
| 文档、附件 | Vault（移动端 `KBO_HOME/vaults/`） | 是 | 是 | 否 | 丢内容，靠快照恢复 |
| 删除的文档 | `Vault/.trash/` | 否 | 否 | 否 | 少一次恢复机会 |
| 文档索引 | `Vault/.kbo/index.db` | 否 | 否 | 否 | 重建索引 |
| 同步状态、锁 | `Vault/.kbo/` | 否 | 否 | 否 | 下次同步重建 |
| 设备、Vault、同步策略 | `Base/base.json` | 是 | 是 | 否 | 丢配置，靠 Base 仓库恢复 |
| 设备状态 / 索引 | `Base/devices/<id>.db` | 是 | 只读缓存 | 否 | 重建 |
| 其它设备 DB 缓存 | `Base/local/peers/` | 否 | 否 | 否 | 重新下载 |
| 模板缓存 | `Base/local/cache/templates/` | 否 | 否 | 否 | 重新导入 |
| UI 偏好、快捷键 | `KBO_HOME/ui.json` | 否 | 否 | 否 | 回到默认 |
| AI profile、会话、模型缓存 | `KBO_HOME/ai.json`、`ai/` | 否 | 否 | 否 | 重配、重聊 |
| AI API Key | OS 凭据库 `com.xdnote.kbo/ai-keys` | 否 | 否 | 否（OS 凭据） | 重新录一次 |
| Secure Materials | `KBO_HOME/secrets.enc` | 否 | 否 | 是 | 数据不可恢复 |
| 记住的设备密码 | OS 凭据库 `com.xdnote.kbo/secrets-unlock` | 否 | 否 | 否（OS 凭据） | 手动解锁一次 |
| 普通材料登记 | `KBO_HOME/materials.json` | 否 | 否 | 否 | 重新登记 |
| 附功能开关 | `KBO_HOME/addons.json` | 否 | 否 | 否 | 重新开关 |
| 日志、审计 | `KBO_HOME/logs/`、`Vault/.kbo/audit.log` | 否 | 否 | 否 | 丢历史 |

判断顺序：

1. 是文档正文或附件 → Vault。
2. 需要跨设备共享的配置 → `base.json`。
3. 设备自己的状态/索引，且值得跟着 Base 走 → `Base/devices/<id>.db`。
4. 只是这台机器的偏好、密钥、会话、缓存 → `KBO_HOME`。
5. 都能重建且只服务本机 → `local/` 或 `.kbo/`。

## 7. 实现规范

### 7.1 路径集中解析

- 所有默认路径在 Rust `crates/base/src/paths.rs` 解析（`KBO_HOME`、`KBO_BASE_ROOT`、各数据文件）。业务代码不自行拼 `homedir()`。
- 已收敛的模块：`crates/base/src/paths.rs`、`crates/service/src/prefs.rs`、`crates/service/src/addons.rs`、`crates/service/src/secrets.rs`、`crates/service/src/materials.rs`、`crates/service/src/ai/stores.rs`、`crates/service/src/state.rs`。
- Tauri 壳与 Rust CLI 通过 `crates/*` 解析数据路径，不把路径解析透传到 renderer。
- 移动端路径只在 RN 原生层解析，通过 bridge 传给 WebView/reader。

### 7.2 环境变量覆盖

```text
KBO_HOME              覆盖 KBO_HOME 根
KBO_BASE_ROOT         Base 根目录
KBO_CORE_VAULT        核心库默认目录（覆盖平台数据目录下的 com.xdnote.kbo/main）
KBO_UI_FILE           KBO_HOME/ui.json
KBO_AI_FILE           KBO_HOME/ai.json
KBO_AI_SESSIONS_DIR   KBO_HOME/ai/sessions
KBO_AI_MODELS_FILE    KBO_HOME/ai/models.json
KBO_AI_KEY            进程内注入 AI Key（kbo web）
KBO_SECRETS_FILE      KBO_HOME/secrets.enc
KBO_MATERIALS_FILE    KBO_HOME/materials.json
KBO_ADDONS_FILE       KBO_HOME/addons.json
KBO_DEVICE_ID         覆盖 BaseDocumentStore 选用的设备 id（默认第一个 device）
```

- 测试必须用覆盖变量，禁止写真实 `KBO_HOME` 或真实 Base。
- 新增长期存在的文件，同时提供对应覆盖变量。

### 7.3 写入与权限

- 原子写：同目录 `*.tmp` → `rename`，覆盖前不破坏旧文件。
- 敏感文件写入后 `chmod 0600`；目录 `0700`。
- JSON 文件必须带 `version` 字段；解析失败回退默认并保留原文件，不静默删除。
- SQLite 开 WAL，只由单进程写入；跨进程访问用文件锁。

### 7.4 禁止清单

- 不在 `base.json` 里放密钥、令牌、密码、正文。
- 不把文档正文、索引、会话写进 `KBO_HOME`（会话除外）。
- 不把快照放进 Vault。
- 不把环境变量值落盘（只登记名称和用途）。
- 不在仓库内写运行时数据（`dist/`、`node_modules/`、`_doc/` 已 gitignore）。
- 不让 renderer 直接读写磁盘路径，一律走 Tauri invoke / HTTP action。
- 不把 `KBO_HOME` 放进任何第三方同步目录（OneDrive、iCloud Drive、Dropbox）。

## 8. 当前实现状态

| 项 | 状态 |
|---|---|
| `KBO_HOME/ui.json` | 已实现（Rust） |
| `KBO_HOME/ai.json`、`ai/sessions`、`ai/models.json` | 已实现（Rust） |
| `KBO_HOME/secrets.enc` | 已实现（Rust） |
| AI Key、记住的设备密码 | 已实现（Rust，OS 凭据库可选） |
| Base 位置 | 已统一为 `KBO_HOME/base`，`KBO_BASE_ROOT` 可覆盖；Rust 已实现 |
| 核心库默认目录与 `corevault.json` | 已实现（Rust，`KBO_CORE_VAULT` 可覆盖） |
| `Base/devices/<id>.db` | 未实现 |
| `Base/local/` | 未实现 |
| `Vault/.kbo/` 索引与同步状态 | 部分（同步有状态；SQLite 索引未做） |
| `Vault/.trash/` | 未实现（写提案阶段落地） |
| `KBO_HOME/materials.json` | 已实现（Rust） |
| `KBO_HOME/addons.json` | 已实现（Rust） |
| `KBO_HOME/ai/state.db`、`logs/` | 未实现 |
| 移动端容器布局与备份排除 | 未实现 |
