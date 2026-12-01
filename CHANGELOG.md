# Changelog / 更新记录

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
