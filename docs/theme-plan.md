# 主题方案

日期：2026-12-09  
状态：方向已定；10 套内置主题待实现与验收

## 1. 结论

- **内置 10 套主题，不做主题商店，不做主题编辑器。**
- 主题 = 一组 CSS token（颜色 + 字体 + 行宽），不是一份任意 CSS。
- 阅读器只使用 token 变量，主题不写专属选择器。
- 每套尽量提供 light / dark 两套调色，共约 20 个外观。
- 以后可以加“导入本地 CSS”给高级用户，但不作为 v1 范围。

## 2. 候选主题与许可

许可在 2026-12 核实；只使用配色与风格，重新实现为 token，不复制主题 CSS。

| 主题 | 模式 | 来源 | 许可 | 定位 |
|---|---|---|---|---|
| Paper / Ink | light / dark | 自研 | 自有 | 默认；暖白纸感，衬线正文 |
| Minimal | light / dark | kepano/obsidian-minimal | MIT | 中性、干净，基准主题 |
| Flexoki | light / dark | kepano/flexoki-obsidian | MIT | 暖色低对比，长文阅读 |
| Things | light / dark | colineckert/obsidian-things | MIT | 清爽、任务感，浅色最好 |
| Catppuccin | Latte / Mocha | catppuccin/obsidian | MIT | 柔和流行，深色舒适 |
| Gruvbox | light / dark | insanum/obsidian_gruvbox | MIT | 复古暖色，辨识度高 |
| Nord | light / dark | insanum/obsidian_nord | MIT | 冷色、安静 |
| Rosé Pine | Dawn / Moon | rose-pine/obsidian | MIT | 低饱和、优雅 |
| Tokyo Night | Day / Night | tcmmichaelb139/obsidian-tokyonight | MIT | 现代深色，代码感 |
| Everforest | light / dark | 0xglitchbyte/obsidian_everforest | MIT | 柔和绿色，长时间阅读 |

备选，不进首批：

- Solarized（MIT）：经典，但低对比，部分用户觉得发灰。
- Blue Topaz（MIT）：功能多，风格偏重。
- AnuPpuccin（GPL-3.0）：不内置；GPL 与闭源分发有冲突风险。

## 3. Token 设计

主题只允许设置以下变量。新增 token 必须同时服务所有主题，不允许某个主题单独加规则。

### 颜色

```css
--dv-bg
--dv-bg-elevated
--dv-text
--dv-text-muted
--dv-border
--dv-accent
--dv-accent-muted
--dv-link
--dv-code-bg
--dv-code-text
--dv-selection
--dv-quote-border
--dv-table-border
--dv-mark-bg
--dv-callout-note
--dv-callout-tip
--dv-callout-warning
--dv-callout-danger
```

### 排版与布局

```css
--dv-font-sans
--dv-font-serif
--dv-font-mono
--dv-font-size
--dv-line-height
--dv-measure          /* 正文最大宽度，约 68ch */
--dv-paragraph-gap
--dv-heading-weight
--dv-radius
--dv-code-radius
```

阅读器 CSS 只出现这些变量和结构性规则，例如标题层级、列表缩进、表格边框、代码块、引用、callout、脚注、wikilink。

## 4. 规则

1. **只换 token，不换布局。** 主题不能改 DOM、不能加装饰元素、不能引远程图片。
2. **对比度。** 正文 ≥ 4.5:1，次要文字 ≥ 3:1；代码块和表格单独检查。
3. **字体。** 默认只用系统字体；要内置字体必须是 OFL 或同等可再分发许可，并单独记入 NOTICE。
4. **两种模式。** 每套主题声明 light/dark；跟随系统时自动切换。
5. **CJK。** 行高和字距要同时看中英文；不能只按英文调。
6. **长文。** 1 万字以上、含表格/代码/引用/脚注的样本文档必须可读。
7. **署名。** About 页列出主题来源、作者、许可证链接；仓库保留 `THIRD_PARTY_NOTICES.md`。
8. **命名。** UI 可以写“Catppuccin Mocha”这类风格名，但要注明“palette inspired by”，不暗示原作者背书。

## 5. 以后可选：用户本地 CSS

如果内置 10 套不够，再加这个，不做商店：

- 用户从本地文件导入 `.css`。
- 导入时剥离 `@import`、限制 `url()` 为 data URI 或本地路径。
- 只允许 CSS，不执行 JS。
- 明确提示：Obsidian 主题的 DOM 选择器不保证兼容；只有变量型主题大概率可用。
- 用户自担许可证责任；应用不分发这些 CSS。

## 6. 验收

用同一份样本文档逐套检查：

- 标题 1–6 级、正文、粗体、斜体、删除线
- 有序/无序/任务列表
- 表格（宽表、长单元格）
- 代码块、行内代码、长路径
- 引用、callout 四种类型
- 脚注、wikilink、标签
- 中英文混排、长 URL
- 深色/浅色切换无闪烁
- 10000 字文档滚动流畅
- 正文对比度达标

## 7. 实现顺序

1. 定义 token 与阅读器样式。
2. 先做 Paper、Minimal、Flexoki 三套，验证 token 是否够用。
3. 再批量补其余七套。
4. 加主题切换 UI 和系统模式跟随。
5. 写 NOTICE 与 About 署名。
