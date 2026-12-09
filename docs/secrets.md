# KBO Secrets 设计

日期：2026-12-09  
状态：想法 / 设计，未实现

## 1. 目标

用 KBO 代替散落在 `system_setting`、`.env`、rclone 配置里的用户密钥和变量，提供一个本地的：

- key / token / 变量管理空间
- 按服务、Vault、全局分组
- 给 KBO 自己和它启动的子进程使用
- 明确不暴露给 Agent

## 2. 边界

必须满足：

- 不写入 `base.json`，不进 Git，不随 Base 同步。
- 默认不通过 MCP 暴露。
- 不打印明文；日志、错误信息、审计都不带值。
- 只在当前设备保存。
- 删除就是删除，不做“回收站”。

暂不做：

- 跨设备同步 secrets。
- 云端 secrets 服务。
- 给每个 Agent 发独立 token 的权限系统。
- 替换 git / rclone 自己的凭据存储（先共存）。

## 3. 建议的存储

先做一个 **passphrase 加密文件**，不引入原生 keychain 依赖：

```text
~/.kbo/secrets.enc     或   %APPDATA%/kbo/secrets.enc
```

格式：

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

明文结构：

```json
{
  "items": [
    {
      "id": "openai-main",
      "name": "OpenAI",
      "scope": "global",
      "key": "OPENAI_API_KEY",
      "value": "...",
      "notes": "",
      "createdAt": 0,
      "updatedAt": 0,
      "lastUsedAt": 0
    }
  ]
}
```

- 文件权限 0600。
- 写入用 tmp + rename。
- passphrase 来自 `KBO_SECRETS_PASSPHRASE` 或交互输入，不落盘。
- 进程内可缓存解锁结果，退出即清空。
- 以后可以加 OS keychain（Electron `safeStorage` / Windows Credential Manager / macOS Keychain）作为可选解锁方式，但 CLI 仍保留 passphrase。

不选 keytar 的原因：原生依赖会增加 npm 打包和跨平台成本；先保证 CLI 可用。

## 4. 命令

```bash
kbo secret list
kbo secret set OPENAI_API_KEY --name "OpenAI" --scope global
kbo secret get OPENAI_API_KEY            # 默认不显示值
kbo secret get OPENAI_API_KEY --reveal   # 需要 TTY 确认
kbo secret remove OPENAI_API_KEY
kbo secret run --env OPENAI_API_KEY=openai-main -- <command>
```

约定：

- `list` 只输出 id、name、scope、更新时间，不输出值。
- `get` 默认返回“已存在”，`--reveal` 才输出明文。
- `run` 把值注入子进程环境，不写入 shell history。
- `--json` 只输出元数据；`--reveal --json` 才带值，并要求 `--yes` 或 TTY。

## 5. 使用场景

1. KBO 自己的 provider 配置：WebDAV/S3 的账号密码可以逐步从 rclone 配置迁进来，由 KBO 注入 `RCLONE_CONFIG_*` 环境变量。
2. AI / HTTP 服务：模板、自动化、未来的 Agent 调用可以通过 `kbo secret run` 拿变量。
3. 用户自定义变量：路径、项目 ID、区域等非敏感配置。
4. 不给 MCP：Agent 读不到 secrets；需要时由用户在终端显式 `run`。

## 6. GUI

PC 管理页增加 Secrets 区域：

- 列表：name、scope、更新时间、最近使用。
- 新建 / 编辑：输入值，保存后不再回显。
- Reveal：二次确认。
- 删除：二次确认。
- 解锁：启动时输入一次 passphrase，或从环境变量读取。

## 7. 与 system_setting 的关系

`system_setting` 是服务端共享配置，适合 CI、发布脚本、多 App 共用。KBO Secrets 是设备本地、用户自己的空间。两者不是替代关系：

- KBO 本地服务使用 KBO Secrets。
- CI / 发布脚本继续用现有 system_setting 或 GitHub Secrets。
- 不自动迁移；需要时手动导出。

## 8. 风险

| 风险 | 处理 |
|---|---|
| passphrase 放在环境变量里被同机进程读取 | 文档说明；以后支持 keychain |
| 用户忘记 passphrase | 文件不可恢复；明确提示 |
| Agent 通过 shell 调用 `secret get` | 默认不显示值；`--reveal` 要求 TTY/确认 |
| 备份把 secrets 带进 Vault | secrets 文件不在 Vault 内；快照排除 |
| 明文出现在日志 | 统一 redaction；命令不回显值 |

## 9. 实现顺序

1. `secrets.enc` 读写 + scrypt/AES-GCM。
2. CLI `list/set/get/remove/run`。
3. GUI 列表与解锁。
4. 与 KBO provider 集成（先做 `secret run`，不改现有凭据）。
5. 可选 OS keychain 解锁。
