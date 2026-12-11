# Desktop shell

日期：2026-12-09  
状态：Electron Forge 壳已可打包，签名待接入

## 1. 结构

```text
desktop/
  package.json        kbo-desktop，私有，不发 npm
  forge.config.cjs
  src/main.ts         Electron main
  src/preload.ts      contextBridge
  dist-electron/      esbuild 产物
  out/                Forge 打包产物
```

核心仍然在仓库根目录：

```text
src/base/     BaseService、dispatch、scheduler
src/cli/      kbo CLI
web/          setup / ai / reader / workspace / base UI
dist/         Vite 产物，作为 extraResource 打进桌面 app
```

## 2. 边界

Electron 只做外壳：

- 创建 `BaseService`，启动 `BaseSyncScheduler`。
- 注册 `base:call` IPC，调用 `dispatchBaseAction`。
- 用 `app://` 提供 `dist/` 里的静态页面。
- 窗口、协议、单实例、退出清理。

核心代码不 import Electron。`dispatchBaseAction`、`BaseService`、HTTP server 都能在没有 Electron 的情况下运行。

Renderer 已经有两种传输：

- `window.KBO.base.call`：Electron preload IPC。
- `/api/base`、`/api/docs/*`：浏览器 / `kbo web`。

## 3. 为 Tauri 留的通路

未来切 Tauri 时，不改核心，不改 reader，只换壳。两种做法：

### A. Tauri + `kbo web` sidecar

```text
Tauri main -> 启动 kbo web --port 0 --no-open
           -> 生成 token
           -> 窗口加载 http://127.0.0.1:<port>/?token=...
```

Renderer 走 HTTP，`src/base/ui` 的 `API` 自动选择；核心完全复用。Sidecar 可以是 Bun compile / Node SEA 的单文件，不发 npm。

### B. Tauri command 适配层

```text
Tauri commands -> dispatchBaseAction
Renderer       -> 注入一个与 window.KBO.base 同形的 bridge
```

Renderer 不需要知道背后是 Electron 还是 Tauri。

约束：

- 不要把 Electron API 放进 `src/`。
- 不要把 secrets 的解锁逻辑写进 renderer；它属于核心 / 本地服务。
- `dist/` 必须能单独被 HTTP 或 `app://` 加载，不依赖 Forge。

## 4. 打包

```bash
pnpm web:build
pnpm --filter kbo-desktop build:main
pnpm --filter kbo-desktop make
```

Windows 产物：

```text
desktop/out/make/squirrel.windows/x64/KBO-0.1.0 Setup.exe
desktop/out/make/squirrel.windows/x64/kbo-0.1.0-full.nupkg
desktop/out/make/squirrel.windows/x64/RELEASES
```

macOS 产物：

```text
desktop/out/make/zip/darwin/...
desktop/out/make/dmg/darwin/...
```

Windows 未签名，SmartScreen 可能提示。macOS 未签名需要右键打开；正式分发再接 Developer ID + notarization。

## 5. GitHub Actions

- `ci.yml`：核心测试 + 类型检查；桌面源码也在 `tsconfig` 里。
- `release.yml`：tag `v*`，发布核心 `kbo-*.tgz`。
- `desktop-release.yml`：tag `desktop-v*` 或手动触发，Windows + macOS 构建安装包，附件挂到 GitHub Release。

2026-12-09 验证：`desktop-release` 在 `windows-latest` 和 `macos-latest` 均成功，产物未签名。Windows 本地生成 `KBO-0.1.0 Setup.exe`，macOS runner 生成 DMG/ZIP artifact。

不要在同一个 tag 上同时跑两个 release workflow，避免并发写同一个 Release。
