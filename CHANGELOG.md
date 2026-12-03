# Changelog / 更新记录

版本号按十进制进位。`1.1.9` 的下一次补丁更新使用 `1.2.0`，`1.9.9` 的下一次补丁更新使用 `2.0.0`。

## 1.2.3 · 2026-12-03

- 修复网站精选卡片在重新打开、同步或排序后，已保存的描述显示为空的问题。

### English summary

- Restore saved featured-card descriptions when website settings are reopened, synced, or reordered.

## 1.2.2 · 2026-12-03

- 顶部导航按链接分卡片，评论服务商使用独立名称和图标。
- 网址替换明确标注原网址片段和替换内容，按栏宽调整排列。
- 工作台和操作日志直接在设置页上方打开。

### English summary

- Group header navigation links into cards and give the comment provider its own label and icon.
- Label URL replacement fields and adapt their layout to the available width.
- Open the workspace and operation logs over the settings page.

## 1.2.1 · 2026-12-03

- 统计服务使用独立图标，便于与访客统计分组区分。
- 每条社交链接使用独立卡片，统一排列图标、名称、网址和操作按钮。

### English summary

- Give the analytics provider its own icon.
- Group each social link and its controls in a separate card.

## 1.2.0 · 2026-12-03

- 桌面端设置栏收窄时，字段说明与控件保持并排。
- 移动端顶部导航采用紧凑布局，社交图标与名称并排显示。
- 移除网址替换的排序按钮，沿用已保存规则的执行顺序。
- 恢复本地网页测试台，支持按浏览器宽度预览手机布局。

### English summary

- Keep labels and controls side by side in narrow desktop settings.
- Compact mobile navigation rows and group social icons with their labels.
- Remove URL replacement reorder controls while preserving the saved rule order.
- Restore the local browser demo and its mobile layout preview.

## 1.1.9 · 2026-12-03

- 统一插件设置页的分组标题、移动端输入框和导航箭头。
- 网站设置支持排序网址替换规则，调整顺序时保持当前滚动位置。恢复页脚 HTML 输入框标题，默认显示五行。
- 在「关于」上方提供工作台和操作日志入口。发布、同步和网站设置记录支持查看、复制和导出。

### English summary

- Align settings headings, mobile controls, and navigation rows with File Master.
- Add reordering for URL replacement rules and restore the footer HTML label with a five-line editor.
- Open the workspace and view, copy, or export recent operation logs from Settings.

## 1.1.8 · 2026-12-02

- 网站设置增加社交图标预览和链接排序，首页精选采用自适应卡片布局，页脚 HTML 编辑框支持调整高度。
- 关闭网址替换时保留已配置的规则。
- 网站设置支持仅上传配置和手动触发部署。

### English summary

- Add social icon previews and reordering, responsive featured cards, and a resizable footer HTML editor.
- Keep saved URL replacement rules when disabled.
- Add options to upload settings without CI and manually trigger deployment.

## 1.1.0 · 2026-12-02

- 修复模板更新预览中的内联样式、元素创建和异步回调问题，保留桌面导出的非法路径检查。
- Obsidian 1.13.0 及以上版本支持在设置中搜索 Post Master 的主要选项，最低兼容版本为 Obsidian 1.11.4。
- 补充知识库扫描和剪贴板写入的用途说明。

### English summary

- Fix marketplace source checks for template updates and local export.
- Make the main plugin settings searchable in Obsidian 1.13.0 and later.
- Document vault enumeration and clipboard writes.

## 1.0.9 · 2026-12-02

- **模板更新预览。** 列出新增、替换和删除的文件，并单独标出受影响的自定义文件。确认采用模板版本后，插件创建更新 PR，用户可在 GitHub 上审查并合并。
- **站点配置。** 模板更新保留站点自己的 `site.config.json`。预览后保存设置或发布内容时，只要待更新文件未变化，插件就会从最新提交创建 PR。待更新文件或上游版本发生变化时，需要重新预览。
- **回归验证。** 覆盖预览只读、确认后创建 PR、复用待合并 PR、保存站点设置后继续更新，以及拦截特殊文件和变更后的预览。

### English summary

- Preview files changed by a template update and review affected customizations before creating a PR.
- Preserve site settings and use the latest site commit when the approved template files still match the preview.

## 1.0.8 · 2026-12-02

- **网站设置。** 支持配置 Emoji、短文字或图片作为 favicon。Logo、favicon 和水印选图时只更新设置草稿。发布时先检查发布目标和配置版本，再读取图片。GitHub 在同一次提交写入配置和新增图片。桌面导出先写入按内容哈希命名的图片，再原子替换配置。
- **批量发布。** 预览列出重复的目标路径、文章网址和附件冲突，并阻止提交。预览仅保留附件大小和哈希，发布时按需读取附件并复核哈希。删除仍由用户在 Hub 清单中勾选并确认。
- **桌面导出。** 确认导出根目录的真实路径，拒绝符号链接和不支持的文件类型。单文件通过临时文件和重命名写入。删除会报告实际失败，并保留已完成的操作供重试时使用。
- **书签预览。** 插件停止自动请求书签网址。原有缓存和笔记中显式提供的书签信息仍可显示。
- **测试与打包。** 浏览器演示随附测试图片，可通过 `POST_MASTER_DEMO_TEMPLATE` 指定站点模板。发布工作流增加插件与模板的集成构建，检查发布、删除、网站配置、GitHub Pages 子路径和模板更新 PR。

### English summary

- Add favicon settings and publish branding assets with the site configuration in one GitHub commit.
- Block batch publishing on conflicting paths or URLs, verify attachments on upload, and report local export failures.
- Render existing bookmark metadata without automatically fetching linked pages from Obsidian.
- Bundle demo fixtures and verify publication and template updates against an actual site build in CI.
