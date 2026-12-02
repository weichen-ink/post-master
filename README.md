# 📮 信使（Post Master）

**简体中文** · [English](./README.en.md) · [配套站点模板](https://github.com/weichen-ink/post-master-template) · [问题反馈](https://github.com/weichen-ink/post-master/issues)

> **Obsidian Publish 的免费开源替代方案** — 零月费，搭配 GitHub Pages / Vercel / Cloudflare Pages，让你在 Obsidian 内一站完成排版、预览与一键发布，彻底掌控自己的个人网站与自定义域名。

---

## 🎯 适合谁用

| 场景 | 痛点 | 信使的解决方式 |
| --- | --- | --- |
| 💸 **想免费替代 Obsidian Publish 的用户** | 官方 Publish 按月收费，样式与功能扩展受限 | **永久免费开源**：配合 [post-master-template](https://github.com/weichen-ink/post-master-template) 免费托管到 Vercel / Cloudflare Pages / GitHub Pages，原生支持双链图谱、全文搜索、自定义域名与移动端发布 |
| ✍️ **博客 / 数字花园作者** | 写完笔记还要切终端、复制图片、跑 Git 命令 | 在 Obsidian 内一键发布，自动推送并触发站点构建 |
| 🔒 **重视隐私边界的写作者** | 知识库混放私人笔记与公开文章，担心误发布 | **白名单机制**：仅带 `share: true` 的笔记和其引用附件才会上传 |
| 🎨 **追求所见即所得的排版控** | 写完分栏、相册、视频短代码看不到实际效果 | 编辑器实时预览与阅读视图原生渲染，与线上站点样式一致 |

---

## ✨ 核心功能

- **🛡️ 白名单精准发布**：仅同步 Frontmatter 标记 `share: true` 的笔记，自动按 `type` 路由到对应栏目，并只收集被引用的图片与附件。
- **⚡ 单篇直发 & 全库批量同步**：支持当前笔记一键发布（未开启分享时弹窗确认）；也支持全库增量对比、批量同步与孤立文件清理。
- **🧩 可视化排版组件**：内置右键菜单与组件插入器，原生预览 8 类组件——双栏/三栏、折叠面板、图文混排、相册、卡片组、书签卡片、按钮与 YouTube/Bilibili 视频。
- **⚙️ 网站设置自动校对**：在插件内直接管理网站名称、导航、社交链接、评论系统、访客统计、图片水印与页脚，打开页面即自动拉取远程配置并高亮差异项，一键更新。
- **💬 评论、统计与图片水印**：内置 Artalk 评论系统（可分别开关文章阅读数与页脚总访问量）、访客统计（Google Analytics GA4 / Umami / Cloudflare Web Analytics，填 ID 即用）以及正文大图自动水印，全部免改代码。
- **📱 桌面 & 移动端通用**：纯 GitHub REST API 同步（不依赖本地 Git），令牌存于 Obsidian 原生钥匙串；桌面端额外支持导出到本地文件夹测试。

### 知识库与剪贴板访问

- 批量同步和站点统计在本地扫描 Markdown 笔记，识别标记为 `share: true` 的内容。插件在解析附件引用和站点图片文件名时也会查询知识库文件路径。
- 点选复制链接，或启用发布后自动复制时，插件会将公开的网址写入系统剪贴板。插件仅使用剪贴板写入 API。

### 笔记归类方式

| Frontmatter `type` | 对应栏目 | 说明 |
| --- | --- | --- |
| 留空或 `post` | 📝 文章（`posts`） | 默认类型，展示在文章列表与首页 |
| `page` | 📄 独立页面（`pages`） | 适用于关于页、友链页等固定页面 |
| `book` | 📚 书架（`books`） | 归档在看、想看、已读书籍卡片 |

---

## 🚀 新手快速配置

### 1. 创建你的网站仓库
前往 [post-master-template](https://github.com/weichen-ink/post-master-template)，点击右上角 **Use this template** 创建自己的站点仓库，并接入 Vercel / Cloudflare Pages / GitHub Pages 自动部署。

### 2. 安装并启用插件
在 Obsidian 中安装并启用 **Post Master（信使）**（手动安装可将 [Releases](https://github.com/weichen-ink/post-master/releases) 中的 `main.js`、`manifest.json`、`styles.css` 放入 `.obsidian/plugins/post-master/`）。

### 3. 配置 GitHub 连接
1. 在 GitHub 生成一个 Fine-grained Personal Access Token，仅授权你刚创建的网站仓库：

| 权限项 | 级别 | 用途 |
| --- | --- | --- |
| **Contents** | Read and write | 必填，用于发布笔记、附件与网站配置 |
| **Pull requests** | Read and write | 可选，用于一键创建模板更新 PR |

2. 打开 Obsidian **设置 → Post Master → GitHub 连接**，依次填写 **仓库所有者**、**仓库名称**、**发布分支**（默认 `main`）和 **GitHub 访问令牌**，点击 **测试** 确认可写入。

### 4. 发布第一篇笔记
打开任意笔记，点击左侧栏的 **信使** 图标打开工作台 → 点击 **发布笔记**（插件会自动补全 `share: true` 并推送），等待网站自动构建完成即可访问。

> 💡 详细使用教程与排版组件语法文档将在后续补充。

---

## 🔗 相关链接

- 配套站点模板：[post-master-template](https://github.com/weichen-ink/post-master-template)
- 问题反馈与建议：[GitHub Issues](https://github.com/weichen-ink/post-master/issues)
- 开源协议：[MIT License](./LICENSE)

---

## English

**Post Master** is an Obsidian publishing plugin paired with [post-master-template](https://github.com/weichen-ink/post-master-template). It lets you write, preview rich layout blocks, and publish opt-in notes (`share: true`) directly to GitHub without leaving Obsidian. See the [full English README](./README.en.md) for more details.

### Installation

1. Install and enable **Post Master** from Obsidian Community Plugins (or manually copy `main.js`, `manifest.json`, and `styles.css` from [Releases](https://github.com/weichen-ink/post-master/releases) into `.obsidian/plugins/post-master/`).
2. Create your site repository from [post-master-template](https://github.com/weichen-ink/post-master-template) and deploy it on Vercel, Cloudflare Pages, or GitHub Pages.

### Usage

1. Open **Settings → Post Master → GitHub connection**, enter your repository owner, repository name, branch (`main`), and a Fine-grained GitHub Personal Access Token with **Contents (Read and write)** permission, then click **Test**.
2. Open any note, click the **Post Master** ribbon icon to open the hub, and click **Publish note** (or **Batch sync** to sync your vault). Only notes marked `share: true` and their referenced attachments are published.

