# 命令与快捷键

日期：2026-12-09  
状态：C0–C3 快捷键壳层已完成；`Ctrl+K` / `Ctrl+I` 编辑类待写入能力  
参考：VSCode、Obsidian、Cursor  
关联：[vault-base-requirements.md](vault-base-requirements.md)、[vault-base-roadmap.md](vault-base-roadmap.md)、[ai-assistant.md](ai-assistant.md)

## 1. 结论

KBO 需要一套**统一的命令注册表**，快捷键、命令面板、右键菜单和设置页都从同一份注册表读取。

原则：

1. 优先采用用户已经被 VSCode / Obsidian / Cursor 教育过的操作。
2. 一个操作只有一个命令 ID；快捷键只是它的默认绑定。
3. 命令面板是主要发现入口，快捷键是加速器。
4. 不覆盖系统级、编辑器级的基础快捷键（复制、粘贴、撤销、关闭窗口等）。
5. Electron 可以完整拦截；浏览器保留的快捷键在 `kbo web` 里降级为按钮或命令面板。

```text
Command Registry
  ├─ command palette
  ├─ keyboard shortcuts
  ├─ context menus
  ├─ settings list
  └─ onboarding cheat sheet
```

## 2. 命令模型

```ts
type KboCommand = {
  id: string;             // kbo.vault.switcher
  title: string;          // Switch Vault…
  category: 'vault' | 'view' | 'reader' | 'workspace' | 'agent' | 'materials' | 'settings';
  defaultKeys?: string[]; // ['Ctrl+R']
  scope: 'global' | 'vault' | 'reader' | 'workspace' | 'agent';
  when?: string;          // 'vaultOpen && mode == reader'
  run(ctx: CommandContext): Promise<void>;
};
```

快捷键解析顺序：

```text
用户 keybindings.json
  -> 命令默认值
  -> 平台默认（macOS 用 Cmd）
```

推荐文件：

```text
~/.kbo/ui.json   用户覆盖（keybindings 字段）；本机偏好，不进 Base
```

## 3. 默认快捷键

### 3.1 全局

| 操作 | 默认 | 说明 | 阶段 |
|---|---|---|---|
| 命令面板 | `Ctrl+Shift+P` / `F1` | VSCode 习惯 | P0 |
| 快速打开 | `Ctrl+P` | VSCode；不占用 `Ctrl+O` | P0 |
| Vault 切换器 | `Ctrl+R` | 替换 Electron 默认“刷新页面” | P0 |
| 设置与管理 | `Ctrl+,` | VSCode 习惯 | P0 |
| 全局搜索 | `Ctrl+Shift+F` | VSCode 习惯 | P1 |
| 侧栏开关 | `Ctrl+B` | VSCode 习惯 | P1 |
| 后退 / 前进 | `Alt+Left` / `Alt+Right` | 文档/页面历史；与浏览器历史一致 | P1 |
| 键盘快捷键设置 | `Ctrl+K Ctrl+S` | VSCode 组合键 | P2 |
| 切换主题 | `Ctrl+K Ctrl+T` | VSCode 组合键 | P2 |

### 3.2 Vault

| 操作 | 默认 | 说明 | 阶段 |
|---|---|---|---|
| 切换 Vault | `Ctrl+R` | 最近 Vault + 全部 Vault | P0 |
| 最近 Vault | 首次引导后自动打开 | 存在 `~/.kbo/ui.json` | P0 |
| 切换打开方式 | 设置页 | 按设备保存，不占用快捷键 | P0 |
| 新建 Vault | 命令面板 | 需要 Base 管理权限 | P1 |
| 打开 Vault 文件夹 | 命令面板 | 系统文件管理器 | P2 |

打开方式按设备保存：

```text
~/.kbo/ui.json
  lastVaultId
  vaultModes: { <vaultId>: 'reader' | 'agent' | 'workspace' }
```

- 电脑默认 `agent`，手机默认 `reader`。
- 同一个 Vault 在不同设备可以有不同打开方式。
- 切换入口只在设置里，不设置专用快捷键；命令面板可以以后作为可选入口。
- `openMode` 不写入 `base.json`，不跨设备同步。


### 3.3 Reader 模式

| 操作 | 默认 | 说明 | 阶段 |
|---|---|---|---|
| 文档内查找 | `Ctrl+F` | 保留浏览器原生查找 | P0 |
| 大纲 | `Ctrl+Shift+O` | Electron 拦截；Web 可能被浏览器占用 | P1 |
| 放大 / 缩小 | `Ctrl+=` / `Ctrl+-` | 可保留浏览器缩放 | P1 |
| 重置缩放 | `Ctrl+0` | 浏览器原生 | P1 |
| 打开当前文档到 Agent | 命令面板 | 带上 `vault` + `path` | P1 |

### 3.4 Agent 模式（Cursor 习惯）

| 操作 | 默认 | 说明 | 阶段 |
|---|---|---|---|
| 聚焦聊天输入 | `Ctrl+L` | Cursor 的 chat 快捷键 | P1 |
| 内联改写 | `Ctrl+K` | 需要编辑能力，先占位不绑定 | P3 |
| Composer | `Ctrl+I` | 多文件任务，先占位 | P3 |
| 停止生成 | `Esc` | 流式中有效 | P1 |
| 发送 | `Enter` | 输入框内 | P0 |
| 换行 | `Shift+Enter` | 输入框内 | P0 |
| 新会话 | `Ctrl+Alt+N` | 避免与浏览器冲突 | P1 |

### 3.5 Workspace 模式

| 操作 | 默认 | 说明 | 阶段 |
|---|---|---|---|
| 快速打开文件 | `Ctrl+P` | 与全局快速打开共用 | P1 |
| 文件树 | `Ctrl+Shift+E` | VSCode 习惯 | P1 |
| 下一个 / 上一个标签 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | 仅在应用内拦截 | P2 |
| 关闭标签 | `Ctrl+W` | Electron 拦截为关闭标签；最后一个标签关闭后回到欢迎页，不退出窗口 | P2 |
| 预览 Markdown | 命令面板 | 当前预览即阅读模式 | P1 |

## 4. 明确不覆盖

| 快捷键 | 原因 |
|---|---|
| `Ctrl+C` / `Ctrl+V` / `Ctrl+X` / `Ctrl+A` / `Ctrl+Z` | 文本编辑基础 |
| `Ctrl+W` | 浏览器/Electron 默认关闭窗口；KBO 在 Electron 里改为关闭标签，最后一个标签回到欢迎页 |
| `Ctrl+N` | 浏览器新窗口；新建文档用命令面板或后续专用键 |
| `Ctrl+O` | 预留给“Open Folder as Vault”；当前不实现、不绑定 |
| `Ctrl+S` | 编辑保存；v1 无编辑 |
| `Ctrl+Q` | 退出应用 |
| `Ctrl+Shift+T` | 浏览器恢复标签；暂不占用 |

## 5. 冲突与平台差异

| 快捷键 | Electron | `kbo web` |
|---|---|---|
| `Ctrl+R` | 拦截为 Vault 切换器 | 浏览器会刷新；降级为按钮/命令面板 |
| `Ctrl+P` | 拦截为快速打开 | 浏览器打印；可 `preventDefault`，但不保证 |
| `Ctrl+Shift+P` | 拦截为命令面板 | 浏览器无痕窗口；可降级 |
| `Ctrl+L` | 拦截为聚焦聊天 | 浏览器地址栏；降级 |
| `Ctrl+Tab` | 拦截为标签切换 | 浏览器切标签；降级 |
| `Ctrl+W` | 拦截为关闭标签；最后一个标签回欢迎页 | 浏览器会关闭标签页；降级为标签按钮 |
| `Ctrl+,` | 拦截为设置 | 多数浏览器不占用，可用 |
| `F1` | 拦截为命令面板 | 浏览器帮助；可降级 |

Electron 统一在 `webContents.on('before-input-event')` 里拦截并转发 `app:command`；Web 端只处理浏览器允许拦截的键。

## 6. 命令面板

`Ctrl+Shift+P` 打开，列出：

- 最近使用命令。
- 按分类分组：Vault / View / Document / Agent / Materials / Settings。
- 每条显示标题和当前快捷键。
- 输入过滤；`>` 前缀只搜命令。
- 不可用命令灰显，并说明原因（例如“需要先打开 Vault”）。

命令面板同时承担“发现”职责，避免用户必须记住所有快捷键。

## 7. 快捷键设置

`Ctrl+K Ctrl+S` 打开键盘快捷键页：

- 搜索命令。
- 点击录制新快捷键。
- 冲突检测：全局检测重复和前缀冲突。
- 恢复默认 / 全部恢复默认。
- 保存到 `~/.kbo/ui.json` 的 `keybindings` 字段。
- 导入/导出为后续可选。

## 8. 首次引导与速查

首次打开：

1. 选择/创建 Base。
2. 选择第一个 Vault。
3. 选择默认打开方式。
4. 展示一页速查：`Ctrl+R`、`Ctrl+,`、`Ctrl+Shift+P`、`Ctrl+P`、`Ctrl+L`。

之后打开：

- 恢复 `lastVaultId`。
- 如果 Vault 路径不可用，打开 Vault 切换器并标出不可用原因。
- 不自动打开 Base 管理页。

## 9. 里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| C0 | 命令注册表、命令面板、`Ctrl+R`、`Ctrl+,`、最近 Vault、首次引导、按设备打开方式 | 已完成；Electron/Web 都能打开命令面板；`Ctrl+R` 在 Electron 打开切换器；模式按设备生效 |
| C1 | reader / agent / workspace 模式路由；快速打开；全局搜索 | 已完成；打开 Vault 按模式进入；`Ctrl+P` 可找文档；`Ctrl+Shift+F` 全库搜索 |
| C2 | 可自定义 keybindings；冲突检测；速查页；VSCode 式组合键 | 已完成；用户改键后持久化；冲突有提示；`Ctrl+W` 可重映射 |
| C3 | Cursor 式 AI 快捷键（`Ctrl+L` / `Ctrl+K` / `Ctrl+I`） | 部分完成：`Ctrl+L` 聚焦、`Esc` 停止、`Ctrl+Alt+N` 新会话；`Ctrl+K` / `Ctrl+I` 等写入能力 |

## 10. 当前实现（2026-12-09）

已实现：

- `src/web/shell/commands.ts`：命令元数据、快捷键匹配、显示格式。
- `src/web/shell/AppShell.tsx`：命令面板、Vault 切换器、设置、首次引导、最近 Vault、按设备模式、Quick Open、全库搜索。
- `src/web/workspace.tsx` + `workspace.html`：Workspace preview，文档列表 + 只读预览。
- `src/web/shell/shell.css`：不依赖 Tailwind 的覆盖层样式，Reader / Base / Assistant / Workspace 共用。
- `src/ui/prefs.ts`：`~/.kbo/ui.json`，`lastVaultId`、`vaultModes`、`firstRunDone`、`keybindings`。
- 设置 → Keyboard Shortcuts：录制、恢复默认、全部恢复默认、冲突检测。
- 支持 VSCode 式组合键：默认 `Ctrl+K Ctrl+S` 快捷键页、`Ctrl+K Ctrl+T` 切换主题。
- Agent 快捷键：`Ctrl+L` 聚焦输入框 / 打开 Assistant，`Esc` 停止生成，`Ctrl+Alt+N` 新会话。
- `Ctrl+K` / `Ctrl+I` 的 inline edit / composer 行为未实现，等写入与编辑能力。
- Electron `before-input-event` 拦截 `Ctrl+R`、`Ctrl+,`、`Ctrl+Shift+P`、`Ctrl+P`、`Ctrl+Shift+F`、`F1`；preload 暴露 `window.kboShell`。
- Web 端 keydown 处理同样快捷键；`Ctrl+R` 在 Chromium 中已验证可拦截。
- Quick Open 默认最近文档，输入后按标题/正文/路径搜索；全库搜索使用 `Ctrl+Shift+F`。
- Workspace preview 已可路由：文档列表 + 只读 Markdown 预览；file tree/编辑器/终端未实现。
- 设置页可将 Vault 模式切换为 Workspace (preview)。
- Reader 启动时按 `lastVaultId` 自动进入；首次无记录时打开欢迎引导。
- 同一个 Vault 在电脑和手机可存不同 `openMode`；电脑默认 `agent`，手机默认 `reader`。

## 11. 已确认

1. 快速打开只用 `Ctrl+P`；`Ctrl+O` 预留给“Open Folder as Vault”，当前不实现。
2. Workspace v1 只读；等 Workspace 有标签后，Electron 用 `Ctrl+W` 关闭标签，最后一个标签回欢迎页；Web 版降级为标签按钮。
3. 不加模式专用快捷键；打开方式在设置里切换，按设备保存。
4. VSCode 式 keymap 已实现：用户覆盖、组合键、冲突检测；`Ctrl+F4` 等可由用户自行映射。

