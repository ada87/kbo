# KBO Secrets 设计

日期：2026-12-09  
状态：存储 + CLI + GUI 解锁/CRUD 已实现；AI Key 已从 Secrets 解耦；MCP / lease / 代理未实现

## 1. 目标

做一个类似 1Password / Enpass 的本地密钥空间，但只服务 KBO 和本机工具：

- 用户设置一次设备密码，解锁后才能查看或调用。
- 保存 API key、token、账号变量，按服务 / Vault / 全局分组。
- Agent 可以“询问” KBO，但不默认拿到明文。
- 所有调用有审计，能在 GUI 里看到谁在什么时候用了哪个 key。

## 2. 边界

必须满足：

- 不写入 `base.json`，不进 Git，不随 Base 同步。
- 默认不通过 MCP 暴露；需要用户显式开启。
- 明文不落日志，不出现在错误信息里。
- 文件加密，设备密码不保存。
- 锁定后所有调用失败，直到重新解锁。

暂不做：

- 云端 secrets 服务。
- 多设备自动同步 secrets。
- 浏览器插件 / 手机端管理。
- 替换 git / rclone 自己的凭据存储（先共存）。

## 3. 设备密码与存储

首次使用：

```text
kbo secret init
  -> 设置设备密码
  -> 生成 scrypt salt
  -> 创建 ~/.kbo/secrets.enc
```

解锁：

```text
kbo secret unlock        # 交互输入
KBO_SECRETS_PASSPHRASE   # 自动化场景
GUI / 桌面壳             # 启动时弹一次
```

存储格式：

```json
{
  "version": 1,
  "kdf": "scrypt",
  "salt": "base64",
  "iv": "base64",
  "tag": "base64",
  "data": "base64(AES-256-GCM(JSON))"
}
```

修改密码：

```text
需要原密码；用原密码解密，重新生成 salt/iv 后整体加密写入。
新文件写入成功才替换旧文件，旧密码随即失效。
```

关闭安全资料（附功能 `secure`）：

```text
必须明确确认“所有安全资料会被清空”。
确认后删除 secrets.enc，并清除会话与 OS 记住的密码。
不可恢复；关闭前应自行导出或备份。
```

与快照的关系：

```text
加密快照复用设备密码。
桌面 / kbo web：会话已解锁时自动取用，不再单独输入口令。
CLI / 自动化：仍可用 KBO_SNAPSHOT_PASSPHRASE 覆盖。
未解锁时创建快照或 beforeSync 同步仍会明确失败，不会静默跳过。
```

明文：

```json
{
  "items": [
    {
      "id": "apple-asc",
      "name": "Apple App Store Connect",
      "scope": "service:apple",
      "fields": {
        "issuerId": "...",
        "keyId": "...",
        "p8": "..."
      },
      "notes": "",
      "createdAt": 0,
      "updatedAt": 0,
      "lastUsedAt": 0
    }
  ]
}
```

规则：

- 文件权限 0600，tmp + rename。
- 解锁后只在内存缓存，默认 15 分钟无操作自动锁定。
- 密码修改 = 重新加密整个文件。
- 忘记密码不可恢复；只能导出加密备份。

以后可选 OS keychain 解锁（Windows Credential Manager / macOS Keychain / Tauri 壳 keyring），但 CLI 始终保留设备密码路径。

## 4. 命令（当前实现）

```bash
export KBO_SECRETS_PASSPHRASE='device-password'

kbo secret init
kbo secret list
kbo secret set apple-asc --name "Apple App Store Connect" --scope service:apple \
  --fields-file ./apple-asc.json
kbo secret get apple-asc            # 默认只显示元数据
kbo secret get apple-asc --reveal --yes
kbo secret remove apple-asc --yes
kbo secret run --env APPLE_KEY=apple-asc.keyId -- <command>
```

`--fields-file` 是 JSON 对象；也可以 `--stdin` 从标准输入读取：

```bash
printf '%s' '{"issuerId":"...","keyId":"...","p8":"..."}' \
  | kbo secret set apple-asc --name "Apple App Store Connect" --scope service:apple --stdin
```

约定：

- `list` 不输出值。
- `get` 默认只返回字段名和更新时间；`--reveal` 必须同时 `--yes`。
- `run` 把字段注入子进程环境，不写 shell history。
- `--json` 默认只输出元数据；带值必须同时 `--reveal --yes`。
- 当前 CLI 只支持 `KBO_SECRETS_PASSPHRASE`；GUI 已支持表单解锁。CLI 交互解锁、`unlock`/`lock` 命令尚未实现。
- `init` 默认拒绝覆盖已有文件，`--force` 才重置。

## 5. Agent 访问模型

Agent 默认不能读 secrets。MCP 需要显式开启：

```bash
kbo mcp --base <path> --allow-secrets
```

开启后增加两个工具：

| 工具 | 返回 | 说明 |
|---|---|---|
| `listSecrets` | id、name、scope、字段名 | 永远不返回值 |
| `requestSecret` | 临时 lease + 代理地址 | 需要用户确认，默认 5 分钟 |

推荐流程：

```text
Agent -> listSecrets
Agent -> requestSecret { id, reason, duration }
KBO   -> GUI / 终端弹确认
用户  -> 允许
KBO   -> 返回 lease（不是 key）
Agent -> 用 lease 调 KBO 的本地代理
KBO   -> 注入认证头 / 签名，转发请求
```

两种模式：

| 模式 | 做法 | 安全性 |
|---|---|---|
| 代理（推荐） | Agent 只拿 lease，KBO 负责发请求 | key 不出 KBO |
| 注入 | `kbo secret run --env` 把字段给子进程 | key 进入子进程，需明确授权 |

不建议默认 `reveal`。`requestSecret` 可以支持“返回明文”，但必须：

- 用户逐次确认；
- 有审计；
- 只对一个 secret、一个字段；
- 有短 TTL。

审计只记录：

```text
时间、secret id、调用方、动作（lease/reveal/run）、结果
```

不记录值。

## 6. 示例：OpenCode 调 Apple API

KBO 里存：

```text
apple-asc
  issuerId
  keyId
  p8
```

OpenCode 通过 MCP：

```text
listSecrets -> 看到 apple-asc，有 issuerId/keyId/p8 字段，但没有值
requestSecret { id: "apple-asc", reason: "查询 App Store 版本" }
用户确认
```

然后两条路：

1. **代理模式**：KBO 提供 `apple-asc` 的 JWT 签名 / App Store Connect 代理，OpenCode 只调 KBO。
2. **注入模式**：用户允许后，KBO 把三个字段注入 OpenCode 子进程，OpenCode 自己签 JWT。

代理模式更安全，但需要 provider adapter；注入模式可以先用 `run` 实现。

### 6.1 内置 AI 助理（已解耦）

- BYOK API Key 不再存 `secrets.enc`，也不依赖设备密码。
- Tauri Rust 后端与 `kbo web`（启用 OS 凭据时）使用 OS 凭据库 `com.xdnote.kbo/ai-keys`；无 keyring 时使用会话 Key，`kbo web` 也可用 `KBO_AI_KEY` 启动注入。
- Secure Materials 与 BYOK 是两套独立能力：锁定材料不影响模型调用。
- 删除 AI profile 会同步删除对应 OS 凭据。
- 详见 [ai-assistant.md](ai-assistant.md)。

## 7. GUI

PC 管理页的 Secrets 卡片：

- 已实现：首次设置设备密码、解锁、锁定。
- 已实现：列表（name、scope、字段名）。
- 已实现：新增 secret、动态字段、删除、Reveal。
- 已实现：Secrets 页面与 Reader 页互相跳转。
- 已实现（Rust）：可选“本机记住设备密码”，见 7.1。
- 未实现：编辑已有条目、审计列表、最近使用时间展示。

### 7.1 本机记住解锁（Tauri 桌面壳）

设备密码本身仍然不写入 `secrets.enc`，程序无法从该文件还原密码。为了让 Secure Materials 不必每次启动手动解锁，桌面壳可以额外保存一份 **由操作系统凭据保护** 的密码副本：

- Windows 使用 Credential Manager，macOS 使用 Keychain，Linux 使用 Secret Service；由 Rust 后端（`keyring` crate）读写，不可用时回退到手动解锁。
- 位置：OS 凭据库 `com.xdnote.kbo/secrets-unlock`，不落盘到 Base、Vault、Git 或 `KBO_HOME`。
- 仅在用户勾选“Remember on this device”时保存；默认关闭。
- 启动时由 Rust 后端读取并调用解锁；失败则回退到手动解锁并删除条目。
- 在 Base 点 **Lock** 会同时删除这个条目；下次启动恢复手动解锁。
- `kbo web` 默认不启用 OS 凭据（`use_os_credentials=false`），使用手动解锁；CLI 场景可用 `KBO_SECRETS_PASSPHRASE`。
- 安全边界：它防的是“把 `secrets.enc` 文件拷走”，不防同用户、同机器上的恶意进程；这是 opt-in 的便利性取舍。

## 8. 与 system_setting 的关系

`system_setting` 是服务端共享配置，适合 CI、发布脚本、多 App 共用。KBO Secrets 是设备本地、用户自己的空间。

- 本地 KBO / Agent 调用使用 KBO Secrets。
- CI / 发布脚本继续用现有 system_setting 或 GitHub Secrets。
- 不自动迁移；需要时手动导出。

## 9. 风险

| 风险 | 处理 |
|---|---|
| 同机恶意进程读取内存 | 无法完全防御；设备密码只保护静态文件 |
| 设备密码放环境变量被同机进程读取 | 文档说明；优先交互解锁 |
| 用户忘记密码 | 不可恢复；提供加密备份导出 |
| Agent 通过 shell 调 `secret get` | 默认不显示；`--reveal` 要确认 |
| 备份把 secrets 带进 Vault | secrets 不在 Vault 内；快照排除 |
| 明文进日志 | 统一 redaction；命令不回显 |
| 桌面壳本机记住设备密码 | 仅 opt-in；OS 凭据库保护；同用户/同机恶意进程仍可读取；Lock 清除 |

要明确：设备密码防的是“文件被拿走”和“误用”，不是防同用户的恶意程序。

## 10. 实现顺序

1. 已完成：`secrets.enc` + 设备密码加密（scrypt + AES-256-GCM）。
2. 已完成：CLI `init/list/set/get/remove/run`（`unlock`/`lock` 和交互输入未做）。
3. 已完成：GUI 解锁、列表、新增、删除、Reveal。
4. MCP `listSecrets` + `requestSecret`，默认关闭，逐次确认。
5. 本地代理 + 第一个 provider adapter（Apple）。
6. 可选 OS keychain 解锁。
