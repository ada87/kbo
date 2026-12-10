# 设计工具链

日期：2026-12-10
用途：KBO 的界面与手机原型设计

## 1. 已安装

| 工具 | 位置 | 用途 |
|---|---|---|
| `frontend-design` | `~/.config/opencode/skills/` | 视觉方向、排版、避免模板化 |
| `webapp-testing` | `~/.config/opencode/skills/` | 用 Playwright 打开页面、截图、验证交互 |
| `ui-designer` | `~/.config/opencode/agent/` | 子代理：界面、组件、设计系统 |
| `ux-researcher` | `~/.config/opencode/agent/` | 子代理：流程、信息架构、可用性 |
| `mobile-app-builder` | `~/.config/opencode/agent/` | 子代理：手机界面与交互 |
| Penpot MCP | `~/.agents/repos/penpot-mcp` | 在 Penpot 里创建/修改高保真画板 |

技能来源：`anthropics/skills`；子代理由 `contains-studio/agents` 转换。

## 2. Penpot MCP 本机启动

```powershell
cd C:\Users\ada\.agents\repos\penpot-mcp
npm run start:all
```

启动后：

- MCP：`http://localhost:4401/mcp`
- 插件服务：`http://localhost:4400`
- WebSocket（插件连接）：`ws://localhost:4402`

OpenCode 已配置该 MCP（`~/.config/opencode/opencode.json` 的 `mcp.penpot`）。每次设计前先启动这两个服务。

## 3. 在 Penpot 里连接插件

1. 打开 Penpot（`https://design.penpot.app` 或自建），进入一个设计文件。
2. Plugins → 用开发地址加载：`http://localhost:4400/manifest.json`。
3. 打开插件 UI，点「Connect to MCP server」，状态变为 Connected。
4. 不要关闭插件面板，否则连接会断开。

Chromium 142+ 会弹窗请求访问本地网络，选择允许。

## 4. 工作流

```text
1. ux-researcher  梳理目标、流程、空态与错误态
2. ui-designer    定视觉方向、组件与布局
3. Penpot MCP     在画布里生成手机尺寸画板（高保真）
4. frontend-design + 代码实现
5. webapp-testing 截图验收，对比设计稿
```

## 5. 注意

- Penpot MCP 需要本地两个服务持续运行；不在设计时不用开。
- 修改 OpenCode 配置、安装技能后要重启会话才能加载。
- 设计稿与代码都从同一套 token 出发（`docs/design.md`）。
