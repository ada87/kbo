# 前端选型

日期：2026-12-09  
状态：方向已定，细节待实现验证

## 1. 结论

```text
移动端 App        React Native（现有壳，导航、列表、设置、文件选择）
Markdown 阅读      WebView（react-native-webview），只负责渲染
PC App            Tauri 2（现有），加载同一个阅读包
编辑              v1 不做；以后在 WebView 里上 CodeMirror 6
Base 管理         只在 PC 桌面壳（Tauri）；移动端不管理
Agent             AppFunctions / MCP 只读文档
```

一句话：**RN 负责“应用”，WebView 负责“阅读”，阅读器只有一份。**

## 2. 为什么这样分

1. 阅读体验的核心是排版。行宽、字号、行高、代码块、表格、脚注、callout、wikilink、公式，HTML/CSS 的粒度最细，主题也最好做。
2. Obsidian 自己就是这么分的：桌面 Electron，移动端 Capacitor/WebView。它已经验证了长文阅读在 WebView 里可行；KBO 桌面壳已改为 Tauri 2；Rust 迁移第一阶段由 Rust 后端直连（`crates/*`），不再使用 Node sidecar。
3. RN 继续负责原生部分：导航、手势、文件访问、分享、通知、AppFunctions。这些用 WebView 反而更难。
4. 一份阅读器三端复用：Tauri 桌面壳、Android WebView、以后的 iOS WKWebView。
5. 主题是 CSS 变量，不是 JS 对象。RN 的样式系统做不到同等粒度。

不选“RN 重写 Markdown 渲染”的原因：主题、代码高亮、数学公式、表格、长文虚拟化都要重做一遍，而且很难达到 CSS 的效果。

## 3. 结构

```text
React Native App
  ├─ 首页 / Vault 列表 / 搜索 / 设置        RN 原生
  ├─ 文档页
  │    └─ WebView
  │         ├─ reader bundle（React + CSS）
  │         ├─ 文档内容 + 主题 token
  │         └─ 只读，禁止远程导航
  └─ 文件层
       ├─ Android SAF / app 私有目录
       └─ AppFunctions 共用同一个仓库层

Tauri 2
  ├─ Base 管理页（现有）
  ├─ 阅读器窗口（同一个 reader bundle）
  └─ Rust 壳 + Rust 后端（Tauri invoke → crates/service）

Web（开发/调试）
  └─ 同一个 reader bundle，HTTP 数据源
```

阅读器不直接读文件。它只接收“文档 + 主题 + 设置”，需要图片或附件时通过 bridge 向宿主请求。

## 4. WebView 合同

宿主 → WebView：

```ts
type HostMessage =
  | { type: 'init'; theme: ThemeTokens; settings: ReaderSettings }
  | { type: 'document'; id: string; title: string; markdown: string; meta: DocMeta }
  | { type: 'theme'; theme: ThemeTokens }
  | { type: 'settings'; settings: ReaderSettings }
  | { type: 'scrollTo'; anchor: string }
  | { type: 'asset'; requestId: string; dataUri: string };
```

WebView → 宿主：

```ts
type ReaderMessage =
  | { type: 'ready' }
  | { type: 'openDocument'; id: string }        // 点击 wikilink
  | { type: 'externalLink'; href: string }
  | { type: 'assetRequest'; requestId: string; path: string }
  | { type: 'scroll'; anchor?: string; progress: number }
  | { type: 'error'; message: string };
```

约束：

- `originWhitelist` 只允许内置页面；禁止 `http(s)://` 导航。
- WebView 不加载任何远程脚本、字体、图片。
- bridge 只接受上述消息，未知消息丢弃。
- 文档内容以字符串传入，不让 WebView 自己拼文件路径。
- v1 只读；编辑能力以后再加，避免 bridge 变成通用执行通道。

## 5. 数据与资源

- RN 负责读文件：Android SAF 或 app 私有目录；PC 由 Tauri 壳经 Rust `crates/vault` 读。
- 图片/附件：v1 先支持同目录相对路径，通过 `assetRequest` 让宿主返回 data URI；大文件后续再走自定义 scheme。
- 长文档：阅读器内部做分段渲染或虚拟化；一次传完整 Markdown，不传 HTML。
- 缓存：先不做；每次打开传当前内容。文档很大时再加解析缓存。

## 6. 主题

- 主题 = 一组 CSS token，不是一份任意 CSS。
- 阅读器所有颜色、字体、行宽都走变量。
- 内置 10 套，详见 `docs/theme-plan.md`。
- 不做主题商店；以后可选“导入本地 CSS”，但不作为 v1 范围。
- 用户主题和内置主题共用同一套 token；内置主题不写专属选择器。

## 7. 风险

| 风险 | 影响 | 处理 |
|---|---|---|
| Android WebView 长文性能 | 滚动卡顿 | 分段渲染、图片懒加载、先做 1 万字压测 |
| SAF 权限路径 | 读不到用户选的 Vault | 早期做一次真机验证；失败则先支持 app 私有目录 + 导入 |
| bridge 安全 | 消息注入 | 白名单消息、禁用远程内容、CSP |
| 双构建产物 | RN 包 + reader 包 | reader 单独构建，产物作为 RN asset 打包 |
| iOS 以后接入 | WKWebView 差异 | bridge 协议保持平台无关 |
| 主题兼容 | 用户拿 Obsidian 主题直接导入 | v1 不支持导入；只保证内置 token 主题 |

## 8. 里程碑

1. `reader` 独立包：输入 Markdown + token，输出可交互页面；浏览器里可跑。
2. RN 文档页：WebView 加载 reader，bridge 打通 `document` / `openDocument`。
3. 主题切换：10 套 token，运行时切换不重载文档。
4. 文件层：SAF 或私有目录，RN 读取后传给 reader。
5. AppFunctions 与 RN 共用同一仓库层，保证 Agent 和 UI 读同一份数据。
6. PC 阅读器：Tauri 复用 reader bundle，与 Base 管理页分开窗口或路由。

## 9. UI 基础设施（Desktop / Web）

日期 2026-12-09：已接入并用于 Base 页与主题切换。

| 库 | 版本 | 职责边界 |
|---|---|---|
| Tailwind CSS | 4.x（`@tailwindcss/vite`） | Base 管理页与 Assistant 页的布局、表单、弹窗；不接管 Reader 正文 |
| HeroUI + EHI | HeroUI 3.x / `ehi`（workspace 开发期） | Select / Modal / Switch 等交互组件；通过 `@heroui/styles` 与 `ehi/styles/ehi.css` 提供样式 |
| Zustand | 5.x | 主题与 UI 偏好；不存 secrets、密码或文档正文 |

约定：

- Reader 继续用 `reader.css` + CSS 变量，不引入 Tailwind utility。
- 颜色只走语义 token（`--kbo-app-*` 映射到 `--color-*`），不硬编码调色板。
- 主题持久化键 `kbo-theme`，Reader 与 Base 共用；首帧前在模块加载时应用，避免闪烁。
- Zustand 不做持久化中间件；只写主题这类非敏感偏好。

## 10. 不做的部分

- 不在 RN 里重写 Markdown 渲染。
- 不做移动端 Base 管理。
- 不做主题商店。
- 不做插件。
- v1 不做编辑；编辑要等阅读器和文件层稳定后单独排期。
