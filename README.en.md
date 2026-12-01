# Post Master

[简体中文](./README.md) | English

**Post Master** is an Obsidian publishing plugin paired with [post-master-template](https://github.com/weichen-ink/post-master-template). Write, format, preview, and publish your notes to your own digital garden or blog—without ever leaving Obsidian.

---

## Who It’s For

- **Obsidian writers who want a personal site without the Git chore**: Skip the terminal and manual file copying—publish straight from your vault.
- **Privacy-first note-takers**: Only notes explicitly marked with `share: true` (and the attachments they reference) are ever published. Everything else stays private on your device.
- **Writers who care about layout**: Insert and preview columns, collapsible panels, galleries, bookmark cards, buttons, and embedded videos right inside Obsidian, matching how they render on the live site.

---

## Key Features

- **Opt-in Publishing**: Publishes only notes with `share: true` in frontmatter, automatically routing them by `type` (`post`, `page`, or `book`) and bundling only the attachments they use.
- **Single-Note & Batch Sync**: Publish the active note in one click (with a prompt to enable sharing if needed), or run a full vault diff to batch-sync updates and clean up removed files.
- **Rich Layout Blocks**: Built-in editor context menu and block inserter with native Live Preview and Reading View rendering for multi-column layouts, collapsible panels, media-with-text, galleries, card grids, bookmarks, buttons, and YouTube/Bilibili embeds.
- **Live Website Settings Sync**: Edit your site title, navigation, social links, comments, and footer inside Obsidian. Opening Website Settings automatically checks your remote repository, highlights field-level differences, and pushes updates cleanly.
- **Desktop & Mobile Ready**: Syncs directly over the GitHub REST API (no local Git required), stores tokens in Obsidian’s native SecretStorage keychain, and supports local folder export on desktop for quick testing.

---

## Quick Setup

### 1. Create Your Site Repository
Go to [post-master-template](https://github.com/weichen-ink/post-master-template), click **Use this template** to create your own repository, and connect it to Vercel, Cloudflare Pages, or GitHub Pages for automatic deployments.

### 2. Install the Plugin
Install and enable **Post Master** in Obsidian (for manual installation, place `main.js`, `manifest.json`, and `styles.css` from the latest release into `.obsidian/plugins/post-master/`).

### 3. Connect Your GitHub Repository
1. Create a GitHub Fine-grained Personal Access Token scoped to your new site repository with **Contents: Read and write** permission (add **Pull requests: Read and write** if you want one-click template update PRs).
2. In Obsidian, go to **Settings → Post Master → GitHub connection** and fill in:
   - **Repository owner** (your GitHub username)
   - **Repository name**
   - **Target branch** (default: `main`)
   - **GitHub access token**
3. Click **Test** to verify write access.

### 4. Publish Your First Note
Open any note, click the **Post Master** ribbon icon to open the hub, and select **Publish note**. The plugin will add `share: true` if needed, push the note and its attachments, and trigger your site build.

> Full documentation and layout guides are coming soon.

---

## Links

- Companion site template: [post-master-template](https://github.com/weichen-ink/post-master-template)
- Feedback & bug reports: [GitHub Issues](https://github.com/weichen-ink/post-master/issues)
- License: [MIT License](./LICENSE)
