# 启动流程

日期：2026-12-10
状态：启动状态机与 setup 页面已实现；三种设置空间是下一步

## 1. 决策树

```text
启动
  ├─ 有最后一次打开的 Vault（且仍然存在）
  │    -> 直接打开该 Vault（reader / agent / workspace）
  ├─ 没有
  │    ├─ 已有 Vault（Base 里登记过）
  │    │    -> Base 模式
  │    └─ 没有任何 Vault
  │         -> Setup（首次运行）
  │              ├─ 输入同步地址 -> 自动判断：空仓库则初始化并推送，已有设置则恢复
  │              │      └─ 本地已有知识库时三选一：全部本地 / 全部远端 / 智能合并
  │              └─ 仅本机使用 -> 本地模式 setup（不连接同步，直接添加知识库）
```

智能合并的当前规则：

- 设备与知识库按 `id` 取并集，同 id 以本地条目为准。
- 远端独有的条目保留；本地独有的条目补进去。
- 合并结果作为新提交推送；不重写历史。

本地模式：

- 配置只保存在本机，不连接同步空间；随时可以在 Base 页补连。
- 首次补连时，会把当前本机配置作为初始提交推送到远端（`baseLink` create）。
- 从旧远端恢复（`restore`）会覆盖本机 `base.json`；本地已有知识库是否需要合并，尚未实现，属于后续场景细化。

实现：

- `startup` action 返回 `{ lastVaultId?, vaultCount, deviceId? }`；找不到的 lastVault 不返回。
- `startupTarget()` 是纯函数，规则固定为 `vault → base → welcome`。
- reader / workspace / ai 页面在没有 Vault 且没有 lastVault 时会跳到 `/setup.html`。
- Base 页面不做跳转，避免把用户从管理界面踢走。

与最初设想的差异：

- `base.json` 在宿主启动时自动创建，所以“没有 Base”与“Base 为空”在 UI 上无法区分；当前用“没有任何 Vault”触发 Setup。等 Base 创建改为用户在 Setup 里显式选择路径后，再按 `.kbo` / Base 是否存在判断。

## 2. Setup（首次运行）

页面：`/setup.html`（`web/Setup/index.tsx`）；页面由 Cover / Local / Sync 组成，状态通过 `web/Setup/useSetup.tsx` 的 zustand store 共享。

内容：

- 欢迎页先说明「核心库（Core Vault）」是知识库的入口，提供同步、快照、搜索和 AI 等服务；再提供三个选项：仅本机使用、使用个人仓库同步、从之前的主仓库还原。
- **仅本机使用**：只显示「默认目录」与「指定文件夹」两个选项，不再显示 Git / WebDAV / S3 来源卡片。
  - 默认目录：`{data_dir}/com.xdnote.kbo/main`（`KBO_CORE_VAULT` 可覆盖），缺失或为空时初始化。
  - 指定文件夹：空文件夹初始化为核心库并写入 `corevault.json`；非空文件夹若 `corevault.json` 的 `tag` 为 `corevault`，自动按还原流程打开；其它非空文件夹报错「不能选择已存在内容的文件夹」。
  - 初始化/还原成功后把核心库登记到 Base，并把 `lastVaultId` 指向它。
- **从之前的主仓库还原**：进入 `Sync` 页的还原模式，按 `restore` 调用 `baseLink` 还原已有 Base。
- **Base 必须同步**：没有 Git 远程时，先显示 `BaseLinkForm`，必须连接并推送 Base 后才能继续。
- 如果有 lastVault：显示“继续使用”和打开按钮。
- 如果已有 Vault：列出可打开的 Vault 和“进入 Base”。
- “添加 Vault”使用与 Base 页共用的 `AddVaultFlow`：先选数据来源（本地 / Git / WebDAV / S3），再填对应字段。

当前边界：

- 自动 clone 尚未接入 Setup；需要先把目录准备好。Git 认证沿用系统 git。
- `.db` 初始化、settings 文件拆分、同步票据校验尚未接入。
- 详见 [add-vault.md](add-vault.md)。

## 3. Base 模式（下一步）

Base 页面就是设置页的一部分，按 VSCode 的三层空间理解：

| 空间 | 位置 | 写入方 | 同步 |
|---|---|---|---|
| Global | Base 仓库（`base.json`，以后拆 `settings.json`） | 管理面 | 是（Git） |
| Device | `devices/<deviceId>.db` | 该设备 | 是，其它设备只读 |
| User | `KBO_HOME`（`ui.json`、`addons.json`、`materials.json`） | 当前设备 | 否 |

规则：

- Global 只放跨设备共享的配置，不放密钥、正文。
- Device 只放该设备的索引与状态，可重建。
- User 只放本机偏好、附功能开关、材料登记。
- 三层都改过时，UI 需要标明“这一项会同步 / 只在本机”。

当前 `base.json` 仍同时承载 Global 配置与部分策略；拆分到 `settings.json` 与 `devices/<id>.db` 是后续工作。

## 4. 验证

```powershell
pnpm typecheck
pnpm test        # 含 crates/service/tests/features.rs 的 Material/HTTP/MCP 测试
pnpm web:build
```

手工：

1. 清空 `~/.kbo/ui.json` 的 `lastVaultId`，Base 里没有 Vault：打开 reader 应跳到 Setup。
2. Setup 添加一个目录 → 进入 Base，能看到新 Vault。
3. 打开一次 Vault 后重启：直接进入该 Vault。
4. 在 `ui.json` 写入一个不存在的 `lastVaultId`：应回退到 Base，而不是报错。
