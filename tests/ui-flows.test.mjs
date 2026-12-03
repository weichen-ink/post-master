import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockVault, loadCompiledPlugin, loadInternalTsModule, MockElement } from './helpers/mock-obsidian.mjs';

test('Website settings publish reordered links and cards without changing URL rule order', async () => {
  const { SiteConfigPage } = loadInternalTsModule('src/ui/site-config-page.ts');
  const { normalizeSiteConfig } = loadInternalTsModule('src/core/site-config.ts');
  const config = normalizeSiteConfig({
    navigation: {
      header: [
        { label: 'Home', href: '/', exact: true },
        { label: 'Books', href: '/books' },
      ],
    },
    social: [
      { id: 'github', name: 'GitHub', href: 'https://github.com/' },
      { id: 'rss', name: 'RSS', href: '/rss.xml' },
    ],
    urlReplacements: [
      { from: '/raw/', to: '/public/' },
      { from: '/public/', to: '/images/' },
    ],
    entries: [
      { title: 'About', label: 'Site', href: '/about', description: 'About me' },
      { title: 'Books', label: 'Reading', href: '/books', description: 'My bookshelf' },
    ],
  }).config;
  const target = { key: 'demo/site', mode: 'github', label: 'demo/site' };
  let published;
  const plugin = {
    app: createMockVault({}),
    locale: 'en',
    settings: { siteConfigDrafts: { [target.key]: { config, baseline: config, hasBaseline: true } } },
    saveSettings: async () => {},
    t: (key) => key,
    syncEngine: {
      getSiteConfigTarget: () => target,
      readSiteConfig: async () => ({ config: published ?? config, sha: published ? 'updated' : 'original' }),
      writeSiteConfig: async (value) => { published = value; },
    },
  };
  const content = new MockElement('div');
  const page = new SiteConfigPage(content, plugin);
  page.open();
  await new Promise(setImmediate);

  const [navList, socialList, entriesList, replacementsList] = content.querySelectorAll('.pm-settings-dynamic-list');
  const descriptions = () => content.querySelectorAll('textarea.pm-featured-card-description').map((field) => field.value);
  assert.deepEqual(descriptions(), ['About me', 'My bookshelf']);
  assert.ok(navList.classList.contains('pm-link-card-list'));
  assert.equal(navList.querySelectorAll('.pm-nav-link-row').length, 2);
  const moveButtons = (list) => list.querySelectorAll('.pm-link-move-btn');
  for (const list of [navList, socialList, entriesList]) {
    assert.deepEqual(moveButtons(list).map((button) => button.disabled), [true, false, false, true]);
  }
  moveButtons(navList)[1].onclick(); // Home down
  moveButtons(socialList)[1].onclick(); // GitHub down
  moveButtons(entriesList)[2].onclick(); // Books up
  assert.deepEqual(descriptions(), ['My bookshelf', 'About me']);
  const guideDescription = content.querySelector('textarea.pm-featured-card-description');
  guideDescription.value = 'My bookshelf\nBooks and reading notes';
  guideDescription.oninput();
  assert.equal(moveButtons(replacementsList).length, 0);
  assert.equal(replacementsList.querySelectorAll('.pm-icon-del-btn').length, 2);
  assert.equal(replacementsList.querySelector('label.pm-url-rule-source').textContent, 'siteCfgUrlReplaceFrom');
  assert.equal(replacementsList.querySelector('label.pm-url-rule-target').textContent, 'siteCfgUrlReplaceTo');
  const replacement = replacementsList.querySelectorAll('.pm-url-rule-to')[1];
  replacement.value = '/media/';
  replacement.oninput();
  const firstIconPicker = content.querySelector('.pm-social-icon-picker');
  const wechat = firstIconPicker.querySelectorAll('.pm-social-icon-option')
    .find((button) => button.textContent === 'WeChat');
  assert.match(wechat.querySelector('.pm-social-icon-glyph').style.maskImage, /^url\("data:image\/svg\+xml,/);
  wechat.onclick();
  assert.match(firstIconPicker.querySelector('summary').getAttribute('aria-label'), /WeChat$/);
  const fields = content.querySelectorAll('.pm-site-cfg-diff-chip').map((chip) => chip.textContent);
  assert.deepEqual(fields, ['siteCfgSecNav', 'siteCfgSecSocial', 'siteCfgSecEntries', 'siteCfgSecUrlReplace']);
  content.querySelector('.pm-site-cfg-actions').querySelector('button.mod-cta').onclick();
  await new Promise(setImmediate);
  assert.deepEqual(published.navigation.header, [...config.navigation.header].reverse());
  assert.deepEqual(published.social, [{ ...config.social[1], id: 'wechat' }, config.social[0]]);
  assert.deepEqual(published.entries, [
    { ...config.entries[1], description: 'My bookshelf\nBooks and reading notes' },
    config.entries[0],
  ]);
  assert.deepEqual(descriptions(), ['My bookshelf\nBooks and reading notes', 'About me']);
  assert.deepEqual(published.urlReplacements, [
    config.urlReplacements[0], { from: '/public/', to: '/media/' },
  ]);
  page.dispose();
  const reopened = new SiteConfigPage(content, plugin);
  reopened.open();
  await new Promise(setImmediate);
  assert.deepEqual(descriptions(), ['My bookshelf\nBooks and reading notes', 'About me']);
  reopened.dispose();
});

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
  let settingsCloses = 0;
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
    setting: { close: () => { settingsCloses++; } },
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
  await assert.rejects(plugin.syncEngine.writeSiteConfig({}, 'github', undefined, 'outdated-target'));
  await plugin.loadSettings();
  assert.deepEqual(
    Array.from(plugin.settings.operationLogs, ({ operation, status }) => [operation, status]),
    [['siteConfig', 'failed'], ['publishNote', 'success']],
  );

  // 4. Test SettingsTab displays cleanly in both zh and en
  const settingTab = plugin._settingTabs[0];
  settingTab.display();
  assert.ok(settingTab.containerEl.textContent.includes('GitHub'));
  const toolRows = settingTab.containerEl.querySelectorAll('.pm-settings-nav-item').slice(-2);
  assert.match(toolRows[0].textContent, /打开 Post Master 工作台/);
  assert.match(toolRows[1].textContent, /操作与调试日志/);
  toolRows[0].onclick();
  await new Promise(setImmediate);
  assert.ok(openedModals.at(-1).contentEl.querySelector('button.pm-hub-card'));
  openedModals.at(-1).close();
  toolRows[1].onkeydown({ target: toolRows[1], key: 'Enter', preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(settingsCloses, 0);
  const log = openedModals.at(-1).contentEl;
  assert.match(log.textContent, /更新网站设置.*失败.*发布笔记.*成功/);
  let copied = '';
  plugin.writeClipboardSafe = async (text) => { copied = text; return true; };
  await log.querySelectorAll('button').find((button) => button.textContent === '复制日志').onclick();
  assert.match(copied, /发布笔记 — 成功/);
  openedModals.at(-1).close();
  plugin.settings.language = 'en';
  settingTab.display();
  assert.ok(settingTab.containerEl.textContent.includes('GitHub connection'));
  assert.ok(!settingTab.containerEl.textContent.includes('Website address'));
  assert.equal(settingTab.containerEl.querySelector('.pm-settings-about-grid').children.length, 6);
  const websiteRow = settingTab.containerEl.querySelector('.pm-settings-nav-item');
  assert.ok(websiteRow);
  assert.equal(websiteRow.getAttribute('role'), 'button');
  assert.equal(websiteRow.querySelectorAll('button').length, 0);
  assert.ok(websiteRow.querySelector('.wm-settings-chevron'));
  websiteRow.onclick();
  assert.ok(settingTab.containerEl.textContent.includes('Website address'));
  assert.ok(!settingTab.containerEl.textContent.includes('Address for copied links'));
  assert.ok(settingTab.containerEl.textContent.includes('Website language'));
  settingTab.containerEl.querySelector('button.pm-settings-back').onclick();
  assert.ok(!settingTab.containerEl.textContent.includes('Website address'));
});

test('Settings tab renders unified File-Master-style sections and opens website and GitHub subpages', async () => {
  const { PluginClass } = loadCompiledPlugin({ isMobile: true, language: 'en' });

  const { vault, metadataCache } = createMockVault();
  const app = {
    vault,
    metadataCache,
    workspace: { on() {}, getActiveFile: () => null },
  };
  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.1.4' });
  await plugin.onload();
  const tab = plugin._settingTabs[0];
  tab.display();

  assert.equal(typeof tab.getSettingDefinitions, 'undefined');
  assert.ok(tab.containerEl.querySelectorAll('.pm-settings-nav-section').length >= 4);
  assert.ok(tab.containerEl.querySelector('.pm-settings-about-footer'));
  assert.ok(!tab.containerEl.textContent.includes('Local export'));

  const websiteBtn = tab.containerEl.querySelector('.pm-settings-website-entry');
  assert.ok(websiteBtn);
  tab.showWebsiteSettings();
  assert.ok(tab.containerEl.textContent.includes('Website address'));
  tab.containerEl.querySelector('button.pm-settings-back').onclick();
  assert.ok(tab.containerEl.querySelector('.pm-settings-about-footer'));

  tab.showGitHubSettings();
  assert.ok(tab.containerEl.textContent.includes('GitHub username'));
});
