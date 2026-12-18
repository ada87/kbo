# 附功能（Add-ons）

日期：2026-12-10
状态：注册表与开关已实现；安全资料的锁定策略、剪贴板、收件箱待实现

## 1. 模型

```text
Core（默认存在）
  Base / Vault / Reader / Agent / App shell

Add-ons（默认关闭，用户显式开启）
  secure      安全资料：密钥与凭据（已实现）
  materials   普通资料：目录、代码根、环境变量名（已实现）
  clipboard   剪贴板（未实现）
  inbox       收件箱（未实现）
```

规则：

- 默认全部关闭；缺失或损坏的 `addons.json` 视为全部关闭，绝不默认开启。
- 关闭时不渲染入口、不注册命令、不给 Agent 工具、不出现设置项。
- 关闭不删数据；重新开启即恢复。
- 开关是设备级本地状态，不进 `base.json`。
- Core 不依赖任何附功能。

## 2. 存储

`KBO_HOME/addons.json`：

```json
{
  "version": 1,
  "enabled": {
    "secure": false,
    "materials": false,
    "clipboard": false,
    "inbox": false
  }
}
```

可用 `KBO_ADDONS_FILE` 覆盖路径。

## 3. 当前行为

| 附功能 | 开启后 | 关闭时 |
|---|---|---|
| `materials` | 设置页出现「普通材料」，Agent 注册 `listMaterials` / `searchMaterials` / `readMaterial` | 设置页不出现材料区，Agent 工具消失 |
| `secure` | 开启时先设置设备密码（已有资料则输入原密码解锁）；开启后 Base 页出现 Secrets 卡片，可管理凭据与修改密码 | 关闭前必须确认，确认后删除 `secrets.enc`，所有安全资料清空 |
| `clipboard` | 未实现，开关显示「即将支持」 | — |
| `inbox` | 未实现，开关显示「即将支持」 | — |

安全资料的开启/关闭不是普通开关：

```text
关闭 -> 开启：必须输入设备密码（首次创建，已有资料则解锁）
已开启      ：Base 页可修改密码（需要原密码）
开启 -> 关闭：提示将清空所有安全资料，确认后删除 secrets.enc
```

## 4. 与密码的关系

- 只有一把设备密码；`secure` 开启时才需要，用于 `secrets.enc`。
- 加密快照复用同一把密码：桌面与 `kbo web` 在会话已解锁时自动使用，不再单独输入；CLI/测试仍可用 `KBO_SNAPSHOT_PASSPHRASE` 覆盖。
- Agent / MCP 在 locked 状态下取敏感信息时，由宿主 UI 弹窗解锁，MCP 只返回 `LOCKED`。
- 普通资料不需要密码。

## 5. 入口

`Ctrl+,` → Settings → 附功能：

- 开关列表与说明。
- 普通资料开启后，下方出现材料管理区。
- 安全资料开启后，到 Base 页管理凭据。

## 6. 验证

```powershell
pnpm typecheck
pnpm test   # 含 crates/service/tests/features.rs 的 secrets/materials/addons 覆盖
```

手工验证：

1. 删除或清空 `~/.kbo/addons.json`，重启后 Settings 里所有附功能是关闭状态。
2. 关闭普通资料：设置页没有「普通材料」。
3. 开启普通资料：出现材料区，添加目录可见文件数。
4. 开启安全资料：必须先输入设备密码，确认后 Base 页出现 Secrets 卡片。
5. 在 Base 页修改设备密码：需要原密码；修改后旧密码失效，资料仍在。
6. 关闭安全资料：必须确认「所有安全资料会被清空」，确认后 `secrets.enc` 被删除，Base 页不再显示 Secrets。
