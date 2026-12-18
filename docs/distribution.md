# KBO 分发策略

日期：2026-12-09  
状态：方向已定；Rust 迁移完成（`src/` 已删除），npm 发布流程未开始

## 1. 结论

```text
KBO 核心（CLI + Web）       GitHub 公开；npm 先占名，稳定后再发
PC 桌面壳（Tauri）          GitHub Release 分发；不进 npm
移动端（RN + WebView）      私有仓库，不公开
```

开发期以本地为主，不追求 npm 发布。`kbo@0.0.1` 只占名。

## 2. 产物与仓库

| 产物 | 内容 | 分发 | 仓库 |
|---|---|---|---|
| `kbo` | CLI、Web UI、Base/Vault/Sync/Snapshot 核心 | GitHub + 后期 npm | 公开 |
| `apps/gui/`、`apps/cli/` | Tauri 2 壳、Rust CLI、安装包 | GitHub Release | 同一个公开仓库 |
| `kbo-mobile` | RN App + WebView 阅读器 | 私有 | 私有 |

Market 对比页、商店文案、截图只留在本地工作区，不进公开仓库。

npm 的 `kbo` 包只包含核心、CLI 和 Web service；`apps/gui/` 不在 `files` 里，也不会进 npm。开发期可以继续用当前 monorepo。

## 3. npm 策略

- `kbo@0.0.1` 保留为占位；当前 CLI 是 Rust 二进制，不再产出 `dist-cli/kbo.mjs`，因此暂不通过 npm 分发 CLI。
- 如果以后需要 npm 分发，应另行设计安装器（按平台下载/打包 Rust 二进制与 `snapshot-crypto`），不要在仓库里恢复 TS CLI 构建。
- 发布前先在干净机器验证安装包与 `kbo --help` / `kbo web`。

## 4. 包内容

当前发布包目标（GitHub Release）：

```text
kbo                      Rust CLI 二进制
snapshot-crypto          age 快照 helper
dist/reader.html         阅读页
dist/base.html           Base 管理页
dist/assets/*            前端资源
```

不含 Tauri 壳、示例 Vault 或任何密钥。运行时依赖：`git`（Git 同步）、`tar` + `zstd`（快照）或系统等价工具、系统凭据库（可选）。

## 5. PC 壳：Tauri 2

当前方案是 Tauri 2，Electron 与 Node host sidecar 均已移除。Rust 壳（`apps/gui/`）持有 `Arc<service::AppState>`，经 Tauri `invoke('base_call')` 直调 Rust 后端（`crates/base`、`crates/vault`、`crates/service`）；`dist/` 作为 `frontendDist` 加载，不开 HTTP 端口。CLI 为 `apps/cli/`（Rust，clap）。

- `apps/gui/`、`apps/cli/` 与 `crates/*` 放在同一个仓库，安装包只走 GitHub Release。
- 打包工具用 Tauri CLI（`pnpm desktop:build`）：Windows NSIS/MSI，macOS DMG/App，Linux AppImage/deb 按需。
- Rust 后端不再需要 Node host sidecar / `--build-sea` / `externalBin`；Node 仅用于 Vite 前端构建与 TypeScript 类型检查。
- 迁移已完成：Rust 后端覆盖 Base/Vault/Reader/CLI、sync(Git)、snapshot、AI、secrets、materials、MCP、`kbo web`；旧 TS `src/` 已删除。剩余工作为 WebDAV/S3 provider、模板安装、AI 写入提案与安装包签名。
- 详细结构见 [desktop.md](desktop.md)。

Windows 不签名可以先出测试包，SmartScreen 可能提示；正式发布再买代码签名证书。macOS 未签名也能出 DMG，但 Gatekeeper 会拦截，正式分发需要 Developer ID + notarization。

## 6. GitHub Release

核心：

- Source archive。
- Linux x64 包 `kbo-<version>-linux-x64.tar.gz`（`kbo` + `snapshot-crypto` + `dist/`）。
- 可选：Windows/macOS 平台独立 `kbo` 可执行文件（后续补齐）。

桌面：

- Windows `.msi` / `.exe`。
- macOS `.dmg`（签名/公证以后）。
- Linux `.AppImage` / `.deb`（按需）。

Release notes 写清楚：包内含 CLI/Web 资源、桌面壳是什么、移动端不公开。

## 7. 许可证与品牌

- 公开核心建议 MIT 或 Apache-2.0；如果以后有商业版，核心保持宽松许可，闭源部分放私有仓库。
- “KBO”与韩国棒球缩写冲突，发布时用完整标语消歧：`KBO — Knowledge Base Organizer. Own your knowledge base.`
- Market 对比页保留非关联声明，不使用 Obsidian logo。
- 第三方主题只记录 MIT 许可与作者，不复制主题 CSS。

## 8. KBO Web 的“完整”清单

达到 `0.0.3` 前至少要有：

- 阅读：Vault 切换、搜索、最近文档、Markdown、深浅色、大纲。
- 管理：设备、Vault、Replica、同步配置、备份配置、Doctor。
- 操作：同步、创建快照、查看快照、restore（至少 CLI）。
- 安全：token、Host/Origin 校验、只绑定 loopback。
- 空状态与错误提示。

暂不做：编辑、插件、主题商店、移动端管理。

## 9. 本地开发优先级

1. `kbo web` 的 Base 管理动作补齐（同步/快照按钮已有一半）。
2. 同步可靠性：文件锁、`sync-status` / `unlink`、状态库。
3. 搜索索引，几千篇以上才可用。
4. 本地安装验证与平台发布包（当前 Release workflow 产出 Linux x64 tar.gz）。
5. 已完成：Tauri 2 壳 + Rust 后端完整迁移（`apps/gui/`、`apps/cli/`、`crates/base`、`crates/vault`、`crates/service`、`web/`），无 Node host sidecar，旧 TS `src/` 已删除。
6. 再拆仓库、发 GitHub Release。

## macOS 签名与公证

Tauri 桌面版要出可直接分发的 `.dmg`，需要：

| 项 | 用途 | 来源 |
|---|---|---|
| Developer ID Application 证书 `.p12` | 签名 app 与 Tauri 二进制 | Apple Developer 证书 |
| `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD` | Tauri CLI 导入证书 | GitHub Secrets |
| `APPLE_SIGNING_IDENTITY` / `APPLE_TEAM_ID` | 签名身份与 Team 选择 | Apple Developer 账号 |
| App Store Connect API Key `.p8` | notarytool 公证 | App Store Connect |
| `APPLE_API_KEY` / `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` | Tauri notarization 环境变量 | GitHub Secrets |

已有 App Store Connect API Key 可以复用于 notarytool；证书需要单独创建或从 Mac 钥匙串导出。

本地测试可以不签名，但 macOS Gatekeeper 会拦截，需要右键“打开”。正式分发再上签名与公证。