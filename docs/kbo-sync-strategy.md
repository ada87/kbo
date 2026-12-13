# KBO 同步策略方案（讨论稿）

日期：2026-12-12  
状态：讨论稿，放在 `_doc/`，不进 Git，不作为产品文档  
目标：把前面关于多端同步、Git/rclone、memo/todo/剪贴板、设备替换的讨论收敛成一份可执行的方案

> 结论先行：  
> **主 Vault 和 Inbox Vault 分开；主 Vault 用 Git，Inbox Vault 用 WebDAV/S3；一个 KBO 只创建一个 Inbox Vault。**  
> 文件是事实源，SQLite 只是本机索引；memo 追加、todo 有状态、剪贴板默认本机；同步靠 outbox + sync-state + provider 适配器，不直接同步数据库。

---

## 1. 目标与非目标

### 目标

- 手机随手发 memo/todo，PC 点同步或自动同步后看到。
- 主知识库继续是普通 Markdown 文件，可被 Obsidian 打开。
- 支持 Git 和 WebDAV/S3；以后可扩展消费网盘。
- 单用户、多设备，不做多人实时协作。
- 内容量不大，优先简单、可恢复，不引入 CRDT/事件溯源。
- 设备可替换：新手机是新 device，旧手机可退役。

### 非目标

- 多人协作、共享编辑、权限/ACL。
- 实时协同编辑（CRDT）。
- 手机端跑 Git 或 rclone。
- 同步 SQLite 数据库文件。
- 把 Base 当作文档库。
- v1 支持所有网盘后端；先 Git + WebDAV/S3。

---

## 2. 总体结构：三个数据域

```text
Base（Git）
  base.json / devices / policies
  控制面，低频，PC 管理

Main Vault（Git）
  documents/ ...
  知识库，文本为主，重历史

Inbox Vault（WebDAV/S3）
  memos/ todos/ snippets/ attachments/
  速记/待办/片段，手机可写，快同步

KBO_HOME
  clipboard.db / cache / keys / ai / logs
  本机域，不同步
```

| 域 | 事实源 | Provider | 谁写 | 同步频率 |
|---|---|---|---|---|
| Base | `base.json` | Git | PC | 低频 |
| Main Vault | 文件 | Git | PC 为主 | 手动/低频 |
| Inbox Vault | 文件 | WebDAV/S3 | 手机 + PC | 发完即传 / onOpen / 轮询 |
| KBO_HOME | 本机文件/DB | 无 | 本机 | 不同步 |

### 2.1 为什么拆 Main Vault / Inbox Vault

- **Provider 不同**：Main 要 Git 历史；Inbox 要手机可写。
- **频率不同**：Inbox 高频、小文件；Main 低频、大文档。
- **生命周期不同**：memo/todo 可独立快照、归档、清理。
- **索引策略不同**：Main 文档搜索；Inbox 时间线/标签搜索；AI 可选是否读 Inbox。
- **锁和失败隔离**：Inbox 同步失败不阻塞 Main。

### 2.2 为什么不是每个功能一个 Vault

- memo、todo、snippet 都在 Inbox Vault 内部用子目录/表区分。
- 只有“同步域”不同才拆 Vault。
- 不再为 todo、剪贴板单独建 Vault。

### 2.3 一个 KBO 只允许一个 Inbox Vault

- `vault.kind = "inbox"`；
- Base 校验：最多一个 `kind=inbox`；
- 启用功能时：有则复用，无则创建；
- 禁用功能：停止同步/隐藏 UI，但**不删除数据**；
- 删除 Inbox Vault 是独立危险操作，先快照。

命名建议：产品名用 **Inbox / 闪记 / 速记 / Capture**，不要直接用 `flomo`（商标和认知风险）。

---

## 3. 目录与数据格式

### 3.1 Main Vault

```text
Main Vault/
  documents/
  attachments/
  .kbo/
    index.db
    sync-state.db
    sync.lock/
```

### 3.2 Inbox Vault

```text
Inbox Vault/
  memos/
    <ULID>.md
    .tombstones/<ULID>.json
  todos/
    <ULID>.md
    .tombstones/<ULID>.json
  snippets/              # 可选
    <ULID>.md
  attachments/
    <sha256>.<ext>
  .kbo/
    index.db
    sync-state.db
    sync.lock/
```

### 3.3 剪贴板

```text
KBO_HOME/clipboard.db
```

- 默认不同步。
- 跨设备只做“显式发送”，带 TTL。
- 不进 Vault、不进 Git、不进快照、不进 AI。

### 3.4 Memo 文件

```markdown
---
kbo-type: memo
kbo-id: 01J9Z3K7Q8X...
kbo-device: phone-ios
kbo-created-at: 2026-12-12T10:00:00.000Z
tags: [idea]
---

今天想到一个点子……

![](../attachments/9f2c...webp)
```

规则：

- `ULID` 或 UUIDv7，设备本地生成；
- 正文默认不可变；
- 编辑发新 memo + `supersedes: <oldId>`；
- 删除写 tombstone；
- 图片 content-addressed。

### 3.5 Todo 文件

```markdown
---
kbo-type: todo
kbo-id: 01J...
status: open        # open | done
due: 2026-12-20
priority: 2
sort-key: "0001"
updated-at: 2026-12-12T10:00:00Z
rev: 1
---

买牛奶
```

v1 规则：

- 一条 todo 一个文件；
- 并发修改按 `rev` / HLC 取最新；
- 冲突保留副本，不静默覆盖；
- 排序用每条 todo 的 `sort-key`，不要共享数组；
- 提醒是本机通知，不同步；截止日期同步。

v1.5 如果勾选冲突频繁：

- 改成 per-device 事件日志 + 本地投影；
- 事件：`created/completed/reopened/rescheduled/deleted`；
- 仍然是 Inbox Vault 内部，不新增 Vault。

---

## 4. 冲突策略

| 场景 | 策略 |
|---|---|
| 两台设备同时发 memo | 不同 ULID，两条记录，按时间排序 |
| 重复上传/重试 | 同一 memoId，幂等 |
| 同一图片重复 | 同一 sha256，幂等 |
| 两边改同一 memo | 正文不可变；编辑用 supersedes；冲突副本 |
| 两边改同一 todo | rev/HLC 最新胜 + 冲突副本；不能静默丢 |
| 删除 vs 编辑 | 默认保留编辑，删除挂起/提示 |
| 同名文件新建 | 一个保留原名，另一个加后缀 |
| 附件同名不同内容 | 两个 blob 都保留 |
| 时钟偏差 | 用 ULID/HLC 排序，不信 mtime |
| 索引缺失/损坏 | 从文件重建 |

原则：

- 不整文件 LWW 覆盖正文；
- 删除先 tombstone + `.trash` + 宽限期；
- 冲突优先保留双方，再让用户决定；
- v1 不做 CRDT、不做完整事件溯源。

---

## 5. 同步引擎

### 5.1 三条路径

```text
写：UI -> 文件 -> index -> outbox -> provider -> remote
读：remote -> provider -> 文件 -> index -> UI
修：对账 -> 差异 -> 安全修复
```

### 5.2 核心组件

| 组件 | 作用 | 是否同步 |
|---|---|---|
| `index.db` | 时间线、搜索、标签、分页 | 否，可重建 |
| `sync-state.db` | 本地/远端 hash、cursor、outbox、重试 | 否，durable |
| `sync.lock/` | Vault 级互斥 + 心跳 | 否 |
| 文件 | 事实源 | 是 |
| `.trash/` | 删除回收 | 否 |
| `.kbo/audit.log` | 审计 | 否 |

### 5.3 sync-state 最小表

```sql
meta(key, value)
files(path, kind, local_hash, remote_hash, remote_etag, size, mtime,
      state, last_synced_at)
outbox(id, kind, path, item_id, op, status, attempts, last_error,
       created_at, updated_at)
cursors(provider, scope, cursor, updated_at)
locks(name, owner, heartbeat)
```

`outbox.status`：

```text
preparing -> ready -> sending -> sent
                         \-> failed -> retry / dead
```

### 5.4 Provider 能力

```ts
type SyncProviderCapabilities = {
  history: boolean;
  versioning: boolean;
  hash: 'sha1' | 'sha256' | 'etag' | 'none';
  conditionalWrite: boolean;
  atomicMultiFile: boolean;
  rename: 'native' | 'copy-delete' | 'none';
  caseSensitivity: 'sensitive' | 'insensitive' | 'unknown';
  maxObjectSize?: number;
  rateLimit?: boolean;
};
```

| Provider | 定位 |
|---|---|
| Git | Main Vault / Base；历史、diff、回滚 |
| WebDAV | Inbox；Nextcloud/NAS；手机 HTTP 简单 |
| S3 | Inbox；R2/B2/MinIO；语义更好 |
| 消费网盘 | PC 端 best-effort；手机 v1 不做 |

### 5.5 Git provider

- fetch -> ahead/behind -> merge/rebase -> commit -> push；
- 不直接对共享 main 盲目 push；
- 冲突返回，不自动覆盖；
- Markdown 可加自定义 merge driver；
- 图片多时用压缩/LFS/独立 blob store，不把大二进制塞历史。

### 5.6 WebDAV/S3 provider

- 首次全量，之后文件级增量；
- 用 hash/etag 判断变化，不信 mtime；
- 新文件先写临时路径，校验后原子 rename；
- 删除用 tombstone；不直接 `rclone sync --delete`；
- 用 `copy` / `copyto`，配合 `--dry-run`、`--max-delete`、`--backup-dir`；
- 手机不跑 rclone，直接 HTTP WebDAV/S3。

### 5.7 同步触发

| 设备 | 触发 |
|---|---|
| 手机 | 发完立即上传；回前台/联网重试；后台尽力 |
| PC | 打开 App `onOpen`；手动 Sync now；前台可选 1–5 分钟轮询 |
| 后台 | 不做常驻 daemon；靠下一次前台同步 |

内容小，全量 list 也能接受；文件多后再加 cursor/head。

### 5.8 原子性

v1 内容小，不做多文件事务：

```text
图片先上传 -> memo 后上传
缺图时显示占位图
删除先写 tombstone
```

以后需要更强一致性，再加：

```text
上传 blobs -> 写 commits/<device>/<seq>.json
读者只应用引用齐全的 commit
```

---

## 6. 索引与查询

### 6.1 索引位置

- `Vault/.kbo/index.db`，每 Vault 一份；
- 不进 Git、不进快照、不同步；
- 删掉可重建。

### 6.2 最小表

```sql
memos(memo_id PK, path, device_id, created_at, updated_at,
      rev, deleted, text, content_hash)
memo_tags(memo_id, tag)
todos(todo_id PK, path, status, due_at, priority, sort_key,
      updated_at, rev, deleted, text)
snippets(snippet_id PK, ...)
documents(doc_id PK, ...)
```

FTS：

```sql
CREATE VIRTUAL TABLE memos_fts USING fts5(
  memo_id UNINDEXED, text, tags, tokenize='trigram'
);
```

中文：

- 3 字以上走 FTS5 trigram；
- 1–2 字 fallback `LIKE`；
- 或桌面端加载分词扩展。

### 6.3 分页

```sql
SELECT memo_id, created_at, text
FROM memos
WHERE deleted = 0
  AND (created_at, memo_id) < (?, ?)
ORDER BY created_at DESC, memo_id DESC
LIMIT 50;
```

用 keyset，不用 OFFSET，避免新 memo 导致翻页重复/漏项。

### 6.4 增量更新

- 本地写：写文件 -> upsert index；
- 同步拉取：changed paths -> index；
- 启动/外部编辑：扫描 path + size + mtime，变了再 hash/解析；
- 索引损坏：全量重建；
- 索引失败不阻塞发 memo，下次扫描补。

---

## 7. 不同步 / 排除策略

### 7.1 四类数据

| 类型 | 在 Vault | 同步 | 索引/AI | 备份 |
|---|---|---|---|---|
| `synced` | 是 | 是 | 是 | 是 |
| `synced-private` | 是 | 是 | 否 | 是 |
| `local-only` | 是或 KBO_HOME | 否 | 可选 | 可选 |
| `ephemeral` | KBO_HOME | 否 | 否 | 否 |

### 7.2 配置放 Base

```text
sync.include:  documents/**, memos/**, todos/**, attachments/**
sync.exclude:  local/**, .kbo/**, .trash/**
index.exclude: local/**, private/**
backup.exclude: .kbo/**, local/tmp/**
```

- 规则跨设备一致，不要每台设备自己写一套。
- `local/**` 明确“只在本机”。
- 不同步 ≠ 不索引；要分开表达。

### 7.3 从同步改成不同步 = 删除操作

- 其他设备可能把它当删除；
- 先 tombstone / `.trash` / 宽限期；
- 用户确认后再物理清理；
- Git 里 `.gitignore` 不会停止已跟踪文件，需 `git rm --cached`；
- rclone 不要 `sync --delete`，不要 `--delete-excluded`。

### 7.4 旧手机退役时要检查 local-only

- 扫描旧设备 local-only 内容；
- 显示数量/列表；
- 提供“导出 / 改为同步 / 确认丢弃”；
- 否则旧手机一擦，未同步内容永久丢失。

---

## 8. 设备生命周期

### 8.1 新手机

```text
安装 -> 生成新 deviceId -> 配对/登录 -> 认证 Inbox Vault
 -> 全量拉取 -> 建索引 -> 注册 replica -> Base 提交
```

- 新手机不继承旧 deviceId；
- 不复制旧 `KBO_HOME`；
- AI Key、剪贴板、偏好重新配置；
- 内容小，全量拉取即可。

### 8.2 旧手机退役

正常换机：

```text
最后同步一次 -> pending = 0 -> 标记 retired
 -> 禁用 replica -> 撤销凭据 -> 抹掉旧手机
```

丢失：

```text
撤销凭据 -> 标记 lost -> 轮换共享凭据 -> 评估加密密钥
```

### 8.3 设备状态

| 状态 | 含义 |
|---|---|
| `active` | 正常 |
| `retiring` | 等待最后同步 |
| `retired` | 已退役 |
| `lost` | 丢失/被盗 |

Base 增加：

```json
{
  "id": "phone-old",
  "status": "retired",
  "retiredAt": 1796688000000,
  "replacedBy": "phone-new"
}
```

保留记录用于审计/历史，不要直接硬删。

### 8.4 凭据

- Git：每设备 deploy key；
- WebDAV：每设备 app password；
- S3：每设备 access key，限制前缀；
- 共享凭据时，移除设备必须轮换并重新登记其他设备。

---

## 9. Base 控制面调整

- `base.json` 只放低频共享配置；
- `lastSeen`、`lastSyncAt`、`status` 不要每次同步写回 `base.json`；
- 设备状态可放 `devices/<id>/status.json` 或本机；
- `vault.kind = "documents" | "inbox"`；
- 最多一个 `kind=inbox`；
- Base 仍用 Git，PC 管理；手机只读；
- 以后多 PC 管理再上单写者/proposal。

---

## 10. 安全与隐私

- 凭据不进 Base，放 OS keychain / 系统 git / rclone config；
- 剪贴板默认本机，不索引、不进 AI；
- `synced-private` 同步但不进搜索/AI；
- E2EE 以后再做；不要让默认加密破坏 Obsidian/AI 可读性；
- 删除/退役/恢复写审计。

---

## 11. 实施阶段

### P0：最小可用

1. Base 增加 `vault.kind`、`device.status/replacedBy`。
2. 创建/复用 Inbox Vault；一个 KBO 一个。
3. Inbox 文件格式：memo/todo/tombstone。
4. `sync-state.db` + outbox。
5. PC `sync now` + 手机上传。
6. 本地 `index.db`：memo 时间线、todo 列表。
7. tombstone + `.trash`。
8. 设备退役 UI（含 local-only 检查）。

### P1：日常可用

1. onOpen / 前台轮询自动同步。
2. Todo LWW + 冲突副本。
3. Snippet / 标签。
4. 索引增量扫描 + 全量重建。
5. 对账/Doctor：文件 <-> 索引 <-> 远端。
6. 不同步/不索引/不备份配置。
7. 中文 FTS + keyset 分页。

### P2：增强

1. Git merge driver / 冲突收件箱。
2. 云端 commit record / manifest。
3. 大图片 blob store / LFS 策略。
4. 手机配对二维码、凭据轮换。
5. 观测：sync log、状态页、失败诊断。

### P3：以后

1. E2EE。
2. 消费网盘手机端。
3. 共享/多人协作。
4. CRDT（如果真需要实时协同）。
5. 插件/功能模块体系（参考 Joplin，但不要让插件绕过同步层）。

---

## 12. 验收矩阵

- 手机离线发 5 条 memo，联网后 PC 同步全部出现；
- 手机发完，PC 点 Sync now，几秒内看到；
- 两台设备同时发 memo，不覆盖，按时间排序；
- 重复点发布/超时重试，只出现一条；
- 图片晚到，文字先显示，之后补图；
- 两台设备离线改同一 todo，最新胜 + 冲突副本，不静默丢；
- 删除 vs 编辑并发，内容不丢；
- 换手机：新 device 加入，旧 device 退役，local-only 有提示；
- 把已同步文件改成不同步，其他设备进 `.trash` 而不是静默删除；
- 删掉 `index.db`，能重建，列表/搜索一致；
- 中文搜索 1–2 字/3 字以上都能用；
- 1 万条 memo，时间线翻页和搜索仍然快；
- Main Vault Git 同步与 Inbox 云同步互不阻塞；
- 网络失败/半上传，outbox 重试，不丢 memo。

---

## 13. 不做清单

- 不把 memo/todo 写进 `base.json`。
- 不把 `index.db` 放进 Git/同步。
- 不让手机跑 Git/rclone。
- 不用 `rclone sync --delete` 做双向同步。
- 不做全库 CRDT。
- 不做完整 Event Sourcing（除非以后真的需要历史回放）。
- 不把剪贴板默认同步。
- 不把每个功能拆成 Vault。
- 不把“不同步”当成“删除”的隐式别名。

---

## 14. 开放问题

1. 产品名用 `Inbox`、`闪记`、`速记` 还是 `Capture`？
2. Inbox Vault 先支持 WebDAV 还是 S3？（手机实现成本不同）
3. Inbox 内容默认进不进全局搜索/AI？
4. Todo v1 用文件 + LWW，还是一开始就事件日志？
5. 剪贴板只做本机，还是加“显式发送到设备”？
6. 主 Vault 是否永远 Git？是否允许用户把主 Vault 设成 WebDAV/S3？
7. 手机 v1 只开放 memo/todo 创建，还是也开放编辑？
8. E2EE 是否进入 v1？如果进入，文件可读性怎么处理？

---

## 15. 参考

- Joplin：SyncTarget 抽象、sync state、冲突笔记、资源同步、锁/状态 UI；注意 AGPL，参考架构不要直接抄代码。
- Syncthing：文件级版本向量、块哈希、冲突副本。
- Obsidian Headless 调研：文件锁、sync-state、pull-only / mirror-remote。
- KBO 现有文档：`docs/storage-layout.md`、`docs/vault-base-requirements.md`、`docs/vault-base-roadmap.md`。
