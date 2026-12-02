import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockVault, loadCompiledPlugin } from './helpers/mock-obsidian.mjs';

test('Compiled main.js loads on Mobile (zero Node fs/path requires), navigates Hub -> Stats/Settings, and handles Share prompt', async () => {
  const openedModals = [];
  const { PluginClass, Menu, notices } = loadCompiledPlugin({
    isMobile: true,
    allowDesktopFs: false,
    language: 'zh',
    onModalOpen: (m) => openedModals.push(m),
    requestUrlImpl: async ({ url, method = 'GET' }) => {
      if (url.endsWith('/repos/demo/site') && method === 'GET') {
        return {
          status: 200,
          headers: { 'x-ratelimit-remaining': '4888' },
          json: { default_branch: 'main', permissions: { push: true } },
          text: '',
        };
      }
      if (url.endsWith('/git/ref/heads/main')) {
        return { status: 200, headers: {}, json: { object: { sha: 'c1' } }, text: '' };
      }
      if (url.includes('/git/commits/')) {
        return { status: 200, headers: {}, json: { tree: { sha: 't1' } }, text: '' };
      }
      if (url.includes('/git/trees/')) {
        return { status: 200, headers: {}, json: { tree: [] }, text: '' };
      }
      if (method === 'POST' && url.endsWith('/git/blobs')) {
        return { status: 201, headers: {}, json: { sha: 'b1' }, text: '' };
      }
      if (method === 'POST' && url.endsWith('/git/trees')) {
        return { status: 201, headers: {}, json: { sha: 't2' }, text: '' };
      }
      if (method === 'POST' && url.endsWith('/git/commits')) {
        return { status: 201, headers: {}, json: { sha: 'c2' }, text: '' };
      }
      if (method === 'PATCH' && url.endsWith('/git/refs/heads/main')) {
        return { status: 200, headers: {}, json: {}, text: '' };
      }
      if (url.includes('/contents/site.config.json')) {
        return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
      }
      return { status: 200, headers: {}, json: {}, text: '' };
    },
  });

  const { vault, metadataCache } = createMockVault({
    'draft.md': '# My New Post\nHello world!',
  });
  const activeFile = vault.getAbstractFileByPath('draft.md');

  const workspaceListeners = new Map();
  const mockEditor = {
    _text: 'Selected line',
    getSelection() { return this._text; },
    replaceSelection(rep) { this._text = rep; },
    getCursor() { return { line: 0, ch: 0 }; },
    getLine() { return ''; },
    replaceRange(rep) { this._text += rep; },
    focus() {},
  };

  const secretMap = new Map([['post-master-github-token', 'ghp_valid']]);
  const app = {
    vault,
    metadataCache,
    secretStorage: {
      getSecret: (k) => secretMap.get(k) || null,
      setSecret: (k, v) => secretMap.set(k, v),
    },
    workspace: {
      activeEditor: { editor: mockEditor },
      getActiveFile: () => activeFile,
      on: (event, cb) => {
        workspaceListeners.set(event, cb);
        return { event, cb };
      },
      updateOptions: () => {},
    },
  };

  const plugin = new PluginClass(app, {
    id: 'post-master',
    name: 'Post Master',
    version: '1.1.0',
  });
  plugin._savedData = {
    githubOwner: 'demo',
    githubRepo: 'site',
    githubBranch: 'main',
    repoVerified: true,
    siteUrlOverride: 'https://demo.example.com',
  };

  await plugin.onload();
  assert.equal(plugin._commands.length, 15);
  assert.equal(plugin._settingTabs.length, 1);

  // 1. Test Editor Right-Click Context Menu opens InsertDirectiveModal directly (no submenu)
  const editorMenu = new Menu();
  workspaceListeners.get('editor-menu')(editorMenu, mockEditor);
  assert.ok(editorMenu.items.length >= 2);
  const insertRootItem = editorMenu.items[0];
  assert.equal(insertRootItem.submenu, null);
  insertRootItem.clickHandler();
  await new Promise((r) => setImmediate(r));
  const insertModal = openedModals[openedModals.length - 1];
  assert.ok(insertModal);
  const insertCta = insertModal.contentEl.querySelector('button.mod-cta');
  assert.ok(insertCta);
  insertCta.onclick();
  assert.match(mockEditor._text, /::::columns\{cols=2\}/);

  // 2. Test Hub Modal single-shell navigation to SiteStatsModal and back
  const openHubCmd = plugin._commands.find((c) => c.id === 'open-hub');
  openHubCmd.callback();
  await new Promise((r) => setImmediate(r));
  const hubModal = openedModals[openedModals.length - 1];
  assert.ok(hubModal);

  const hubCards = hubModal.contentEl.querySelectorAll('button.pm-hub-card');
  assert.equal(hubCards.length, 6);
  assert.equal(hubModal.modalEl.querySelector('.pm-hub-version')?.textContent, 'v1.1.0');
  assert.ok(!hubModal.contentEl.textContent.includes('网站设置'));

  // Open SiteStatsModal inside HubNavigator (5th card: actSiteStats)
  await hubCards[4].onclick({ preventDefault() {}, stopPropagation() {} });
  assert.ok(hubModal.navigator.child);
  assert.ok(!hubModal.navigator.child.contentEl.textContent.includes('❌'));
  assert.ok(hubModal.navigator.child.contentEl.textContent.includes('远程仓库概况'));
  // Align with File Master: no back button in top-left heading of child pages
  assert.equal(hubModal.modalEl.querySelectorAll('.pm-module-back-btn').length, 0);
  hubModal.navigator.back();
  assert.equal(hubModal.navigator.child, null);

  // 3. Test publishing an unshared note triggers ConfirmEnableShareModal -> adds share: true & publishes
  await plugin.publishNoteWithSharePrompt(activeFile);
  await new Promise((r) => setImmediate(r));
  const confirmModal = openedModals[openedModals.length - 1];
  const ctaBtn = confirmModal.contentEl.querySelector('button.mod-cta');
  await ctaBtn.onclick();

  const updatedRaw = await vault.read(activeFile);
  assert.match(updatedRaw, /share: true/);
  assert.ok(notices.some((n) => n.includes('draft.md')));

  // 4. Test SettingsTab displays cleanly in both zh and en
  const settingTab = plugin._settingTabs[0];
  settingTab.display();
  assert.ok(settingTab.containerEl.textContent.includes('GitHub'));
  plugin.settings.language = 'en';
  settingTab.display();
  assert.ok(settingTab.containerEl.textContent.includes('GitHub connection'));
  assert.ok(!settingTab.containerEl.textContent.includes('Address for copied links'));
  assert.equal(settingTab.containerEl.querySelector('.pm-settings-about-grid').children.length, 6);
  const websiteRow = settingTab.containerEl.querySelector('.pm-settings-nav-item');
  assert.ok(websiteRow);
  const websiteEntry = settingTab.containerEl.querySelector('button.pm-settings-site-entry');
  assert.equal(websiteEntry.getAttribute('aria-label'), 'Website settings');
  websiteRow.onclick();
  assert.ok(settingTab.containerEl.textContent.includes('Address for copied links'));
  assert.ok(settingTab.containerEl.textContent.includes('Website language'));
  settingTab.containerEl.querySelector('button.pm-settings-back').onclick();
  assert.ok(!settingTab.containerEl.textContent.includes('Address for copied links'));
});

test('Searchable settings render the existing controls and open the website subpage', async () => {
  const { PluginClass, obsidianModule } = loadCompiledPlugin({ isMobile: true, language: 'en' });
  obsidianModule.SettingPage = class {
    containerEl = new obsidianModule.PluginSettingTab().containerEl;
  };

  const { vault, metadataCache } = createMockVault();
  const app = {
    vault,
    metadataCache,
    workspace: { on() {}, getActiveFile: () => null },
  };
  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.1.0' });
  await plugin.onload();
  const tab = plugin._settingTabs[0];
  const groups = tab.getSettingDefinitions();
  assert.ok(groups.every((group) => group.type === 'group' && group.heading));
  assert.ok(!groups.some((group) => group.id === 'local'));

  const publishing = groups.find((group) => group.id === 'publishing');
  const copy = publishing.items.find((item) => item.id === 'setAutoCopyName');
  const row = new obsidianModule.Setting(tab.containerEl).setName(copy.name).setDesc(copy.desc);
  copy.render(row);
  const input = row.controlEl.querySelector('input');
  assert.equal(input.checked, true);
  input.checked = false;
  await input.onchange();
  assert.equal(plugin._savedData.autoCopyUrlOnPublish, false);

  const website = groups.find((group) => group.id === 'website').items[0];
  assert.equal(website.name, 'Website settings');
  const page = website.page();
  page.display();
  assert.ok(page.containerEl.textContent.includes('Address for copied links'));
  page.hide();

  let openedPath;
  app.setting = {
    openPagePath(tabId, path) { openedPath = [tabId, ...path]; },
  };
  tab.showWebsiteSettings();
  assert.deepEqual(openedPath, ['post-master', website.id]);
});
