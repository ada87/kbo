# Obsidian Headless 调研

日期：2026-12-09  
状态：调研，不包含实现  
对象：`obsidian-headless@0.0.14`（open beta，2026-08 发布）  
来源：

- <https://obsidian.md/help/sync/headless>
- <https://obsidian.md/help/publish/headless>
- <https://www.npmjs.com/package/obsidian-headless>
- npm tarball 反查（仅观察行为，不复制实现）

## 0. 结论

Obsidian Headless 不是“本地 Vault 的无头 API”，而是 **Obsidian 云服务（Sync / Publish）的无 GUI 客户端**：

- 必须登录 Obsidian 账号，Sync 需要订阅。
- 协议是 Obsidian 私有的，数据存在 Obsidian 服务器。
- 目标是 CI、服务器、Agent、定时任务，不需要桌面 App。

它验证了“同步和发布不该依赖 GUI”，但它不是我们的实现模板：我们的卖点是自带存储（Git / WebDAV / S3）、无账号、无订阅。真正值得借鉴的是它的**工程机制**，不是它的服务形态。

## 1. 产品形态

| 项 | 值 |
|---|---|
| 包名 | `obsidian-headless` |
| 版本 | 0.0.14（open beta） |
| 命令 | `ob` |
| 运行时 | Node.js 22+ |
| 依赖 | `commander`、`better-sqlite3`、可选原生 `btime` |
| 授权 | UNLICENSED（闭源） |
| 前提 | Obsidian 账号；Sync 需要订阅；Publish 需要订阅 |

安装：

```shell
npm install -g obsidian-headless
ob login
```

## 2. 命令面

### Sync

```text
ob sync-list-remote                 列出账号下的远程 Vault
ob sync-list-local                  列出本机已配置的 Vault
ob sync-create-remote               创建远程 Vault
ob sync-setup                       本地目录绑定远程 Vault
ob sync                             一次性同步
ob sync --continuous                持续同步，监听文件变化
ob sync-config                      查看/修改同步设置
ob sync-status                      查看状态和配置
ob sync-unlink                      断开并删除本地凭据
```

`sync-setup` 关键参数：

- `--vault <id|name>`
- `--path <local-path>`，默认当前目录
- `--password`，E2E 密码，缺省交互输入
- `--device-name`，出现在版本历史和冲突文件名里
- `--config-dir`，默认 `.obsidian`

`sync-config` 关键能力：

| 配置 | 取值 | 说明 |
|---|---|---|
| `--mode` | `bidirectional` / `pull-only` / `mirror-remote` | 只下载 / 下载并回滚本地改动 |
| `--conflict-strategy` | `merge` / `conflict` | 冲突时合并或生成冲突副本 |
| `--file-types` | image/audio/video/pdf/unsupported | 附件类型过滤 |
| `--configs` | app/appearance/hotkey/core-plugin/... | 是否同步 `.obsidian` 配置 |
| `--excluded-folders` | 逗号分隔 | 选择性同步 |

### Publish

`publish-list-sites`、`publish-create-site`、`publish-setup`、`publish`、`publish-config`、`publish-site-options`、`publish-unlink`。发布按 frontmatter `publish: true` 选文件，支持 `--dry-run`、`--all`。

Publish 不是我们的方向，略过。

### 输出契约

- 大多数命令支持 `--json`。
- JSON 模式下：进度信息被抑制，密码提示被禁用，错误写 stderr，退出码非 0。
- 这对 Agent/CI 很关键，比“人类可读输出 + 解析”可靠。

## 3. 从 0.0.14 包内观察到的实现

说明：以下来自对 npm 包 `cli.js` 的静态观察，版本升级后可能变化。

### 配置目录

```text
Windows / macOS:  ~/.obsidian-headless/
Linux:            ~/.config/obsidian-headless/   (尊重 XDG_CONFIG_HOME)

sync/<vaultId>/
  config.json      绑定信息：vaultId、host、deviceName、mode、filters、encryption
  state.db         同步状态
  sync.log         同步日志

publish/<site>/
  config.json

auth_token         账号 token，文件权限 0600
```

- 账号 token 也可以从环境变量 `OBSIDIAN_AUTH_TOKEN` 读取。
- 没有发现系统钥匙串调用；凭据就是 0600 文件或环境变量。

### 状态库

`state.db` 使用 SQLite（`better-sqlite3`），WAL 模式，至少包含：

```text
meta           key/value
local_files    path -> 本地 hash/状态
server_files   path -> 远端 hash/状态
pending_files  待处理队列
```

这是典型的“本地状态 + 远端状态 + 待办队列”三表模型。它不依赖远端提供历史，自己维护三方对账所需的最小状态。

### 并发锁

同步前在 Vault 根目录创建 `.sync.lock` 目录，并周期性写 mtime 作为心跳；退出时删除。第二个进程拿不到锁就不会并发同步。

这解决的是我们目前“互斥锁只在本进程内有效”的问题。

### 传输

- WebSocket（`ws://` 本地 / `wss://` 远端）。
- 连接时携带 token、vault id、客户端版本、设备名。
- 上传走 HTTP，带 `obs-token`、`obs-id`、`obs-path`、`obs-hash` 头。
- 断线后 `--continuous` 模式会重新请求同步。

### 加密

- E2E 使用 `scrypt` 派生密钥，AES-GCM 加密块，带 encryption version。
- 密码缺省交互输入；`--json` 模式下必须显式传 `--password`。
- 没有把密码写入配置；配置里是 salt/version 等元数据。

### 冲突与设备

- 冲突副本命名：`<文件名> (Conflicted copy <device> <time>).<ext>`。
- 设备名默认 `${hostname} (${platform})`，可覆盖。
- 同步日志单独写 `sync.log`，不塞进状态库。

### 文件系统细节

- `--continuous` 用 `fs.watch`，非持久句柄。
- 下载后尝试恢复文件创建时间（Windows/macOS 的 `btime` 原生插件）；Linux 不支持则跳过。
- 退出码可观察到 2（未登录/配置错误）、3（配置不存在）等语义化取值。

## 4. 与我们的对比

| 维度 | Obsidian Headless | KBO 现状 |
|---|---|---|
| 存储 | Obsidian 服务器 | 用户自己的 Git / WebDAV / S3 |
| 账号 | 必须登录 | 无账号 |
| 协议 | 私有 | Git 标准；云 provider 走 rclone |
| 运行 | Node 22 独立进程 | Node + tsx；Electron 内嵌 |
| 状态 | 每 Vault `state.db` | 只有 `replica.lastSyncAt/status/error` |
| 并发 | 文件锁 + 心跳 | 仅进程内互斥 |
| 模式 | 双向 / 只拉 / 镜像远端 | push / pull / bidirectional |
| 选择性同步 | 文件夹、附件类型、配置类别 | schema 有 include/exclude，Git 未执行 |
| 冲突 | merge 或冲突副本 | Git 冲突中止，不自动合并 |
| 持续同步 | `--continuous` | scheduler 的 `onOpen` / `interval` |
| 状态查询 | `sync-status` | GUI 卡片 + `--json` 输出 |
| 解绑 | `sync-unlink` | 无 |
| 凭据 | 0600 token 文件 / env | 不存凭据；系统 git/rclone |
| 退出契约 | `--json` + 语义化退出码 | `--json`，退出码只有 0/1 |

## 5. 可以直接借鉴的部分

### P0：先补可靠性

1. **Vault 级文件锁 + 心跳**
   放 `<vault>/.kbo/sync.lock` 目录，mtime 心跳；拿不到就退出并报告“另一个同步在运行”。
   解决多开 CLI、Electron 和 dev server 同时同步的问题。

2. **每 Vault 的同步状态库**
   Git 可以继续用 git 自己的状态；WebDAV/S3 必须有对账状态。
   建议表：`meta`、`local_files`、`remote_files`、`pending`，放 `.kbo/sync-state.db`，可重建，不进 Git。
   这和 Vault 索引是两套库，不要混。

3. **`sync-status` / `sync-unlink`**
   CLI 增加 `kbo sync --status`、`kbo sync --unlink`；GUI 的 Vault 卡片显示模式、设备名、最后结果。
   `unlink` 只删本机绑定和凭据引用，不动 Vault 文件。

4. **JSON 非交互契约**
   `--json` 时禁止一切交互提示，进度写 stderr，错误用语义化退出码（2=配置/认证，3=不存在，1=执行失败）。
   Agent 和 CI 只依赖 stdout 的 JSON。

### P1：同步语义

5. **补 `pull-only` 和 `mirror-remote`**
   现在的 `pull` 遇到本地改动会冲突；`pull-only` 应忽略本地改动。`mirror-remote` 会回滚本地，必须显式开启并先做快照。
   命名可以直接用 Obsidian 的三个模式，用户认知成本低。

6. **`--watch` / 持续同步**
   scheduler 已经有 interval；再提供 `kbo sync --watch` 给服务器/CLI 场景，复用同一套锁和状态库。

7. **选择性同步真正生效**
   Git 端可以转成 `.gitignore` 或 `git add` 路径过滤；云 provider 端按 `include/exclude` 和附件类型过滤。
   现在 schema 里有字段但不执行，是误导。

8. **冲突副本命名**
   文件级冲突用 `<name> (conflicted copy <device> <time>).<ext>`，设备名取 Base 里的 device name，而不是主机名。
   用户能看懂，也不会丢内容。

9. **`sync.log`**
   每 Vault 单独日志，记录 attempt、plan、结果、错误码；不写进 `base.json`，避免 Base 膨胀。

### P2：以后再说

10. 断线重连与退避重试。现在失败就结束，等下一次调度。
11. 文件创建时间保留。只有迁移到对象存储下载场景才需要。
12. 配置类别同步（`.obsidian`）。我们不是 Obsidian，暂不需要。

## 6. 不借鉴的部分

| 不借鉴 | 原因 |
|---|---|
| 账号 + 订阅 + 私有协议 | 我们的差异就是自带存储、无账号 |
| 把 token 存普通文件 | 我们保持不存凭据；若将来做账号，用系统钥匙串 |
| Publish | 另一个产品，不在当前范围 |
| `btime` 原生插件 | 当前不需要，徒增多平台构建 |
| “同一设备只能用桌面或 Headless 之一” | 这是他们的限制；我们要用锁保证同一 Vault 只有一个同步引擎，而不是禁止多端 |

## 7. 对我们同步设计的修正

当前 Git 同步能跑，但只是“调 git”。要支撑 WebDAV/S3 和多进程，需要补三层：

```text
SyncLock        每个 Vault 一把锁，带心跳
SyncState       每个 Vault 一份对账状态（云 provider 必需）
SyncRunner      统一 execute(policy, plan) -> report，写日志和状态
```

`BaseService` 只负责解析 policy 和记录结果，不直接碰 provider 细节。这样 Git、WebDAV、S3 走同一条执行链，锁、状态、日志只实现一次。

## 8. 建议落地顺序

| 顺序 | 改动 | 成本 | 收益 |
|---|---|---|---|
| 1 | Vault 级文件锁 | 0.5 天 | 修掉已知并发漏洞 |
| 2 | `sync-status` / `sync-unlink` + 退出码 | 1 天 | 可运维、可诊断 |
| 3 | `sync-state.db` 抽象 + Git 适配 | 2–3 天 | 为云 provider 铺路 |
| 4 | `pull-only` / `mirror-remote` | 1–2 天 | 模式完整，风险可控 |
| 5 | `--watch` | 1 天 | 服务器/CLI 场景 |
| 6 | 选择性同步执行 | 1–2 天 | 去掉“字段存在但不生效” |
| 7 | WebDAV/S3 执行器 | 1 周 | 兑现内置同步的产品承诺 |

前 3 项不依赖云 provider，建议在 Electron 打包前做掉。第 7 项单独排期。

## 9. 附：CLI 调研里仍然成立的结论

CLI 不是目标形态（它控制运行中的 App，包含 `eval`、插件安装等 Agent 高危能力），但有三点值得记住：

1. **Agent 入口要窄**：我们只暴露文档读写，Base 管理只在 CLI，是对的。
2. **阅读能力值得借**：outline、links/backlinks、properties/tags、search 行号，这些是阅读器功能，不是 CLI 功能。
3. **安装形态值得借**：CLI 随 App 安装并注册 PATH；Electron 打包时把 `kbo` 一起带上。
4. **命名冲突**：Obsidian 的 **Bases** 是表格视图，我们的 **Base** 是控制面；首次出现时写 **KBO Base**。
