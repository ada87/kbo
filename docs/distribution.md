# KBO 分发策略

日期：2026-12-09  
状态：方向已定，发布流程未开始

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
| `kbo-desktop` | Tauri 壳、安装包、自动更新 | GitHub Release | 公开 |
| `kbo-mobile` | RN App + WebView 阅读器 | 私有 | 私有 |

开发期可以继续用当前 monorepo；真正发布前再拆仓库，避免长期维护两套构建。

## 3. npm 策略

- `kbo@0.0.1` 保留为占位，不发布开发中的版本。
- 开发期用 `npm pack` + 本地安装验证，不消耗公开版本号。
- 需要给外部测试时，发到 `next` dist-tag，不覆盖 `latest`：

```bash
npm publish --tag next
npm i -g kbo@next
```

- 版本节奏：
  - `0.0.2`：打包骨架，能 `npm pack` 并在干净机器装成功。
  - `0.0.3`：`kbo web` 可用，阅读 + Base 管理基本闭环。
  - `0.1.0`：同步/快照/搜索达到日常可用，再考虑 `latest`。

npm 版本不可撤回，失败版本不要发公开号。

## 4. 包内容

`kbo` npm 包只包含 CLI 与 Web：

```text
dist-cli/kbo.mjs        CLI 入口
dist/reader.html        阅读页
dist/base.html          Base 管理页
dist/assets/*           前端资源
bin/kbo                 启动脚本
```

不带 Tauri 壳、不带移动端、不带示例 Vault。

还需要解决：

1. `snapshot-crypto` 平台二进制：按平台 optionalDependencies，或安装时从 GitHub Release 下载。
2. `tar` / `zstd`：改 gzip，或随包带 zstd 二进制。
3. `git` / `rclone`：系统依赖，安装后 Doctor 检测并提示。
4. 包体积与 Node 版本：`>=22`。

## 5. PC 壳：Tauri 不是“只加壳”

KBO 的核心是 Node 服务。Tauri 壳要显示 Web UI，有三种路径：

| 方案 | 做法 | 代价 |
|---|---|---|
| A. Tauri + `kbo` sidecar | 打包一个独立 `kbo` 可执行文件，Tauri 启动它并加载本地 URL | 需要把 Node CLI 编成单文件（Bun compile / Node SEA）；应用变大；要管 sidecar 生命周期 |
| B. Tauri + Rust 重写核心 | Base、同步、快照都用 Rust 实现 | 工作量最大，等于重写 |
| C. Electron | 现有方案，main 直接跑 Node 核心 | 包更大，但已经能用 |

推荐：**先保留 Electron 作为开发壳；Tauri 用方案 A 做一次可行性验证，验证通过再替换 Electron。** 不要现在重写核心。

Tauri 方案 A 的边界：

- sidecar 只跑 `kbo web --port 0 --no-open`，Tauri 负责启动、退出、崩溃重启。
- token 由 Tauri 生成，通过环境变量传给 sidecar；窗口加载带 token 的 URL。
- sidecar 二进制随时间打包，不发 npm。
- 安装包、签名、自动更新走 Tauri 的发布链。

如果 sidecar 体积或启动时间不可接受，再讨论 Rust 重写，而不是先重写。

## 6. GitHub Release

核心：

- Source archive。
- `kbo-<version>.tgz`（npm pack 产物）。
- 可选：各平台独立 `kbo` 可执行文件。

桌面：

- Windows `.msi` / `.exe`。
- macOS `.dmg`（签名/公证以后）。
- Linux `.AppImage` / `.deb`（按需）。

Release notes 写清楚：npm 包是什么、桌面壳是什么、移动端不公开。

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
4. `npm pack` 本地安装验证。
5. Tauri sidecar 可行性验证。
6. 再拆仓库、发 GitHub Release。

## macOS 签名与公证

Electron 桌面版要出可直接分发的 `.dmg`，需要：

| 项 | 用途 | 来源 |
|---|---|---|
| Developer ID Application 证书 `.p12` | 签名 app 和内部二进制 | Apple Developer 证书 |
| `CSC_LINK` / `CSC_KEY_PASSWORD` | electron-builder 导入证书 | GitHub Secrets |
| App Store Connect API Key `.p8` | notarytool 公证 | App Store Connect |
| `APPLE_API_KEY` / `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` | electron-builder 公证环境变量 | GitHub Secrets |
| Team ID | 证书选择、部分公证场景 | Apple Developer 账号 |

已有 App Store Connect API Key 可以复用于 notarytool；证书需要单独创建或从 Mac 钥匙串导出。

本地测试可以不签名，但 macOS Gatekeeper 会拦截，需要右键“打开”。正式分发再上签名与公证。