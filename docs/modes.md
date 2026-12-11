# 模式与设置

日期：2026-12-10
状态：目标结构（welcome→setup、assistant→ai 已完成；Base 页暂保留为独立页面）

## 1. 结构

```text
setup      首次运行：语言 + 深浅色，没有别的
ai         模式一：面向 Agent 的问答与写作
reader     模式二：面向阅读的文档浏览

settings   共享组件，从 ai 或 reader 打开
```

`setup` 不提供连接同步、添加知识库、设备管理等能力；这些全部在 settings 里。

## 2. 打开 Vault 时的模式

模式和 Vault 绑定，打开一个 Vault 时按优先级决定：

```text
device setting（本机对某个 Vault 的选择）
  > base setting（Base 里登记的默认模式）
  > reader（默认）
```

- 设备选择存 `KBO_HOME/ui.json` 的 `vaultModes`，不同步。
- Base 默认模式随 `base.json` 同步，供新设备首次打开使用。
- 两者都没有时使用 `reader`。

## 3. 路由

| 路径 | 说明 |
|---|---|
| `/setup.html` | 首次运行，语言与主题 |
| `/ai.html` | AI 模式 |
| `/reader.html` | 阅读模式 |
| `/workspace.html` | 预留 |
| `/base.html` | 过渡：Base 管理页（并入 settings 后删除） |

Base 管理页暂时保留为 `/base.html`；把 BaseApp 并入 settings 后再删除。

## 4. Settings 内容

从 ai 或 reader 打开同一个组件：

- 语言 / 深浅色（与 setup 共用）
- 同步空间 / 知识库（原 Base 的设备、副本、同步、备份、快照）
- 附功能（安全资料、普通资料）
- 快捷键
- 关于

## 5. 迁移顺序

1. `welcome` → `setup`，只保留语言与主题。（已完成）
2. `assistant` → `ai`，文案统一为 AI。（已完成）
3. `BaseApp` 拆成 settings 的分区；完成后删除 `web/base.html` 与 `web/base/`。
4. 所有跳转、smoke 断言、文档同步更新。
