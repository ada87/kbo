# KBO vs Obsidian

> 状态：内部草稿，未发布。  
> KBO 仍在开发中，表中标注「计划」的能力不代表当前可用。  
> 本文为独立比较，与 Obsidian 官方无关联。「Obsidian」是其权利人的商标。信息基于 2026-12 的公开资料，具体以对方官网为准。

## 一句话

Obsidian 是给**人写**的 Markdown 编辑器；KBO 是给**AI / Agent 生产、人来读**的 Vault 系统。

这不是「更好的 Obsidian」，而是把重点从编辑搬到管理、同步和读取。

## 核心差异

| 维度 | Obsidian | KBO |
|---|---|---|
| 主要输入 | 用户手写为主 | AI / Agent 生成、调用生成；手改支持，但主路径是 read |
| 同步 | Obsidian Sync 订阅，或安装社区插件（Git、WebDAV 等） | 内置 Git；WebDAV / S3 计划中，不需要插件 |
| 存储 | 本地 Markdown；同步可走官方服务或第三方 | 本地 Markdown；存储由用户自己选，不绑定账号 |
| 多 Vault 管理 | Vault 切换器，用户自己组织 | Base 控制面：横向管设备，纵向管多个 Vault、同步、备份 |
| 设备与副本 | 每台设备各自打开 Vault | Base 登记设备、Replica、同步状态；换机可 `join` |
| Agent 接口 | CLI 控制运行中的 App；Headless 面向 Sync / Publish | MCP 文档接口，默认只读；管理动作不进 MCP |
| 插件 | 成熟社区，JS 插件权限大 | 暂不做插件；先做主题，扩展以后按需开放 |
| 主题 | CSS 主题 + 片段，社区生态成熟 | 计划：CSS token + 本地主题导入 |
| 备份 | 文件恢复、Sync 历史；整体备份靠外部工具 | age 加密快照 + retention，内置 |
| 平台 | Windows / macOS / Linux / iOS / Android | PC 优先（Electron）；移动端计划 |
| 成熟度 | 多年产品，生态完整 | 预发布，功能仍在补齐 |

## 不是另一个 Obsidian

1. **不做编辑器平替。** Obsidian 的编辑、插件、双链生态是它的护城河。KBO 不在这条线上竞争。
2. **管理是产品的一部分。** Obsidian 把 Vault 当文件夹，设备、同步、备份由用户自己拼。KBO 把这些放进 Base。
3. **同步是内置能力。** 不要求用户找插件、配插件、信任插件。
4. **读优先。** 搜索、读取、引用、大纲、反链是主路径；写入是辅助。
5. **Agent 边界更窄。** Agent 只能读写文档，不能管理 Base，不能控制 GUI，不能执行任意代码。

## KBO 现在没有的

诚实列出，避免过度承诺：

- 成熟的 Markdown 编辑体验（计划）
- 插件生态（暂不做）
- 主题生态（计划先支持导入）
- 移动端正式版（Android 只有只读 AppFunctions demo）
- WebDAV / S3 实际执行（只接了 Git）
- 公开发布、安装包、自动更新

## 适合谁

- 内容主要由 AI / Agent 生成，自己主要负责审阅和引用的人。
- 有多个 Vault、多台设备，需要统一登记和同步的人。
- 想用自己的 Git / WebDAV / S3，不想绑定某个云服务的人。
- 希望 Agent 能读文档，但不希望它能改系统、装插件、执行代码的人。

## 不适合谁

- 主要用手写、依赖 Obsidian 插件生态的人。
- 需要成熟移动端编辑的人。
- 需要发布服务（类似 Obsidian Publish）的人。
- 需要社区主题即装即用的人（现阶段只有计划）。

## FAQ

**KBO 能打开 Obsidian 的 Vault 吗？**  
可以。Vault 就是普通 Markdown 文件夹；KBO 不要求迁移格式。但 Obsidian 专属语法（如部分插件扩展）不会自动支持。

**能把 Obsidian 社区主题拿来用吗？**  
取决于每个主题的许可证。用户自己导入本地 CSS 一般没问题；随应用分发或放进主题商店，只接受明确允许再分发的许可证（如 MIT）。详见主题许可说明。

**KBO 需要账号吗？**  
不需要。存储和同步都走用户自己的 Git / WebDAV / S3。

**KBO 会让 Agent 管理我的 Vault 吗？**  
不会。MCP 只暴露文档读写；Base 管理只在桌面 GUI 和用户 CLI。

## 发布前待核实

- [ ] Obsidian 当前个人 / 商业授权与 Sync / Publish 价格
- [ ] Obsidian 插件与主题的社区政策、审核要求
- [ ] 对比表中每一项的官方出处链接
- [ ] KBO 已实现 / 计划 的标注是否与路线图一致
- [ ] 不使用 Obsidian logo；商标声明与免责声明
- [ ] 截图、字体、主题素材的再分发许可
