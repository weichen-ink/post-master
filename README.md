# 信使（Post Master）

简体中文 | [English](./README.en.md)

**信使（Post Master）** 是一款专为 Obsidian 写作者打造的发布插件，配套开源站点模板 [post-master-template](https://github.com/weichen-ink/post-master-template) 使用，让你无需离开 Obsidian，即可完成笔记排版、预览与一键发布。

---

## 适合谁用

- **用 Obsidian 写作，想把笔记发布成个人博客或数字花园的人**：不折腾 Git 命令和终端，写完即发。
- **重视隐私边界的创作者**：知识库里只有显式标记 `share: true` 的笔记和它引用的附件才会被发布，其余私有笔记永不离开本地。
- **希望“所见即所得”的排版控**：在 Obsidian 里直接插入并预览分栏、折叠面板、相册、书签卡片、视频嵌入等组件，渲染效果与线上网站保持一致。

---

## 核心功能

- **白名单精准发布**：仅同步 Frontmatter 中包含 `share: true` 的笔记，自动按 `type`（`post` / `page` / `book`）归类到对应栏目，并自动收集引用的图片与附件。
- **单篇直发 & 批量同步**：支持当前笔记一键发布（未开启分享时会弹窗确认），也支持全库增量比对、批量同步与孤立文件清理。
- **可视化排版组件**：内置右键菜单与组件插入器，在实时预览与阅读视图中原生渲染双栏/三栏、折叠面板、图文混排、相册、卡片组、书签卡片、按钮与 YouTube/Bilibili 视频。
- **站内配置远程校对**：在插件内直接编辑网站名称、导航、社交链接、评论与页脚，打开页面自动拉取远程仓库配置并实时提示差异，一键更新生效。
- **桌面与移动端可用**：基于 GitHub REST API 同步，不依赖本地 Git；令牌使用 Obsidian 原生钥匙串安全存储；桌面端另支持本地导出测试。

---

## 新手快速配置

### 1. 准备网站仓库
前往 [post-master-template](https://github.com/weichen-ink/post-master-template)，点击右上角 **Use this template** 创建你自己的网站仓库，并接入 Vercel / Cloudflare Pages / GitHub Pages 自动部署。

### 2. 安装并启用插件
在 Obsidian 中安装 **信使（Post Master）** 并启用（手动安装可将 Release 中的 `main.js`、`manifest.json`、`styles.css` 放入 `.obsidian/plugins/post-master/`）。

### 3. 连接 GitHub 仓库
1. 在 GitHub 生成一个 Fine-grained Personal Access Token，选择刚创建的网站仓库，授予 **Contents（读写）** 权限（如需自动接收模板更新 PR，再勾选 **Pull requests（读写）**）。
2. 打开 Obsidian **设置 → Post Master → GitHub 连接**，填入：
   - **仓库所有者**（你的 GitHub 用户名）
   - **仓库名称**（刚创建的站点仓库名）
   - **发布分支**（默认 `main`）
   - **GitHub 访问令牌**
3. 点击 **测试连接**，确认显示可写入。

### 4. 发布第一篇笔记
打开任意笔记，点击左侧栏的 **信使** 图标打开工作台，点击 **发布笔记**（插件会自动为你写入 `share: true` 并推送到仓库），等待站点自动构建完成即可访问。

> 详细使用教程与排版语法文档将在后续补充。

---

## 相关链接

- 配套站点模板：[post-master-template](https://github.com/weichen-ink/post-master-template)
- 问题反馈与建议：[GitHub Issues](https://github.com/weichen-ink/post-master/issues)
- 开源协议：[MIT License](./LICENSE)
