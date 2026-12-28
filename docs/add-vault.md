# 添加 Vault

日期：2026-12-10
状态：Setup 与 Base 共用；Git 检测已接通，clone / 云同步执行未接入

## 1. 交互

先选数据来源，再填这个来源需要的字段。Base 页使用 `web/components/AddVaultFlow.tsx`；Setup 的「仅本机使用」改为直接初始化或还原核心库，不再显示来源卡片。

```text
第 1 步：数据来源
  本地目录   默认不同步；如果是 Git 仓库，会自动识别 origin 并提供“使用该远程同步”
  Git 仓库   需要远程地址与分支；认证沿用系统 git
  WebDAV     需要地址与根路径；凭据由系统 rclone 管理
  S3 兼容    需要 endpoint、region、bucket、prefix、path-style

第 2 步：来源详情
  名称、本机目录、检测结果、来源专属字段
```

移动端沿用同一顺序：先选来源，再填字段；本机目录入口在手机上换成系统目录选择器，其余不变。

## 2. 目录检测

`vaultDetect`（`crates/vault/src/detect.rs`）只读检查：

- 是否存在、是否是目录。
- 是否 Git 仓库（`.git`），`origin` 远程与分支（解析 `.git/config`，不解引号外的内容）。
- 本机文件数、Markdown 篇数（跳过隐藏目录与依赖目录，上限 2000）。
- 是否为空仓库（除 `.git` 外没有内容）。

本地目录选中后：

- 检测到 Git 远程：显示远程地址，并提供“使用检测到的 Git 远程配置同步”（默认勾选）。
- 没有 Git 远程：明确提示“本地目录不会同步”。

## 3. Base 必须同步

Base 保存设备、Vault、同步与备份策略，不允许只存在于本机。

- Setup 与 Base 页共用 `BaseLinkForm`：没有远程时，必须先填 Git 远程，执行 `baseLink`。
- `baseLink`：`git init`（若是新目录）、提交 `base.json`、`git remote add origin`、`git push -u`。
- 已有不同远程时拒绝覆盖，提示改用已有远程。
- 推送失败会保留本地提交并返回错误，用户检查凭据或网络后可重试。

## 4. 落库内容

按来源生成同步策略：

| 来源 | 写入 |
|---|---|
| 本地 | 无 `sync`；若勾选检测到的远程则写 Git 策略 |
| Git | `provider: git` + url/branch，`autoPush: false` |
| WebDAV | `provider: webdav` + url/root，`maxDelete: 50` |
| S3 | `provider: s3` + endpoint/region/bucket/prefix/pathStyle，`maxDelete: 50` |

凭据不写入 `base.json`：Git 用系统 git，WebDAV/S3 用系统 rclone。

## 5. 未接入

- 自动 clone：Git 来源仍要求本机已有目录。
- WebDAV/S3 的实际同步执行（`BaseService` 目前只接 Git）。
- 手机上选择目录、从文件 App 导入。
- Vault id 冲突的自动重命名（当前提示错误，由用户改名）。

## 6. 验证

```powershell
pnpm typecheck
pnpm test        # 含 crates/vault 与 crates/service 的检测/集成测试
```

手工：

1. 打开 Setup（空 Base）。
2. 未配置 Base 远程时，只能看到“Base 必须同步”；填一个可推送的 Git 远程并确认。
3. 选择“本地目录”，填一个普通目录：检测结果提示不会同步。
4. 填一个 Git 仓库目录：检测到 origin，勾选后保存，Vault 卡片应显示 Git 同步。
5. 选择“WebDAV / S3”：只显示对应字段，保存后 Base 里能看到远程配置。
