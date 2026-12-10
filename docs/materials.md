# 普通材料（Ordinary Materials）

日期：2026-12-10
状态：已实现（只读）

普通材料是 **Vault 之外、本机、无需设备密码** 的只读资料：设计目录、代码根、以及环境变量名。

## 1. 与其它概念的区别

普通材料是附功能（Add-ons）之一，默认关闭；在 Settings → 附功能里开启后才出现。

| 概念 | 是什么 | 存在哪 | 有正文 | 需要密码 |
|---|---|---|---|---|
| Vault | 库，文档事实源 | 磁盘目录 + Base 登记 | 是 | 否 |
| 普通材料 | 本机目录 / 代码根 / 环境变量名 | `KBO_HOME/materials.json` | 是（只读） | 否 |
| Secure Materials | 凭据与敏感值 | `KBO_HOME/secrets.enc` | 值加密 | 是 |

规则：

- 普通材料不写进 `base.json`，不进 Git，不跟 Vault 绑定，不同步。
- 环境变量只登记 **名称和用途**，值永远不落盘；需要值就用 Secure Materials。
- Agent 只读，不能创建、修改、删除、移动、执行。

## 2. 存储

`KBO_HOME/materials.json`（PC 默认 `~/.kbo/materials.json`）：

```json
{
  "version": 1,
  "entries": [
    {
      "id": "mat_1a2b3c4d5e6f",
      "name": "kbo 源码",
      "kind": "code",
      "path": "D:/kbo",
      "enabled": true,
      "exclude": ["dist", "node_modules"],
      "createdAt": 1796688000000,
      "updatedAt": 1796688000000
    },
    {
      "id": "mat_9f8e7d6c5b4a",
      "name": "本地服务",
      "kind": "env",
      "variables": [{ "name": "DATABASE_URL", "purpose": "本地 Postgres" }],
      "enabled": true,
      "exclude": [],
      "createdAt": 1796688000000,
      "updatedAt": 1796688000000
    }
  ]
}
```

字段：

| 字段 | 说明 |
|---|---|
| `kind` | `folder` 目录 / `code` 代码根 / `env` 环境变量 |
| `path` | folder/code 必填，必须是绝对路径 |
| `variables` | env 必填，至少一个变量名；只存名称与用途 |
| `exclude` | 相对前缀或文件名后缀，命中即跳过 |
| `enabled` | 停用后工具和搜索都看不到 |

## 3. 访问规则

实现：`src/materials/access.ts`

- 只允许读取已登记根目录内的文件；`realpath` 后做前缀校验，`..`、绝对路径、符号链接逃逸都拒绝。
- 跳过隐藏文件和隐藏目录（`.git`、`.kbo`、`.env` 等），避免误读密钥。
- 固定跳过：`node_modules`、`dist`、`dist-cli`、`dist-electron`、`out`、`target`、`build`、`coverage`、`.next`、`.nuxt`、`.cache`、`.venv`、`venv`、`__pycache__`、`vendor`。
- 上限：单次扫描 2000 个文件、深度 8；搜索单文件 256 KB；读取单文件 1 MB，输出截断 40,000 字符。
- 二进制（含 NUL 字节）拒绝读取。
- 不写文件、不执行命令、不跟随目录外的链接。

## 4. Agent 工具

| 工具 | 输入 | 返回 |
|---|---|---|
| `listMaterials` | 无 | 条目 id、名称、类型、路径、环境变量名与用途、可用性 |
| `searchMaterials` | `query`、可选 `entryId`、可选 `limit`（≤20） | 命中文件路径、行号、摘要 |
| `readMaterial` | `entryId`、相对 `path` | 文件内容（截断标记） |

系统提示会说明：材料不是 Vault；路径必须来自工具结果；环境变量只有名称和用途。

## 5. 界面

`Settings → 附功能` 开启「普通资料」后，下方出现材料管理区：

- 添加目录 / 代码根 / 环境变量（名称 + 用途，多行）。
- 列表显示类型、路径、文件数、是否可用。
- 启用 / 停用、删除。

## 6. 不做

- 后台监听、增量索引（按需扫描）。
- 写入、新建、删除、执行。
- 任意路径访问（必须先在界面登记）。
- 环境变量取值。
- 把材料目录当 Vault 索引或同步。

## 7. 验证

```powershell
pnpm typecheck
pnpm test   # materials store / materials access
```

手工验证：

1. 打开任意页面，`Ctrl+,` 进入 Settings。
2. 在「附功能」里开启「普通资料」，下方出现材料区；添加一个目录，列表出现条目和文件数。
3. 打开 Assistant，问“列出我的普通材料”，应调用 `listMaterials`。
4. 让 Assistant 在材料中搜索关键词，应返回路径与行号，且 `node_modules` 不出现。
