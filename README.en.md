# 📮 Post Master

[简体中文](./README.md) · **English** · [Site Template](https://github.com/weichen-ink/post-master-template) · [Issues](https://github.com/weichen-ink/post-master/issues)

> **A free, open-source alternative to Obsidian Publish** — zero monthly fees, full ownership of your repo and custom domain, with native layout previews and one-click publishing straight from your vault.

---

## 🎯 Who It’s For

| Audience | Pain Point | How Post Master Helps |
| --- | --- | --- |
| 💸 **Looking for a free Obsidian Publish alternative** | Paid monthly hosting and limited layout customization | **100% free & open source**: pair with [post-master-template](https://github.com/weichen-ink/post-master-template) to host free on Vercel, Cloudflare Pages, or GitHub Pages—with wikilinks, graph view, full-text search, custom domains, and mobile publishing |
| ✍️ **Bloggers & digital gardeners** | Copying files, wrangling images, and running Git commands after every edit | One-click publishing inside Obsidian that pushes straight to your repo |
| 🔒 **Privacy-conscious note-takers** | Private and public notes live in the same vault | **Strict opt-in**: only notes with `share: true` and their referenced attachments ever leave your device |
| 🎨 **Layout-minded writers** | Writing custom layout blocks blindly without seeing how they’ll look | Native Live Preview & Reading View rendering that matches your live site |

---

## ✨ Key Features

- **🛡️ Opt-In Publishing**: Publishes only notes marked `share: true` in frontmatter, automatically routing them by `type` and bundling only referenced attachments.
- **⚡ Single-Note & Batch Sync**: Ship the active note in one click (with a quick prompt to enable sharing), or run a full vault diff to batch-sync updates and prune removed files.
- **🧩 Visual Layout Blocks**: Built-in editor context menu and block inserter for 8 layout components—columns, collapsible panels, media-with-text, galleries, card grids, bookmark cards, buttons, and YouTube/Bilibili embeds.
- **⚙️ Live Website Settings Sync**: Manage your site title, navigation, social links, comments, visitor analytics, image watermarking, and footer inside Obsidian. Opening Website Settings checks your remote repo, highlights field-level diffs, and pushes updates cleanly.
- **💬 Comments, Analytics & Watermarking**: Built-in Artalk comments (with independent toggles for article view counts and footer site visits), visitor analytics (Google Analytics GA4, Umami, Cloudflare Web Analytics—just enter your ID/token), and automatic image watermarking without touching code.
- **📱 Desktop & Mobile Ready**: Syncs over the GitHub REST API (no local Git required), stores tokens in Obsidian’s native SecretStorage keychain, and supports local folder export on desktop for quick testing.

### Vault and Clipboard Access

- Batch sync and site statistics scan Markdown notes locally to identify content marked `share: true`. The plugin also looks up vault file paths when resolving attachment references and site image filenames.
- The plugin writes public URLs to the system clipboard when you choose to copy a link or enable automatic copying after publication. It uses only the clipboard write API.

### Content Routing

| Frontmatter `type` | Collection | Best For |
| --- | --- | --- |
| Omitted or `post` | 📝 Posts (`posts`) | Regular articles on your blog and home feed |
| `page` | 📄 Pages (`pages`) | Standalone pages like About or Friends |
| `book` | 📚 Books (`books`) | Reading bookshelf entries (reading, wishlist, finished) |

---

## 🚀 Quick Setup

### 1. Create Your Site Repository
Head to [post-master-template](https://github.com/weichen-ink/post-master-template), click **Use this template**, and connect your new repository to Vercel, Cloudflare Pages, or GitHub Pages.

### 2. Install the Plugin
Install and enable **Post Master** in Obsidian (for manual installation, place `main.js`, `manifest.json`, and `styles.css` from [Releases](https://github.com/weichen-ink/post-master/releases) into `.obsidian/plugins/post-master/`).

### 3. Connect GitHub
1. Create a GitHub Fine-grained Personal Access Token scoped to your new site repository:

| Permission | Access | Purpose |
| --- | --- | --- |
| **Contents** | Read and write | Required for publishing notes, attachments, and site config |
| **Pull requests** | Read and write | Optional, for one-click template update PRs |

2. Open **Settings → Post Master → GitHub connection**, enter your **Repository owner**, **Repository name**, **Target branch** (default: `main`), and **GitHub access token**, then click **Test**.

### 4. Publish Your First Note
Open any note, click the **Post Master** ribbon icon to open the hub, and click **Publish note**. The plugin adds `share: true` if needed, pushes the note and its attachments, and triggers your site build.

> 💡 Full user guides and layout block documentation are coming soon.

---

## 🔗 Links

- Companion site template: [post-master-template](https://github.com/weichen-ink/post-master-template)
- Feedback & bug reports: [GitHub Issues](https://github.com/weichen-ink/post-master/issues)
- License: [MIT License](./LICENSE)
