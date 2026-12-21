# Vault / Base 数据管理与同步需求

日期：2026-12-08  
状态：需求基线 v0.1，待评审  
范围：PC 端 Base、Vault 数据层、Git / WebDAV / S3 同步、加密快照、恢复与校验。

> 产品名：**KBO**（Knowledge Base Organizer）。`Base` 仍是控制面内部概念；CLI 命令是 `kbo`。

> 本文只定义需求、边界和验收标准，不包含代码骨架。骨架等需求评审通过后再出。

## 1. 结论

1. **Base 是控制面，不是默认的全量数据主副本。** 它保存“恢复配方”和策略，不默认保存所有 Vault 的正文。
2. **Vault 是数据面。** 文档以普通文件为事实源，SQLite 只做可重建索引。
3. **同步和备份分开。** Git / WebDAV / S3 是同步；加密快照是独立备份。同步不是备份。
4. **Base 不存凭据。** 第二台设备初始化时，Base 和每个 Vault 都要在设备上重新认证。
5. **一个 Vault 一个主同步 provider。** v1 支持 Git、WebDAV、S3；不做双写。
6. **管理只在 PC GUI。** Base 管理不暴露给 Agent、AppFunctions 或 MCP；手机 v1 只做 replica。
7. **Base 不是运行时依赖。** 日常打开、搜索、编辑 Vault 不经过 Base。

### 1.1 目标

- 在 PC 上管理多个 Vault、多个设备副本和同步策略。
- 第二台设备可以通过 Base 恢复 Vault，并验证恢复结果。
- 同步失败、误删、远程损坏时可恢复，不把坏状态传播到其他副本。
- 文档工具和 Base 管理权限分离，Agent 只能读写文档，不能管理 Vault。

### 1.2 非目标

- 多端实时协作。
- 手机端 Base 管理。
- PC 远程编排其他设备。
- 后台自动 push、git 与云存储双写。
- Google Drive、OneDrive、Dropbox 等更多云 provider（v1 只做 WebDAV + S3）。
- 原生手机 WebDAV/S3 同步。
- 在 Base 内运行无人值守的 LLM Wiki 引擎；助理只按用户请求执行，不后台运行。
- 在线模板市场、评分/分发平台、脚本化模板。

### 1.3 与 Obsidian 的关系（定位）

Obsidian 是重要参考对象，但不是要复刻的产品形态。三个已确认的差异：

| 维度 | Obsidian | 本项目 |
|---|---|---|
| 同步 | 依赖社区插件（Git、WebDAV 等） | 内置 Git / WebDAV / S3，不需要插件 |
| 主要输入 | 用户手写为主 | AI 或其它 Agent 生成、调用生成；手改必须支持，但主路径是 read |
| 管理层 | 无 Base，Vault 由用户自己组织 | Base 横向管理多设备，纵向管理多个 repo / 同步 / 备份 |

由此得到的实现约束：

1. 同步是产品能力，不是插件；provider 由 Base 配置并执行。
2. 读优先。搜索、读取、引用是主路径；写入是辅助能力，默认只读。
3. 单个 Vault 不承担管理职责。设备、副本、同步、备份的编排都在 Base；Vault 保持普通 Markdown 仓库，能被 Obsidian 直接打开。
4. 不要求用户手写 `base.json`。GUI/CLI 负责写，文件只是事实源和灾备形态。

最终形态未定，以上只固定差异，不固定 UI。

## 2. 术语

| 术语 | 含义 |
|---|---|
| Base | 数据区 / 控制面，不是 Vault；保存设备、Vault、副本、同步策略、模板和恢复配方 |
| Vault | 一个文档仓库；文件是事实源，索引可重建 |
| Replica | 某个 Vault 在某个设备上的实例；有路径、角色、启用状态 |
| Device | 一台设备；PC、手机或以后的其他终端 |
| SyncProvider | Git、WebDAV、S3 等同步实现 |
| Snapshot | 某个时间点整个 Vault 的加密只读副本，独立于同步 |
| Template | Vault 的内容骨架和 Agent 约定，例如 plain、llm-wiki；可从外部导入 |
| Credential | 设备本地的认证材料；不写入 Base |

## 3. 总体架构

```text
Base（控制面）
  -> Device / Vault / Replica 注册表
  -> SyncPolicy / BackupPolicy
  -> Template 注册表
  -> 恢复配方

Vault（数据面）
  -> documents / attachments
  -> SQLite 索引（可重建）
  -> SyncProvider（Git / WebDAV / S3）
  -> Snapshot（加密备份）
```

### 3.1 设计原则

1. **Base 只做控制面。** 不默认保存正文，不参与日常读写。
2. **文件是事实源。** SQLite 索引损坏可以重建；不要让数据库成为唯一副本。
3. **同步不是备份。** 同步会传播删除；备份必须独立、不可变、可验证。
4. **认证在设备本地。** 不跨设备同步凭据；第二台设备重新认证。
5. **一个 Vault 一个主 provider。** 不做 git 与云存储同时双向写。
6. **恢复先验证再替换。** 不覆盖当前数据，不部分导入。
7. **管理和文档工具分离。** Agent 只能调用文档工具，不能管理 Base。

## 4. Base

### 4.1 形态

Base 是一个 Git 仓库，根目录只有 `base.json`：

```text
Base/
  base.json        # 唯一事实源，进 Git
```

- `base.json` 存设备、Vault、Replica、同步/备份策略、模板登记。
- 不含正文，不含凭据。
- Base 不作为普通 Vault 被文档工具索引。
- Base 可以由向导新建，也可以通过 clone 仓库或加密导出恢复。
- per-device 运行态（`state.db`、audit、模板缓存）尚未实现；实现后放 `local/` 并 gitignore。

### 4.2 数据模型

| 对象 | 关键字段 | 说明 |
|---|---|---|
| Device | `id`、`name`、`platform`、`appVersion`、`lastSeen`、`capabilities` | 设备注册；`lastSeen` 等运行态可放本地 |
| Vault | `id`、`name`、`template`（id/version）、`schemaVersion`、`createdAt` | 逻辑 Vault，不绑定路径 |
| Replica | `deviceId`、`path`、`role`、`enabled`、`lastSyncAt`、`status` | 路径属于副本，不属于 Vault |
| Remote | `provider`、`url` / `endpoint`、`branch` / `prefix`、`authType` | 不存 token、密码、私钥 |
| SyncPolicy | `direction`、`trigger`、`conflict`、`autoCommit`、`autoPush`、`maxDelete` | 每个 Vault 一份主策略 |
| BackupPolicy | `snapshot.enabled`、`beforeSync`、`retention`、`target`、`lastSnapshot` | 独立于 SyncPolicy |
| Template | `id`、`version`、`manifestVersion`、`source`、`checksum`、`permissions`、`schemaVersion` | 内容骨架和 Agent 约定；支持外部导入 |
| AuditEvent | 时间、操作者、动作、Vault、结果 | 本机审计；可选导出 |

`role` 取值：

- `primary`：主副本，默认写入方；v1 每个 Vault 只设一个。
- `replica`：其他可读写副本。
- `readonly`：只读副本，适合手机或研究型 Agent。
- `archive`：只做快照/归档，不参与日常同步。

`enabled` 分层：

- `vault.enabled`：全局暂停。
- `replica.enabled`：单设备暂停。
- `sync.enabled`：同步策略暂停。
- `snapshot.enabled`：备份暂停。

### 4.3 base.json 示例

```json
{
  "baseVersion": 1,
  "schemaVersion": 1,
  "createdAt": 1796688000000,
  "devices": [
    {
      "id": "pc-win",
      "name": "Windows PC",
      "platform": "windows",
      "capabilities": []
    }
  ],
  "vaults": [
    {
      "id": "personal",
      "name": "Personal",
      "description": "个人知识库",
      "enabled": true,
      "schemaVersion": 1,
      "template": {
        "id": "llm-wiki",
        "version": "1.0.0"
      },
      "replicas": [
        {
          "deviceId": "pc-win",
          "path": "D:\\Vaults\\personal",
          "role": "primary",
          "enabled": true
        }
      ],
      "sync": {
        "enabled": true,
        "remote": {
          "provider": "git",
          "url": "git@github.com:ada/personal.git",
          "branch": "main",
          "authType": "system-git"
        },
        "direction": "bidirectional",
        "trigger": "manual",
        "conflict": "keep-both",
        "autoCommit": true,
        "autoPush": false,
        "include": [],
        "exclude": [
          ".kbo/**",
          ".git/**"
        ]
      },
      "backup": {
        "snapshot": {
          "enabled": true,
          "beforeSync": true,
          "encryption": "age-passphrase",
          "retention": {
            "daily": 7,
            "weekly": 4,
            "monthly": 12
          },
          "target": {
            "kind": "s3",
            "endpoint": "https://s3.example.com",
            "region": "us-east-1",
            "bucket": "KBO-backups",
            "prefix": "snapshots/personal",
            "pathStyle": true
          }
        }
      }
    }
  ]
}
```

约束：

- `authType` 只是认证方式，不是凭据。取值建议：`system-git`、`system-rclone`、`device-keychain`。
- 可选 `accountLabel` 只是非敏感标签；默认不存。
- `base.json` 禁止出现 `token`、`password`、`secret`、`privateKey`、`passphrase` 等字段。
- `path` 属于 replica；同一 Vault 在不同设备可以不同。
- 示例时间用 ISO 8601 便于阅读；实现存储用 epoch ms（number），在边界转换。

### 4.4 设备与认证

第二台设备初始化顺序：

```text
安装 app / CLI
  -> Restore Base
  -> 认证 Base remote
  -> 拉取 / 导入 Base，校验 schema
  -> 选择 Vault
  -> 认证 Vault remote
  -> 恢复 replica，校验 manifest，重建索引
```

- 每台设备独立认证；不传输凭据。
- Base remote 不可用时，可以导入加密的 Base bundle；仍然需要文件或 passphrase。
- 认证失败要明确提示配置方法，不静默降级。
- 设备身份（keypair）不是 v1 必需；以后要做“新设备需旧设备批准”时再加，公钥可以放 Base，私钥只在设备 keychain。

### 4.5 Base 同步频率

- Base 的同步频率 = 配置变更频率，不是数据同步频率。
- 新增 Vault、新设备、改同步策略、升级模板时才需要同步。
- 默认手动 commit / push；不需要 daemon。
- 变更后做一次 Base 备份：Git remote 或加密导出。
- 如果 Base 丢失，Vault 仍然可用；只是恢复和管理配方丢失。
- Base 不是运行时依赖；日常 Vault 操作不经过它。

### 4.6 模板来源与扩展

v1 不做在线模板市场，但模板不能写死。模板是一个可验证的包，来源可以是内置、本地目录、Git 仓库、HTTPS 压缩包；以后可以接注册表/市场，格式不变。

模板包结构：

```text
<template>/
  template.json
  AGENTS.md
  raw/
  wiki/
  index.md
  log.md
```

`template.json` 示例：

```json
{
  "id": "llm-wiki",
  "name": "LLM Wiki",
  "version": "1.0.0",
  "manifestVersion": 1,
  "schemaVersion": 1,
  "minAppVersion": "0.1.0",
  "description": "Raw sources + LLM-maintained wiki.",
  "variables": [
    { "key": "title", "label": "Vault 名称", "required": true }
  ],
  "files": ["AGENTS.md", "raw/", "wiki/", "index.md", "log.md"],
  "permissions": {
    "scripts": false,
    "network": false
  }
}
```

应用模板后，Vault 写入 `template.lock`：

```json
{
  "id": "llm-wiki",
  "version": "1.0.0",
  "source": "git+https://github.com/ada/llm-wiki-template@<commit>",
  "checksum": "sha256:...",
  "appliedAt": "2026-12-08T00:00:00Z"
}
```

来源类型：

| 来源 | v1 | 说明 |
|---|---|---|
| `builtin` | 是 | `plain`、`llm-wiki` |
| `local` | 是 | 本地文件夹；开发/自用 |
| `git` | 是 | Git URL + ref；使用系统 git 认证 |
| `archive` | 是 | HTTPS zip/tar + checksum |
| `registry` | 否 | 以后的模板市场/注册表，复用同一 manifest |

内置模板也走同一套 manifest / 校验 / 应用管线（只跳过下载），避免内置和外部两套代码。

安装与应用：

1. 获取到临时目录。
2. 校验 `template.json`、`id/version`、`minAppVersion`、文件列表、checksum。
3. 拒绝路径穿越、绝对路径、符号链接、脚本、可执行文件和超大文件。
4. 缓存到 `Base/local/templates/<id>/<version>/`；缓存可重建，不进同步。
5. 新建 Vault 时复制模板文件，替换变量，写 `template.lock`。
6. 已存在的 Vault 读取不依赖模板；模板缓存丢失不影响文档。

升级策略：

- v1 只支持“新建 Vault 时应用模板”。
- 后续支持 `add-missing`：只补缺失文件，不覆盖用户内容。
- 更后续支持 `upgrade`：显示 diff，用户确认后应用；仍然不覆盖用户修改。

安全边界：

- 模板是不可信内容，不是代码；v1 禁止脚本、网络调用、符号链接和可执行文件。
- 远程模板必须带 checksum；可选签名，签名优先。
- Markdown 可能包含 prompt injection；导入时显示预览和警告，模板本身不获得 Agent 工具权限。
- 模板不能修改 Base 配置，不能写入 Vault 之外。

UI：

- “模板”页：内置、已安装、导入本地目录、添加 Git URL、导入压缩包。
- 显示模板来源、版本、checksum、更新时间。
- 新建 Vault 时选择模板；支持“从外部获取模板”。
- 删除模板缓存前提示；已有 Vault 不受影响。

### 4.7 设备本地 DB 与 peer cache

共享控制层不直接同步一个 `base.db`。当前实现只有一个 `base.json`；per-device `state.db` 和 peer cache 尚未实现。

```text
Base/
  base.json
```

`base.json` 是 Base 的唯一事实源，随 Base 仓库走 Git。设备、Vault、Replica、同步策略、备份策略、模板登记都在里面。Vault 正文不在 Base 里。

以下结构是后续要做的设备状态层，当前不存在。权威定义见 [storage-layout.md](storage-layout.md)，本节与它冲突时以 storage-layout.md 为准。

所有权：

| 文件 | 写入方 | 其他设备 |
|---|---|---|
| `base.json` | Base 管理面 | 读；Git 文本合并 |
| `devices/<id>.db`（未实现） | owner 设备 | 只读下载到 `local/peers/<id>.db` |
| `devices/<id>.status.json`（未实现） | owner 设备 | 只读 |
| `local/peers/<id>.db`（未实现） | 非 owner 设备覆盖缓存 | 可删除重建 |

规则：

- owner 设备只写自己的 `state.db`；其他设备不得写。
- 非 owner 设备用 overwrite 模式拉取 peer DB 到 `local/peers/`，只读，不回写。
- 不能直接打开同步目录里的 live SQLite；先下载到 temp，校验 checksum，再 `PRAGMA integrity_check`，校验 `meta.device_id` / `schemaVersion`，最后只读打开。
- owner 生成快照时用 `VACUUM INTO` 或 SQLite backup API，不能直接复制 WAL 状态。
- `status.json` 承载高频状态（lastSeen、lastSync、健康状态），避免 DB 频繁变化。
- `base.json` / `vaults` / `devices` 用 Git 文本合并；不要对共享 JSON 使用 overwrite。
- peer DB 只作为 Vault 互导提示；真正恢复仍要校验本地路径、remote、manifest。
- `.db` 只存设备索引/状态，不存正文，也不存凭据。

## 5. Vault 与同步

### 5.1 Vault 目录

```text
Vault/
  documents/
  attachments/
  .kbo/
    index.sqlite
    audit.log
  .git/
```

- `documents/` 和 `attachments/` 是事实源。
- `.kbo/index.sqlite` 是可重建索引，不进 Git。
- `.kbo/audit.log` 是本机审计，默认不进 Git。
- `.git/` 由 Git provider 管理；WebDAV/S3 模式没有 `.git/`。
- 快照不放在 Vault 内，避免递归和同步冲突。

### 5.2 SyncProvider

用户可见的同步选项只有三种：

| 用户选项 | 字段 | 测试连接 | v1 说明 |
|---|---|---|---|
| Git | URL、branch | `git ls-remote` | 优先使用系统 git 和其认证 |
| WebDAV | URL、根路径、用户名、密码 | PROPFIND / list | 凭据在设备本地 |
| S3 兼容 | endpoint、region、bucket、prefix、access key、secret、path-style | ListObjectsV2 | 覆盖 AWS S3、MinIO、R2、B2 |

表中的用户名、密码、access key、secret 都是设备本地字段，不写入 `base.json`；`base.json` 只记录 `authType` 和远程地址。

- **UI 不显示 rclone。** rclone 只是 WebDAV/S3 的内部实现细节；只在 About、日志、诊断、Advanced 中出现。
- v1 实现建议：WebDAV/S3 内部用 rclone，但通过 `CloudProvider` 抽象；以后可以替换为原生实现，不改变用户语义。
- 一个 Vault 一个主 provider；可以另加备份目标，但不做双主同步。
- 凭据存 OS keychain 或系统 rclone config；Base 不读、不复制、不保存。
- WebDAV 先覆盖标准实现：Nextcloud、NAS、坚果云等。
- S3 按 S3-compatible 做，支持自定义 endpoint 和 path-style。

### 5.3 SyncPolicy

| 字段 | 取值 | 默认 |
|---|---|---|
| `direction` | `push` / `pull` / `bidirectional` | `bidirectional` |
| `trigger` | `manual` / `onOpen` / `interval` | `manual`；onOpen 在 Base 启动时执行 |
| `intervalMinutes` | 5–1440 | `30`，仅 `trigger=interval` 使用 |
| `conflict` | `keep-both` / `manual` | `keep-both`，不自动覆盖 |
| `autoCommit` | 布尔 | Git 默认 `true` |
| `autoPush` | 布尔 | 默认 `false` |
| `maxDelete` | 文件数或百分比 | 云同步必填；超过阈值中止并确认 |
| `include` / `exclude` | glob | 默认排除 `.kbo/`、`.git/` |

Provider 特有选项：

- Git：`branch`、`forceWithLease`、commit 身份、签名策略。
- WebDAV/S3：删除策略、版本化、校验方式、重试次数。

## 6. 快照与恢复

### 6.1 加密快照是什么

**加密快照 = 某个时间点整个 Vault 的只读副本，打包 + 加密，存在同步目标之外。**

```text
personal-2026-12-08T10-00-00.tar.zst.age
  documents/
  attachments/
  manifest.json   # 文件 hash、schemaVersion、git commit
```

- 它不是 Git commit，也不是 WebDAV/S3 的远端副本；它是独立备份。
- v1 使用 `tar.zst + age` passphrase；成熟工具，不自己写加密。
- 快照口令按 Vault 独立；不写入 Base。
- 口令可以记在 OS keychain（设备本地），但 Base 不保存。
- 口令丢失则快照不可恢复；UI 必须明确警告，并提供导出 recovery kit（口令备份）的说明。
- 快照是 `backup`，不是 `sync`；不要放进 SyncProvider 的三选一。

### 6.2 快照策略

- 触发：手动、危险操作前（restore / sync / 批量删除）、可选每日/每周。
- 默认保留：7 daily / 4 weekly / 12 monthly；可配置。
- 存储：外置盘、NAS、S3、另一家云；至少一个位置和 Vault 的同步目标不同。
- 如果快照目标就是 S3/WebDAV，使用独立 bucket/prefix，并开启版本控制。
- 每月至少做一次 `restore --dry-run`，验证快照可恢复。
- v1 做全量快照；增量/去重（restic 等）后续再考虑。

### 6.3 恢复流程

```text
暂停同步 / 进入 quarantine
  -> 恢复到临时目录
  -> 校验 manifest / hash / schema
  -> 原子替换目标目录
  -> 重建索引
  -> 写审计
  -> 先只读打开，确认后再恢复同步
```

- 不在原目录上恢复。
- 恢复失败不覆盖现有数据。
- 恢复后先只读，避免坏状态立即传播。

### 6.4 同步弄坏或删除 Vault

先记住：**sync is not backup。**

| 事故 | 第一动作 | 恢复来源 |
|---|---|---|
| 误删本地文件 | 暂停同步 | `.trash/` → 快照 → Git |
| Git reset / force push | 暂停同步 | `git reflog` → 其他 replica → 快照 |
| `rclone sync --delete` | 暂停同步 | 远端版本/回收站 → 快照 → 其他 replica |
| 磁盘损坏 | 换盘 | Git remote → 快照 → 其他 replica |
| 索引损坏 | 重建 | 文件本身；索引可丢弃 |
| Base 损坏 | 不覆盖 | Base Git / 加密导出 |

预防与检测：

- 删除进 `.trash/`，不立即传播。
- 危险同步前自动快照。
- `rclone` 默认 `--dry-run` + `--max-delete` + `--backup-dir`；不开 `sync --delete`。
- Git 用 `--force-with-lease`，不自动 force push；保护主分支。
- 删除或覆盖超过阈值时二次确认。
- 同步失败自动暂停，进入 quarantine。
- 用 manifest/hash 和文件数/大小异常检测损坏。
- 审计记录谁在什么时候做了什么。

### 6.5 同步 hook 与自动恢复

目标：同步/恢复过程中遇到问题时自动处理，但只允许安全、可逆、可审计的动作。

Hook 分两类：

- `guard`：可以阻止同步；自身失败时 fail closed。
- `observer`：只记录/通知；失败不影响主流程。

阶段：

| 阶段 | 检查 / 动作 | 自动处理 |
|---|---|---|
| `sync.preflight` | 认证、远端可达、磁盘、版本 | 失败暂停，不进入 apply |
| `sync.plan` | `maxDelete`、冲突数量、删除比例 | 超阈值中止并建议快照 |
| `sync.beforeApply` | 危险操作前快照 | 快照成功才继续 |
| `sync.error` | auth / network / conflict / disk / corruption | 可重试则 backoff；否则 quarantine |
| `sync.afterApply` | manifest/hash、索引一致性 | 重建索引或回滚 |
| `sync.conflict` | 冲突文件 | 默认 keep-both，不自动 merge |
| `base.beforeWrite` | 备份 last-known-good | 失败则阻止管理写入 |
| `base.afterExport` | 校验 `base.json` + manifest | 失败标记 dirty，重试，不更新 lastExportedAt |
| `base.import` | 临时目录 + schema/manifest 校验 | 失败拒绝导入，保留当前 Base |
| `base.recover` | `base.json` 损坏 | 从 Git 历史或加密 bundle 恢复，最后只读 |

Hook 决策：

```ts
type HookDecision =
  | { action: 'continue' }
  | { action: 'abort'; reason: string }
  | { action: 'retry'; delayMs: number; maxAttempts: number }
  | { action: 'snapshot'; then: 'retry' | 'abort' }
  | { action: 'quarantine'; reason: string }
  | { action: 'require-confirmation'; reason: string; proposedAction: string };
```

自动允许：暂停、重试、快照、quarantine、重建索引、只读、通知。  
绝不自动：删除远端、force push、批量删除、自动 merge/覆盖冲突、删除快照、`git reset --hard`、覆盖用户正文。  
以上危险动作只能 `require-confirmation`。

Base 额外保护：

- 写 `base.json` 前保留 last-known-good（Git 历史或本地副本），保留最近 3–5 份。
- 写后校验 schema；失败不覆盖当前文件（tmp + rename），阻止 push，但允许本地只读。
- `base.json` 损坏时从 Git 历史或加密 bundle 恢复；都失败进入只读。
- schema 不兼容时阻止写入，要求升级 app。
- import 先到临时目录校验，再原子替换；失败不覆盖当前 Base。

约束：

- 每个 hook 有 timeout：guard 2s，observer 10s。
- 同一 attempt 使用幂等键，重跑不重复副作用。
- 审计记录 hook id、decision、原因、耗时。
- hook payload 不带 token、密码、私钥。
- v1 只做内置 hook；用户自定义 hook 后续再做，优先声明式规则，不直接执行任意 shell。

## 7. Base 标准与校验

### 7.1 标准

- `base.json` 带 `baseVersion` 和 `schemaVersion`。
- `manifest.json` 带配置文件 hash、生成时间、appVersion。
- schema 由应用版本提供，按版本演进；不在 Vault 内维护多份 schema。
- 语义校验：
  - ID 唯一。
  - 引用存在（device、vault、template）。
  - `role` 合法。
  - `path` 属于对应 device。
  - template 版本可用。
  - 无明文密钥。
  - manifest hash 匹配。
- 可选签名；如果从不可信远程恢复，签名优先。

### 7.2 恢复校验

1. 恢复到临时目录。
2. 运行 `base verify`。
3. 校验失败：拒绝恢复，保留当前 Base，显示具体错误。
4. 校验通过：备份旧 Base，原子替换，写审计。
5. 版本不兼容：拒绝恢复，提示升级 app；不猜、不部分导入。

## 8. 文档工具与 Agent 边界

### 8.1 文档工具

v1 只暴露四个工具：

- `searchDocuments`
- `readDocument`
- `listRecent`
- `createDocument`

`createDocument` 输入：

```ts
{
  title: string;
  content: string;
  format?: 'markdown' | 'text';
  tags?: string[];
  path?: string;
  clientRequestId?: string;
}
```

返回：

```ts
{
  id: string;
  title: string;
  path: string;
  createdAt: number;
  updatedAt: number;
}
```

约束：

- 路径冲突不覆盖；返回错误或生成新路径。
- 写文件使用 temp + rename。
- `clientRequestId` 用于幂等，避免 Agent 重试造成重复文档。
- 写操作写审计。
- `appendToDailyNote` 不作为平台工具；以后用 skill 组合 `createDocument` / `updateDocument`。

### 8.2 管理边界

- Agent、AppFunctions、MCP 不能调用 Base 管理动作。
- 禁止暴露：`createVault`、`deleteVault`、`restoreVault`、`syncNow`、`setCredential`。
- CLI/MCP 用 `--base` 指向 Base，Vault 由 Base 解析；文档工具可以跨多个 Vault 查询，已知 `vaultId` 时应显式传入。
- 手机 v1 只做 replica；文档工具可以映射 AppFunctions，管理不映射。
- Base 自身不作为普通 Vault 被文档工具索引。

### 8.3 内置 AI 助理（M11）

- 用户在场的内置对话，是文档库管理的主要入口；不是外部 Agent，也不是 Base 控制面。
- BYOK：API Key 存 OS 凭据（Tauri 壳 keyring，手机 Keychain）；不进 `base.json`、`secrets.enc` 或会话；已有 Key 不回显。
- 默认只读；写操作只生成提案，用户批准后由核心应用。
- 提案类型：`createDocument`、`updateDocument`（带 `expectedHash`）、`moveDocument`、`deleteDocument`（到 `.trash`）、`setDocumentTags`。
- 不能调用 Base 管理、secrets 读取、shell、任意文件；不做无人值守执行。
- 会话存 `~/.kbo/ai/`，不进 `base.json`、不进 Git、不进快照。
- 详细设计：[ai-assistant.md](ai-assistant.md)。
- 实现状态：M11.1–M11.3 已完成（只读问答、工具调用、会话、模型设置）；写入提案未实现。

## 9. UI / UX

### 9.1 平台

- 仅 PC 图形界面管理 Base。
- v1 不做手机 Base。
- 管理动作需要明确确认，尤其是删除、覆盖、恢复、同步。

### 9.2 Provider 展示

用户创建 Vault 时看到：

```text
本地
Git
云存储
  -> WebDAV
  -> S3 兼容
```

- 主界面不出现 rclone。
- 诊断页可以显示 `provider=webdav (rclone)`。
- Provider 表单只显示该 provider 需要的字段。
- 创建前必须能“测试连接”。

### 9.3 关键流程

- 新建 Base / 恢复 Base。
- 新建 Vault / 从模板新建 Vault。
- 模板：导入本地目录、Git、压缩包；查看来源/版本/checksum；新建 Vault 时应用。
- 添加 Replica / 恢复 Replica。
- 设置 Git / WebDAV / S3。
- 快照：立即创建、查看历史、restore dry-run。
- Doctor：检查 Base、Vault、索引、远程、凭据、快照。
- 审计：查看同步、恢复、删除、失败。

### 9.4 命令与快捷键（M12，规划）

- 统一命令注册表；命令面板、快捷键、右键菜单、设置页共用。
- `Ctrl+R`：Vault 切换器；`Ctrl+,`：设置与管理；`Ctrl+Shift+P`：命令面板。
- Vault 打开方式：`reader` / `agent` / `workspace`；首次引导，后续恢复最近 Vault。
- 打开方式按设备保存：电脑默认 `agent`，手机默认 `reader`；在设置里切换，不设专用快捷键。
- `Ctrl+W` 在桌面壳关闭标签，最后一个标签回欢迎页；`Ctrl+O` 预留给 Open Folder as Vault，当前不实现。
- 后续支持 VSCode 式 keymap：用户覆盖、组合键、冲突检测。
- 普通材料与加密材料分离；BYOK 与设备密码解耦。
- 浏览器保留键在 `kbo web` 中降级为按钮或命令面板。
- 详细设计：[commands.md](commands.md)。
- 实现状态：C0/C1/C2/C3（快捷键部分）已完成（命令面板、Vault 切换器、设置、首次引导、最近 Vault、按设备模式、Quick Open、全库搜索、Workspace preview、自定义 keymap、Agent 聚焦/停止/新会话）。

## 10. v1 范围

### 10.1 做

- Base 数据区（不是 Vault）、控制面、低频 Git 同步、加密导出。
- Git / WebDAV / S3 三种同步。
- 每设备独立认证；不存凭据。
- 加密快照：passphrase、手动 + 危险操作前、7/4/12 保留。
- 恢复：临时目录、schema/manifest 校验、原子替换。
- 安全网：`.trash`、pre-sync snapshot、`maxDelete`、quarantine。
- 内置 sync hook：preflight / plan / beforeApply / error / afterApply / conflict；Base write / export / import / recover。
- PC GUI 管理；四个文档工具；管理不暴露给 Agent。
- 内置模板：`plain`、`llm-wiki`；支持从本地目录、Git、HTTPS 压缩包导入外部模板；不做在线市场/评分/分发。
- 内置 AI 助理（M11）：BYOK、只读问答、提案式写入、会话本机保存。

### 10.2 不做

- 手机 Base、远程设备编排。
- 自动 push、双主同步。
- Google Drive / OneDrive / Dropbox。
- 原生手机 WebDAV/S3。
- 在 Base 内运行无人值守的 LLM Wiki 引擎；助理只按用户请求执行，不后台运行。
- 用户自定义 hook、任意 shell hook、在线模板市场、评分/分发平台、脚本化模板、实时协作。

## 11. 验收标准

1. **本地 Vault**：新建、`createDocument`、`searchDocuments`、`readDocument`、`listRecent` 全部通过；索引损坏后可重建。
2. **Git Vault**：提交、手动 push、第二副本恢复；`git status` 干净；恢复后 hash 一致。
3. **WebDAV Vault**：测试连接、创建、同步、快照；删除本地文件后可从快照恢复。
4. **S3 Vault**：测试连接、同步、快照；`maxDelete` 能阻止批量删除；失败进入 quarantine。
5. **第二设备恢复 Base**：必须重新认证；schema 校验通过；恢复后能列出 Vault。
6. **Base 非法**：版本不兼容、引用缺失、含明文密钥、hash 不匹配时拒绝恢复；当前 Base 不被覆盖。
7. **凭据缺失**：明确提示认证；Base 和日志中不出现 token/密码/私钥。
8. **Agent 边界**：Agent 只能调用四个文档工具，不能调用 Base 管理动作。
9. **快照口令丢失**：明确报错，不静默失败；提供 recovery kit 说明。
10. **UI 语义**：主界面只出现 Git、WebDAV、S3；不出现 rclone。
11. **外部模板**：从本地目录、Git、HTTPS 压缩包导入模板；manifest/checksum 校验通过；路径穿越、脚本、超大文件被拒绝；新建 Vault 成功。
12. **模板扩展**：删除模板缓存后，已有 Vault 仍能打开；再次导入同 id/version 可复用校验；未来接 registry 不需要改 Vault 格式。
13. **同步 hook**：认证失败暂停且数据不变；删除超过 `maxDelete` 时中止并创建快照；冲突 keep-both。
14. **Base hook**：`base.json` 写入失败不覆盖旧文件并阻止 push；损坏时从 Git 历史或加密 bundle 恢复；hook 超时或 guard 异常时 fail closed。
15. **AI 助理**：BYOK Key 走 OS 凭据、不依赖 Secure Materials 解锁；写操作必须提案；拒绝或冲突时不改文件；会话刷新可恢复。

## 12. 实现决策（可调整）

- **WebDAV/S3 引擎**：v1 建议内部用 rclone，UI 隐藏；通过 `CloudProvider` 抽象，后续可替换原生实现。
- **S3 范围**：S3-compatible，支持自定义 endpoint；覆盖 AWS S3、MinIO、Cloudflare R2、Backblaze B2。
- **快照工具**：v1 `tar.zst + age` passphrase；Rust `crates/snapshot-crypto` 调 age crate，passphrase 从 stdin 读取；restic 等增量方案后续考虑。
- **快照密钥**：passphrase；设备本地可选记住，不写入 Base。
- **快照执行**：`LocalSnapshotStore`、`NodeSnapshotFileLister`、`TarZstdArchiver`、`SnapshotService`；restore 前 checksum + manifest/hash 校验，目标目录改名 `.bak-<timestamp>` 后原子替换。
- **模板**：v1 内置 `plain`、`llm-wiki`；支持本地目录、Git、tar 压缩包导入；`template.json` + `template.lock` + 包级 sha256；脚本/可执行文件/符号链接禁用；v1 应用只支持新建 Vault，`add-missing` / `upgrade` 后续；在线 registry 以后复用同一格式。
- **同步 hook**：v1 只做内置 `guard` / `observer`；用户 hook 后续用声明式规则，不执行任意 shell（尚未迁移到 Rust）。
- **Base 存储**：一个 `base.json`，放在 Base 仓库根目录；`FileBaseStore` 读写，tmp + rename 原子替换，写入前校验 schema 和凭据字段。Base 不再是 SQLite。
- **Base 便携格式**：内容就是 `base.json`；带 checksum 的导出/导入封装尚未迁移到 Rust。
- **CLI/MCP**：`kbo --base <path>` 读 Base，按本机 replica 解析 Vault；`mcp` 走 stdio JSON-RPC，无端口；`listVaults` 返回 Base 与可用 Vault；`searchDocuments` / `listRecent` / `readDocument` 支持 `vaultId`，缺省时跨 Vault；默认只读，`--allow-write` 才暴露 create；不提供 Base 管理工具。
- **AI 助理**：Rust 后端（`crates/service/src/ai/`）经 Tauri command + 事件流或 `kbo web` 的 SSE 提供；支持 OpenAI-compatible / Anthropic 两种模式；profile 在 `~/.kbo/ai.json`，Key 在 OS 凭据库或会话内存，会话在 `~/.kbo/ai/sessions/`，模型缓存在 `~/.kbo/ai/models.json`；写入只产生提案，应用时校验 hash 并原子写；不做 Base 管理与无人值守执行。当前写入/提案尚未实现。
- **KBO web**：`kbo web [--base <path>]` 启动仅绑定 `127.0.0.1` 的本地服务（Base 默认 `KBO_BASE_ROOT` 或 `<KBO_HOME>/base`）；一次性 token 换 HttpOnly cookie，`/api/*` 校验 cookie 或 Bearer；`/api/docs/*` 只读；`/` 打开阅读页，`/base.html` 是管理页；终端关闭即停止。
- **PC GUI**：`BaseService` + `FileBaseStore`；dev 模式用独立 Base dev server（默认 `127.0.0.1:5191`）+ Vite `/api/base` proxy；管理 devices/vaults/replicas/sync/backup/doctor；不暴露给 Agent。
- **PC 壳**：Tauri 2 Rust 壳（`apps/gui/`）持有 `Arc<service::AppState>`；renderer 通过 Tauri `invoke` 调 `base_call`，由 `crates/service` 分发到 `crates/base`（Base 配置/doctor/BaseService/同步/快照）与 `crates/vault`（文档读取/检测）；`dist/` 作为 `frontendDist` 加载，不开 HTTP 端口、不使用 Node host sidecar。Rust CLI 在 `apps/cli/`。Rust 后端已覆盖 Base/Vault/Reader/CLI、UI 偏好/addons、sync(Git)/snapshot/AI/secrets/materials/MCP/`kbo web`；原 TS `src/` 已删除。WebDAV/S3 同步、模板安装、写入提案等列为后续工作。
- **同步执行**：`BaseService.syncVault` → `runVaultSync` → `GitSyncProvider`；支持 dry run、autoCommit、autoPush、互斥锁；结果写回 `replica.status` / `lastSyncAt` / `lastSyncError`；WebDAV/S3 尚未接线，返回 `NOT_IMPLEMENTED`。CLI 有 `kbo sync`，MCP 不暴露。
- **同步触发**：`BaseSyncScheduler` 在 Base 启动时执行 `onOpen`；`interval` 按每个 Vault 的 `intervalMinutes`（默认 30，最小 5）调度；`manual` 只能显式触发。失败只写日志和 replica 状态，不阻塞其他 Vault。
- **快照执行**：`BaseService.createSnapshot` / `listSnapshots` / `restoreSnapshot` → `runVaultSnapshot`；age passphrase 只来自环境变量或 GUI 输入；`beforeSync` 开启时同步前自动快照，缺少 passphrase 拒绝同步；retention 在创建后执行。CLI 有 `kbo snapshot`，GUI 有 `Snapshot now` / `List`，restore 仅 CLI。
- **首开/加入**：`kbo init` 创建 `base.json`；`kbo join` upsert 设备和 replica，`--clone` 只对 Git Vault 生效且拒绝非空非 git 目录；重复 join 幂等。
- **PC 壳**：Tauri 2 Rust 壳（`apps/gui/`）持有 `Arc<service::AppState>`；renderer 通过 Tauri `invoke` 调 `base_call`，由 `crates/service` 分发到 `crates/base`（Base 配置/doctor/BaseService/同步/快照）与 `crates/vault`（文档读取/检测）；`dist/` 作为 `frontendDist` 加载，不开 HTTP 端口、不使用 Node host sidecar。Rust CLI 在 `apps/cli/`。Rust 后端已覆盖 Base/Vault/Reader/CLI、UI 偏好/addons、sync(Git)/snapshot/AI/secrets/materials/MCP/`kbo web`；原 TS `src/` 已删除。WebDAV/S3 同步、模板安装、写入提案等列为后续工作。
- **设备 DB**：owner 设备写 `devices/<id>/state.db` 快照；其他设备 overwrite 到 `local/peers/<id>/state.db` 只读消费，不回写。
- **Android**：只读 `listRecent`、`searchDocuments`、`readDocument`；不暴露 create/update/delete、Base 管理或 GUI 自动化；`android-demo/scripts/verify-appfunctions.mjs` 校验 schema。
- **Base 同步**：Git 手动；加密导出兜底；不做 daemon。

## 13. 参考

- Karpathy, [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- 本仓库：[rclone 接入方案](rclone.md)
- 本仓库：[内置 AI 助理设计](ai-assistant.md)
- 本仓库：[系统级 Agent 调用 App 能力调研](system-agent-integration.md)
- 本仓库：`docs/`、`README.md`
