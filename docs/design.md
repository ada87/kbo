# 界面设计规范

日期：2026-12-10
基调：冷静工具感（低饱和、清晰层级、长期使用不累）

## 1. 原则

- 用户面前不用内部术语：Base →「同步空间」，Vault →「知识库」；契约和代码里仍是 Base / Vault。
- 一屏一件事：Welcome 只做引导，Base 只做管理，Reader 只做阅读。
- 先说结论再给操作：被拦住时说明原因与后果，而不是只给一个禁用按钮。
- 状态显性：可用 / 不可用 / 已同步 / 仅本机，都用文字标签而不是只靠颜色。
- 移动端同构：顺序不变，只把多列变单列、把悬停态换成点按态。

## 2. Token

`src/web/app.css` 的 `--kbo-app-*` 是唯一来源，Tailwind 通过 `@theme` 映射：

| 语义 | 变量 | 用途 |
|---|---|---|
| 背景 | `--kbo-app-bg` | 页面底色 |
| 卡片 | `--kbo-app-card` | 内容容器 |
| 文字 | `--kbo-app-fg` | 主文字 |
| 次要文字 | `--kbo-app-muted` | 说明、路径、时间 |
| 边框 | `--kbo-app-border` | 分隔与输入框 |
| 品牌 | `--kbo-app-brand` | 主按钮、选中态、焦点 |
| 危险 | `--kbo-app-danger-fg` | 错误、清空确认 |

深浅色都由 `data-theme` 和系统偏好驱动，页面不写死颜色。

## 3. 原语（`src/web/ui/kit.tsx`）

| 原语 | 规则 |
|---|---|
| `Button` | primary 只用于当前页面唯一主操作；secondary 常规；ghost 返回/取消；danger 只用于不可恢复操作 |
| `Field` | label 必填；hint 解释为什么不填密码之类的信息；error 替代 hint 显示 |
| `TextInput` | 移动端 16px 防缩放，桌面 14px；聚焦时边框变品牌色 |
| `Card` | 一组相关信息的容器，最多两层嵌套 |
| `Callout` | info 中性说明、warning 需要注意、danger 会失败或丢数据 |
| `Steps` | 多步流程的当前位置；不用于普通页面导航 |

不引入组件库；新页面优先组合这些原语。

## 4. 页面模式

### Welcome

```text
Logo + 一句话目标
步骤：同步 Base → 添加 Vault → 开始使用
Base 未同步时只显示 BaseLinkForm（阻止后续步骤）
已同步时按状态显示：继续上次 / 已有列表 / 添加 Vault
```

### 添加 Vault

```text
第 1 步：来源卡片（本地 / Git / WebDAV / S3），主标签是“可同步 / 默认不同步”
第 2 步：名称、本机目录、检测结果（Info/Warning Callout）、来源字段
保存后进入 Base；错误就地显示，不跳页
```

### Base

- 分区：概览 / 设备 / Vault / 同步 / 备份 / 附功能。
- 每项设置标注来源：Global（同步）/ Device（本机状态）/ User（本机偏好）。
- 危险操作（清空安全资料、删除 Vault）使用 Callout + danger 按钮。

## 5. 文案

- 中文为主，专有名词保留英文（Vault、Base、Git、WebDAV、S3）。
- 动词开头，说明动作结果：`连接并推送 Base`，不用 `提交`。
- 解释后果：`关闭后 secrets.enc 会被删除，无法恢复`。
- 不写营销词，不用感叹号。

## 6. 可访问性

- 所有按钮 `type="button"`；图标按钮要有 `aria-label`。
- 表单控件必须有 label 或 `aria-label`。
- 焦点可见：`focus-visible` 使用品牌色 ring。
- 颜色不是唯一信息载体：状态同时给文字。

## 7. 验证

```powershell
pnpm typecheck
pnpm web:build
# Electron smoke 会检查 Welcome、Base、Settings 的关键结构
pnpm --filter kbo-desktop start
```

人工检查：深浅色各看一遍；窗口宽度 375 / 768 / 1280 各看一遍；键盘 Tab 能走完 Welcome。
