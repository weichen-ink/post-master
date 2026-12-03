import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MockElement,
  createMockVault,
  loadCompiledPlugin,
  loadInternalTsModule,
} from './helpers/mock-obsidian.mjs';

test('Security: path traversal, hidden/underscore segments, and unsafe URLs are strictly blocked across GitHub & Local backends', async () => {
  const urlMod = loadInternalTsModule('src/core/url-helper.ts');
  assert.equal(
    urlMod.buildLiveNoteUrl('https://writer.github.io/garden', 'posts', 'hello', 'Hello.md'),
    'https://writer.github.io/garden/posts/hello/'
  );

  // normalizeContentBaseDir blocks traversal and backslashes
  assert.equal(urlMod.normalizeContentBaseDir('../evil'), '');
  assert.equal(urlMod.normalizeContentBaseDir('packages\\blog'), 'packages/blog/');
  assert.equal(urlMod.normalizeContentBaseDir('.github'), '');

  // classifyManagedRepoPath blocks .., ., backslashes, hidden files, and underscore segments
  assert.equal(urlMod.classifyManagedRepoPath('src/content/posts/../../package.json', ''), null);
  assert.equal(urlMod.classifyManagedRepoPath('src/content/posts/.gitkeep', ''), null);
  assert.equal(urlMod.classifyManagedRepoPath('src/content/posts/_drafts/secret.md', ''), null);
  assert.equal(urlMod.classifyManagedRepoPath('src/content/posts\\evil.md', ''), null);
  assert.deepEqual(urlMod.classifyManagedRepoPath('src/content/books/deep-work.md', ''), {
    collection: 'books',
    filename: 'deep-work.md',
    isNote: true,
  });

  // sanitizeSafeUrl blocks protocol-relative //, \\, javascript:, data:, vbscript:
  assert.equal(urlMod.sanitizeSafeUrl('//evil.example.com/payload', '#'), '#');
  assert.equal(urlMod.sanitizeSafeUrl('\\\\evil.example.com', '#'), '#');
  assert.equal(urlMod.sanitizeSafeUrl('javascript:alert(1)', '#'), '#');
  assert.equal(urlMod.sanitizeSafeUrl('data:text/html,<script>', '#'), '#');
  assert.equal(urlMod.sanitizeSafeUrl('/posts/hello', '#'), '/posts/hello');

  // sanitizeImageUrl allows Obsidian app:// & https:// while blocking // and file://
  assert.equal(urlMod.sanitizeImageUrl('app://local/Users/demo/pic.png'), 'app://local/Users/demo/pic.png');
  assert.equal(urlMod.sanitizeImageUrl('https://img.example.com/a.webp'), 'https://img.example.com/a.webp');
  assert.equal(urlMod.sanitizeImageUrl('//evil.com/x.png'), '');
  assert.equal(urlMod.sanitizeImageUrl('file:///etc/passwd'), '');

  // GitHub commitAtomicChanges rejects out-of-scope uploads too
  const ghMod = loadInternalTsModule('src/core/github-client.ts');
  const client = new ghMod.GitHubApiClient({
    owner: 'alice',
    repo: 'garden',
    branch: 'main',
    token: 'tok',
  });
  await assert.rejects(
    () =>
      client.commitAtomicChanges({
        uploads: [
          {
            repoPath: '.github/workflows/malicious.yml',
            content: 'name: pwn',
            byteLength: 9,
            displayName: 'malicious.yml',
          },
        ],
        deletes: [],
        message: 'attempt',
      }),
    /Security guard blocked upload/
  );

  // LocalTemplateBackend blocks traversal uploads
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-sec-local-'));
  const localMod = loadInternalTsModule('src/core/local-exporter.ts', { allowDesktopFs: true });
  const localBackend = new localMod.LocalTemplateBackend(tmpDir);
  await assert.rejects(
    () =>
      localBackend.applyAtomicChanges({
        uploads: [
          {
            repoPath: 'src/content/posts/../../outside.txt',
            content: 'bad',
            byteLength: 3,
            displayName: 'outside.txt',
          },
        ],
        deletes: [],
      }),
    /Security guard blocked/
  );
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('GitHub protocol: slash branch names, sync concurrency mutex, and optimistic SHA on site.config.json', async () => {
  const seenEndpoints = [];
  let putPayload = null;

  const syncMod = loadInternalTsModule('src/core/sync-engine.ts', {
    requestUrlImpl: async ({ url, method = 'GET', body }) => {
      const u = new URL(url);
      seenEndpoints.push(`${method} ${u.pathname}`);
      if (u.pathname === '/repos/alice/garden/git/ref/heads/feat/blog') {
        return { status: 200, headers: {}, json: { object: { sha: 'c1' } }, text: '' };
      }
      if (u.pathname.startsWith('/repos/alice/garden/git/commits/')) {
        return { status: 200, headers: {}, json: { tree: { sha: 't1' } }, text: '' };
      }
      if (u.pathname.startsWith('/repos/alice/garden/git/trees/')) {
        await new Promise((r) => setTimeout(r, 25));
        return { status: 200, headers: {}, json: { tree: [] }, text: '' };
      }
      if (method === 'POST' && u.pathname.endsWith('/git/blobs')) {
        return { status: 201, headers: {}, json: { sha: 'b1' }, text: '' };
      }
      if (method === 'POST' && u.pathname.endsWith('/git/trees')) {
        return { status: 201, headers: {}, json: { sha: 't2' }, text: '' };
      }
      if (method === 'POST' && u.pathname.endsWith('/git/commits')) {
        return { status: 201, headers: {}, json: { sha: 'c2' }, text: '' };
      }
      if (method === 'PATCH' && u.pathname === '/repos/alice/garden/git/refs/heads/feat/blog') {
        return { status: 200, headers: {}, json: {}, text: '' };
      }
      if (u.pathname === '/repos/alice/garden/contents/site.config.json') {
        if (method === 'GET') {
          const jsonText = JSON.stringify({
            title: 'Old Title',
            customExtraField: { keepMe: 42 },
          });
          return {
            status: 200,
            headers: {},
            json: { sha: 'sha-original-123', content: Buffer.from(jsonText, 'utf8').toString('base64') },
            text: '',
          };
        }
        if (method === 'PUT') {
          putPayload = JSON.parse(body);
          return { status: 200, headers: {}, json: { content: { sha: 'sha-new-456' } }, text: '' };
        }
      }
      return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
    },
  });

  const { vault, metadataCache } = createMockVault({
    'post.md': '---\nshare: true\n---\nHello slash branch!',
  });

  const settings = {
    githubOwner: 'alice',
    githubRepo: 'garden',
    githubBranch: 'refs/heads/feat/blog',
    contentBaseDir: '',
    githubTokenSecretId: 'tok',
    legacyTokenFallback: '',
    siteUrlOverride: 'https://garden.example.com',
    excludedFolders: '',
  };

  const secretStorage = { getSecret: () => 'ghp_tok', setSecret() {} };
  const engine = new syncMod.PostMasterSyncEngine({ vault, metadataCache, secretStorage }, () => settings);
  const file = vault.getAbstractFileByPath('post.md');

  // Trigger two concurrent publishes: second must reject cleanly via sync mutex
  const p1 = engine.publishSingleNote(file);
  const p2 = engine.publishSingleNote(file);
  await assert.rejects(() => p2, /already in progress/);
  await p1;

  assert.ok(seenEndpoints.includes('GET /repos/alice/garden/git/ref/heads/feat/blog'));
  assert.ok(seenEndpoints.includes('PATCH /repos/alice/garden/git/refs/heads/feat/blog'));

  // Verify site.config.json optimistic SHA & unknown custom field preservation
  const loaded = await engine.readSiteConfig();
  assert.equal(loaded.sha, 'sha-original-123');
  loaded.config.title = 'Updated Title';
  await engine.writeSiteConfig(loaded.config, 'github', loaded.sha);
  assert.equal(putPayload.sha, 'sha-original-123');
  const savedCfg = JSON.parse(Buffer.from(putPayload.content, 'base64').toString('utf8'));
  assert.equal(savedCfg.title, 'Updated Title');
  assert.equal(savedCfg.branding.favicon, '');
  assert.deepEqual(savedCfg.customExtraField, { keepMe: 42 });
});

test('Frontmatter & Scanner edge cases: empty fences, quotes with #, stale metadataCache non-resurrection, parens & table escapes', async () => {
  const fmMod = loadInternalTsModule('src/core/frontmatter.ts');
  const scannerMod = loadInternalTsModule('src/core/scanner.ts');
  const urlMod = loadInternalTsModule('src/core/url-helper.ts');

  // Empty frontmatter `---\n---`
  const emptyDoc = '---\n---\nHello body';
  const parsedEmpty = fmMod.parseNoteFrontmatter(emptyDoc);
  assert.equal(parsedEmpty.hasFrontmatter, true);
  const updatedEmpty = fmMod.setFrontmatterScalar(emptyDoc, 'share', true);
  assert.equal(updatedEmpty, '---\nshare: true\n---\nHello body');

  // Quoted `#` and `$&` replacement safety
  const csharpDoc = '---\ntitle: "C# Guide #1 — It\'s Fast" # inline comment\nshare: false\n---\nBody';
  const parsedCsharp = fmMod.parseNoteFrontmatter(csharpDoc);
  assert.equal(parsedCsharp.frontmatter.title, "C# Guide #1 — It's Fast");
  const dollarReplaced = fmMod.setFrontmatterScalar(csharpDoc, 'slug', 'price-$&-100');
  assert.match(dollarReplaced, /slug: price-\$&-100/);

  // Unicode NFC & punctuation-only deterministic slug parity with template
  assert.match(urlMod.filenameToSlug('？？？.md'), /^note-[0-9a-f]{8}$/);
  assert.equal(urlMod.filenameToSlug('Café Guide.md'), 'café-guide');
  assert.equal(urlMod.buildContentPath('posts', 'index', 'normal-post.md', '首页.md'), '/posts/index');
  assert.equal(urlMod.buildContentPath('posts', '首页', '首页.md', '首页.md'), '/');

  // Stale metadataCache must NOT resurrect deleted `share: true`, and scanner handles parens/table escapes
  const imgBytes = new Uint8Array([1, 2, 3]);
  const { vault, metadataCache } = createMockVault({
    'Notes/unshared-now.md': '---\ntitle: Unshared\n---\nBody',
    'Notes/sub/article.md': [
      '---',
      'share: true',
      '---',
      '| Image |',
      '| --- |',
      '| ![[table-img.png\\|300]] |',
      '![alt](my%20photo%20(1).png)',
      '![rel](../shared-rel.webp)',
      'Prose variable `src = "fake.png"` and plain text img = "not-real.png" must be ignored!',
    ].join('\n'),
    'Assets/table-img.png': imgBytes,
    'Notes/sub/my photo (1).png': imgBytes,
    'Notes/shared-rel.webp': imgBytes,
  });

  // Simulate stale Obsidian metadataCache claiming unshared-now.md still has share: true!
  metadataCache.getFileCache = (f) =>
    f.path === 'Notes/unshared-now.md' ? { frontmatter: { share: true } } : null;

  const scanner = new scannerMod.VaultScanner({ vault, metadataCache });
  const res = await scanner.scanSharedVault();
  assert.equal(res.notes.length, 1);
  assert.equal(res.notes[0].filename, 'article.md');
  assert.equal(res.warnings.filter((w) => w.type === 'missing_asset').length, 0);
  assert.deepEqual(res.assets.map((a) => a.filename).sort(), [
    'my photo (1).png',
    'shared-rel.webp',
    'table-img.png',
  ]);
});

test('Shortcodes: Source Mode check, Electron safe links, Reading View consecutive blocks, escaped attrs, and bookmark metadata parsing', async () => {
  const parserMod = loadInternalTsModule('src/directives/parser.ts');
  const rendererMod = loadInternalTsModule('src/directives/renderer.ts');
  const inserterMod = loadInternalTsModule('src/directives/inserter.ts');
  const lpMod = loadInternalTsModule('src/directives/live-preview.ts');

  // 0. Source Mode vs Live Preview check via editorLivePreviewField
  const sourceModeState = { field: () => false };
  const livePreviewState = { field: () => true };
  assert.equal(lpMod.isEditorStateInLivePreview(sourceModeState), false);
  assert.equal(lpMod.isEditorStateInLivePreview(livePreviewState), true);

  // 1. Escaped quotes & braces inside attributes + Bilibili normalization
  const attrs = parserMod.parseDirectiveAttributes('{title="Hello \\"World\\" {v2}" open}');
  assert.equal(attrs.title, 'Hello "World" {v2}');
  assert.equal(attrs.open, 'true');
  assert.equal(parserMod.extractBilibiliId('bv1EDjG6yEs8'), 'BV1EDjG6yEs8');
  assert.equal(parserMod.extractBilibiliId('https://example.com/nav123.html'), null);

  // 2. Electron root-relative link protection (`e.preventDefault()` prevents navigating Obsidian away)
  const { vault, metadataCache } = createMockVault({
    'about.md': '---\nshare: true\n---\nAbout me',
  });
  let openedLinkPath = null;
  const app = {
    vault,
    metadataCache,
    workspace: {
      openLinkText: async (linktext) => {
        openedLinkPath = linktext;
      },
    },
  };

  const btnBlock = parserMod.parseDocumentDirectives('::button{text="About" href="/about"}', {
    skipFrontmatter: false,
  })[0];
  const host = new MockElement('div');
  rendererMod.renderDirectiveBlock(btnBlock, host, {
    app,
    sourcePath: 'index.md',
    component: {},
    isLivePreview: true,
    siteUrl: 'https://garden.example.com',
    bookmarkCache: {},
  });
  const btnEl = host.querySelector('a.directive-button');
  let prevented = false;
  btnEl.onclick({
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
  });
  assert.equal(prevented, true);
  assert.equal(openedLinkPath, 'about.md');

  // 3. Reading View consecutive directives + surrounding prose in same section
  const rvMod = loadInternalTsModule('src/directives/reading-view.ts');
  const docText = [
    'Intro line before buttons',
    '::button{text="First" href="https://example.com/1"}',
    '::button{text="Second" href="https://example.com/2"}',
    'Trailing line after buttons',
  ].join('\n');

  const postProc = rvMod.createDirectivePostProcessor({
    app,
    isEnabled: () => true,
    getSiteUrl: () => 'https://garden.example.com',
    getBookmarkCache: () => ({}),
    saveBookmarkCache: () => {},
  });

  const sectionEl = new MockElement('div');
  const addedChildren = [];
  postProc(sectionEl, {
    docId: 'doc-1',
    sourcePath: 'index.md',
    frontmatter: {},
    addChild: (c) => addedChildren.push(c),
    getSectionInfo: () => ({ text: docText, lineStart: 0, lineEnd: 3 }),
  });

  assert.equal(addedChildren.length, 1);
  assert.equal(sectionEl.querySelectorAll('a.directive-button').length, 2);
  assert.match(sectionEl.textContent, /Intro line before buttons/);
  assert.match(sectionEl.textContent, /Trailing line after buttons/);

  // 4. Inserter does NOT overwrite selected text for non-wrapping types (e.g. video)
  let replacedSelection = false;
  let insertedAtEnd = '';
  const mockEd = {
    getSelection: () => 'Keep my selected paragraph!',
    replaceSelection: () => {
      replacedSelection = true;
    },
    getCursor: () => ({ line: 2, ch: 10 }),
    getLine: () => 'Keep my selected paragraph!',
    replaceRange: (str) => {
      insertedAtEnd = str;
    },
    focus() {},
  };
  inserterMod.insertSnippetIntoEditor(mockEd, '::video{youtube="dQw4w9WgXcQ"}', false);
  assert.equal(replacedSelection, false);
  assert.match(insertedAtEnd, /::video/);

  // 5. Bookmark metadata parsing preserves apostrophes and entities.
  const bmMod = loadInternalTsModule('src/directives/bookmark-cache.ts');

  const meta = bmMod.parseHtmlBookmarkMetadata(
    `<meta property="og:title" content="It's &#x1F680; &amp; Fast"><meta name="description" content='Quote "inside" single'>`,
    'https://obsidian.md'
  );
  assert.equal(meta.title, "It's 🚀 & Fast");
  assert.equal(meta.description, 'Quote "inside" single');
});

test('i18n & UI regressions: auto locale detects English host, legacy token migrates on onload, and Hub verify preserves child modal', async () => {
  // 1. Auto locale resolves 'en' for English/French host and 'zh' for Chinese host
  const i18nEn = loadInternalTsModule('src/i18n/index.ts', { language: 'en' });
  assert.equal(i18nEn.resolveActiveLocale('auto'), 'en');
  const i18nFr = loadInternalTsModule('src/i18n/index.ts', { language: 'fr-FR' });
  assert.equal(i18nFr.resolveActiveLocale('auto'), 'en');
  const i18nZh = loadInternalTsModule('src/i18n/index.ts', { language: 'zh-TW' });
  assert.equal(i18nZh.resolveActiveLocale('auto'), 'zh');

  // 2. Full plugin test: legacy token migration on onload + Hub background verify does NOT clobber open child view
  let resolveVerify;
  const verifyPromise = new Promise((r) => {
    resolveVerify = r;
  });
  const openedModals = [];

  const { PluginClass } = loadCompiledPlugin({
    language: 'en',
    onModalOpen: (m) => openedModals.push(m),
    requestUrlImpl: async ({ url }) => {
      if (url.endsWith('/repos/demo/site')) {
        await verifyPromise;
        return {
          status: 200,
          headers: { 'x-ratelimit-remaining': '4999' },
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
      return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
    },
  });

  const { vault, metadataCache } = createMockVault({});
  const secretMap = new Map();
  const app = {
    vault,
    metadataCache,
    secretStorage: {
      getSecret: (k) => secretMap.get(k) || null,
      setSecret: (k, v) => secretMap.set(k, v),
    },
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      updateOptions: () => {},
    },
  };

  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.0.0' });
  plugin._savedData = {
    githubOwner: 'demo',
    githubRepo: 'site',
    githubBranch: 'main',
    repoVerified: false,
    legacyTokenFallback: 'ghp_legacy_plaintext_123',
  };

  await plugin.onload();
  // Legacy plaintext token must be immediately migrated into SecretStorage and scrubbed from data.json!
  assert.equal(secretMap.get('post-master-github-token'), 'ghp_legacy_plaintext_123');
  assert.equal(plugin.settings.legacyTokenFallback, '');
  assert.equal(plugin._savedData.legacyTokenFallback, '');

  // Open Hub while repoVerified is false (starts background verifyGitHubConnection)
  const openHubCmd = plugin._commands.find((c) => c.id === 'open-hub');
  openHubCmd.callback();
  await new Promise((r) => setImmediate(r));
  const hubModal = openedModals[openedModals.length - 1];

  // While repoVerified is false, repo-dependent Hub cards must be disabled (greyed out)
  const hubCards = hubModal.contentEl.querySelectorAll('button.pm-hub-card');
  assert.equal(hubCards[0].disabled, true); // Publish note
  assert.equal(hubCards[1].disabled, true); // Copy link
  assert.equal(hubCards[3].disabled, true); // Batch sync
  assert.equal(hubCards[4].disabled, true); // Site stats
  assert.equal(hubCards[5].disabled, false); // Plugin settings

  // Open a child view inside navigator BEFORE background verify resolves
  await hubModal.navigator.show({
    app,
    modalEl: hubModal.modalEl,
    contentEl: hubModal.contentEl,
    onOpen() {},
    onClose() {},
    close() {},
  });
  const activeChildBefore = hubModal.navigator.child;
  assert.ok(activeChildBefore);

  // Now resolve background GitHub verification — child view MUST stay intact!
  resolveVerify();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hubModal.navigator.child, activeChildBefore);
  assert.equal(plugin.settings.repoVerified, true);
});

test('Site config keeps a local baseline, reads broken JSON with its SHA, and preserves changes made elsewhere', async () => {
  const { normalizeSiteConfig, mergeSiteConfigDraft } = loadInternalTsModule('src/core/site-config.ts');
  const malformed = {
    title: 'Garden',
    description: 123,
    navigation: { header: [null, { href: '/posts', label: 'Posts', extension: 'keep' }] },
    footer: { hosting: null, startYear: '2021', extension: { enabled: true } },
    extra: 'preserve',
  };
  const clean = normalizeSiteConfig(malformed);
  assert.equal(clean.repaired, true);
  assert.equal(clean.invalidRoot, false);
  assert.equal(typeof clean.config.description, 'string');
  assert.equal(clean.config.navigation.header.length, 1);
  assert.equal(clean.config.navigation.header[0].extension, 'keep');
  assert.deepEqual(clean.config.footer.extension, { enabled: true });
  assert.equal(clean.config.extra, 'preserve');

  const baseline = normalizeSiteConfig({ title: 'Old title', author: 'Writer', extra: 'old' }).config;
  const draft = { ...baseline, title: 'Draft title', language: 'en' };
  const current = { ...baseline, title: 'Edited remotely', extra: 'remote edit' };
  const { config, conflicts } = mergeSiteConfigDraft(baseline, draft, current, true, true);
  assert.deepEqual(conflicts, ['title']);
  assert.equal(config.title, 'Edited remotely');
  assert.equal(config.language, 'en');
  assert.equal(config.extra, 'remote edit');

  let file = { source: '{ damaged', sha: 'broken-sha' };
  let putCount = 0;
  const { PostMasterSyncEngine } = loadInternalTsModule('src/core/sync-engine.ts', {
    requestUrlImpl: async ({ method, body }) => {
      if (method === 'GET') return file ? {
        status: 200, json: { content: Buffer.from(file.source).toString('base64'), sha: file.sha },
      } : { status: 404 };
      putCount++;
      const { sha, content } = JSON.parse(body);
      if (file?.sha !== sha) return { status: 409, json: { message: 'File changed' } };
      file = { source: Buffer.from(content, 'base64').toString('utf8'), sha: 'new-sha' };
      return { status: 200, json: { content: { sha: file.sha } } };
    },
  });
  const settings = { githubOwner: 'writer', githubRepo: 'garden', githubBranch: 'main', contentBaseDir: '' };
  const engine = new PostMasterSyncEngine({ secretStorage: { getSecret: () => 'token', setSecret() {} } }, () => settings);
  const target = engine.getSiteConfigTarget();
  const broken = await engine.readSiteConfig(target.mode, baseline);
  assert.equal(broken.sha, 'broken-sha');
  assert.equal(broken.repaired, true);
  assert.equal(broken.invalidRoot, true);
  assert.equal(broken.config.extra, 'old');
  assert.equal(putCount, 0);

  file = { source: '{}', sha: 'edited-sha' };
  await assert.rejects(engine.writeSiteConfig(draft, target.mode, broken.sha, target.key), /409/);
  assert.equal(file.sha, 'edited-sha');

  file = null;
  const missing = await engine.readSiteConfig();
  assert.equal(missing.sha, null);
  file = { source: '{}', sha: 'created-sha' };
  await assert.rejects(engine.writeSiteConfig(draft, target.mode, missing.sha, target.key), /409/);
  assert.equal(file.sha, 'created-sha');

  const before = putCount;
  settings.githubRepo = 'another-garden';
  await assert.rejects(engine.writeSiteConfig(draft, target.mode, file.sha, target.key), /target changed/);
  assert.equal(putCount, before);
});

test('SiteConfigPage auto-fetches remote on open, shows live field diffs, and clears diff after updating website settings', async () => {
  const { diffSiteConfigs, normalizeSiteConfig } = loadInternalTsModule('src/core/site-config.ts');

  const base = normalizeSiteConfig({ title: 'My Blog', language: 'zh', author: 'Alice' }).config;
  const sameNormalized = normalizeSiteConfig({ title: 'My Blog', language: 'zh', author: 'Alice', authorZh: '' }).config;
  assert.deepEqual(diffSiteConfigs(base, sameNormalized), []);

  const modified = normalizeSiteConfig({
    ...base,
    title: 'New Blog',
    navigation: { header: [{ label: 'Posts', href: '/posts' }] },
    integrations: { comments: { provider: 'artalk', enabled: true, server: 'https://artalk.example.com', site: 'blog' } },
    watermark: { enabled: true, text: '@New', minWidth: 1000 },
    footer: { ...base.footer, icpBeian: '京ICP备123456号' },
  }).config;
  assert.deepEqual(diffSiteConfigs(modified, base), [
    'title',
    'navigation.header',
    'integrations.comments',
    'watermark',
    'footer',
  ]);

  let remoteJson = {
    title: 'Remote Title',
    siteUrl: 'https://remote.example.com',
    language: 'zh',
    description: 'Remote desc',
    author: 'Alice',
    authorZh: '爱丽丝',
    customKeep: 'stay',
    urlReplacements: [{ from: '/raw/', to: '/pub/' }],
  };
  let remoteSha = 'sha-remote-1';
  let getCount = 0;
  let putCount = 0;
  let commitMessage;

  const { PluginClass } = loadCompiledPlugin({
    language: 'zh',
    requestUrlImpl: async ({ url, method = 'GET', body }) => {
      if (url.includes('/contents/site.config.json')) {
        if (method === 'GET') {
          getCount++;
          return {
            status: 200,
            headers: {},
            json: {
              sha: remoteSha,
              content: Buffer.from(JSON.stringify(remoteJson), 'utf8').toString('base64'),
            },
            text: '',
          };
        }
        if (method === 'PUT') {
          putCount++;
          const parsed = JSON.parse(body);
          commitMessage = parsed.message;
          remoteJson = JSON.parse(Buffer.from(parsed.content, 'base64').toString('utf8'));
          remoteSha = `sha-remote-${putCount + 1}`;
          return { status: 200, headers: {}, json: { content: { sha: remoteSha } }, text: '' };
        }
      }
      return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
    },
  });

  const { vault, metadataCache } = createMockVault({});
  const secretMap = new Map([['post-master-github-token', 'ghp_valid']]);
  const app = {
    vault,
    metadataCache,
    secretStorage: {
      getSecret: (k) => secretMap.get(k) || null,
      setSecret: (k, v) => secretMap.set(k, v),
    },
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      updateOptions: () => {},
    },
  };

  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.0.0' });
  const localDraftCfg = normalizeSiteConfig({ ...remoteJson, title: 'Local Draft Title' }).config;
  const oldBaseline = normalizeSiteConfig(remoteJson).config;
  plugin._savedData = {
    githubOwner: 'demo',
    githubRepo: 'site',
    githubBranch: 'main',
    repoVerified: true,
  };

  await plugin.onload();
  const targetKey = plugin.syncEngine.getSiteConfigTarget().key;
  plugin.settings.siteConfigDrafts = {
    [targetKey]: {
      config: localDraftCfg,
      baseline: oldBaseline,
      hasBaseline: true,
    },
  };
  const settingTab = plugin._settingTabs[0];
  settingTab.display();

  // Open Website Settings — must auto-fetch remote even though a local draft exists!
  settingTab.containerEl.querySelector('.pm-settings-nav-item').onclick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(getCount, 1);

  const toolbar = settingTab.containerEl.querySelector('.pm-settings-site-toolbar');
  assert.ok(toolbar.classList.contains('is-dirty'));
  const chips = settingTab.containerEl.querySelectorAll('.pm-site-cfg-diff-chip').map((el) => el.textContent);
  assert.deepEqual(chips, ['网站名称']);

  const actions = settingTab.containerEl.querySelector('.pm-site-cfg-actions').querySelectorAll('button');
  assert.equal(actions[0].textContent, '重新校对');
  assert.equal(actions[1].textContent, '还原为远程配置');
  assert.equal(actions[2].textContent, '更新网站设置');
  assert.equal(actions[2].disabled, false);

  // Edit another field live -> diff chips immediately reflect both fields
  const urlInput = settingTab.containerEl
    .querySelectorAll('input')
    .find((el) => el.getAttribute('aria-label') === '网站地址');
  urlInput.value = 'https://new.example.com';
  urlInput.oninput();
  const updatedChips = settingTab.containerEl.querySelectorAll('.pm-site-cfg-diff-chip').map((el) => el.textContent);
  assert.deepEqual(updatedChips, ['网站名称', '网站地址']);

  // Click "更新网站设置" -> pushes to GitHub, preserves customKeep, clears diff chips, marks synced
  await actions[2].onclick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(putCount, 1);
  assert.equal(remoteJson.title, 'Local Draft Title');
  assert.equal(remoteJson.siteUrl, 'https://new.example.com');
  assert.equal(remoteJson.customKeep, 'stay');

  const syncedToolbar = settingTab.containerEl.querySelector('.pm-settings-site-toolbar');
  assert.ok(syncedToolbar.classList.contains('is-synced'));
  assert.equal(settingTab.containerEl.querySelectorAll('.pm-site-cfg-diff-chip').length, 0);
  const syncedActions = settingTab.containerEl.querySelector('.pm-site-cfg-actions').querySelectorAll('button');
  assert.equal(syncedActions[0].textContent, '重新校对');
  assert.ok(syncedActions[1].classList.contains('pm-hidden'));
  assert.equal(syncedActions[2].disabled, true);

  const replacementToggle = () => {
    const row = settingTab.containerEl.querySelectorAll('.setting-item')
      .find((el) => el.querySelector('.setting-item-name')?.textContent.includes('启用网址替换'));
    return row.querySelector('input');
  };
  const toggle = replacementToggle();
  toggle.checked = false;
  toggle.onchange();
  const buttons = settingTab.containerEl.querySelectorAll('button');
  assert.ok(buttons.every((el) => !['仅上传配置', '手动触发构建'].includes(el.textContent)));
  assert.equal(syncedActions[2].disabled, false);
  syncedActions[2].onclick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(putCount, 2);
  assert.equal(commitMessage, 'chore(config): update site.config.json via Post Master');
  assert.deepEqual(remoteJson.urlReplacements, []);
  assert.deepEqual(remoteJson.disabledUrlReplacements, [{ from: '/raw/', to: '/pub/' }]);

  settingTab.display();
  settingTab.containerEl.querySelector('.pm-settings-nav-item').onclick();
  await new Promise((r) => setTimeout(r, 20));
  const reopened = replacementToggle();
  assert.equal(reopened.checked, false);
  reopened.checked = true;
  reopened.onchange();
  const originalUrlField = settingTab.containerEl.querySelector('label.pm-url-rule-source');
  assert.equal(originalUrlField.querySelector('.pm-form-label').textContent, '原网址片段');
  assert.equal(originalUrlField.querySelector('input').value, '/raw/');
});

test('Hub button state matrix: unconfigured, local-no-path, local-ready (overrides offline GitHub), and copy-link gating', async () => {
  const openedModals = [];
  const { PluginClass } = loadCompiledPlugin({
    isMobile: false,
    allowDesktopFs: true,
    language: 'zh',
    onModalOpen: (m) => openedModals.push(m),
    requestUrlImpl: async () => ({ status: 500, headers: {}, json: { message: 'offline' }, text: '' }),
  });

  const { vault, metadataCache } = createMockVault({
    'note.md': '# Hello',
  });
  const activeFile = vault.getAbstractFileByPath('note.md');
  const mockEditor = {
    getSelection: () => '',
    replaceSelection() {},
    getCursor: () => ({ line: 0, ch: 0 }),
    getLine: () => '',
    replaceRange() {},
    focus() {},
  };
  const app = {
    vault,
    metadataCache,
    secretStorage: { getSecret: () => 'ghp_tok', setSecret() {} },
    workspace: {
      activeEditor: { editor: mockEditor },
      getActiveFile: () => activeFile,
      on: () => ({}),
      updateOptions: () => {},
    },
  };

  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.0.2' });
  await plugin.onload();
  const openHub = async () => {
    plugin._commands.find((c) => c.id === 'open-hub').callback();
    await new Promise((r) => setImmediate(r));
    const modal = openedModals[openedModals.length - 1];
    const cards = modal.contentEl.querySelectorAll('button.pm-hub-card');
    const status = modal.modalEl.querySelector('.pm-hub-status')?.textContent || '';
    return { modal, cards, status };
  };

  // 1. Local export toggled ON without path -> warns missing folder, target cards disabled, insert & settings enabled
  plugin.settings.enableLocalExport = true;
  plugin.settings.localTemplatePath = '';
  const s1 = await openHub();
  assert.match(s1.status, /本地导出未设置目录/);
  assert.deepEqual(s1.cards.map((c) => c.disabled), [true, true, false, true, true, false]);

  // 2. Local export ON with path (even when GitHub is configured & offline!) -> local mode active!
  // Publish, Insert, Batch Sync, Site Stats, Settings enabled; Copy Link disabled until siteUrlOverride is set
  plugin.settings.githubOwner = 'demo';
  plugin.settings.githubRepo = 'site';
  plugin.settings.repoVerified = false;
  plugin.settings.localTemplatePath = '/tmp/post-master-template';
  plugin.settings.siteUrlOverride = '';
  const s2 = await openHub();
  assert.match(s2.status, /本地导出/);
  assert.deepEqual(s2.cards.map((c) => c.disabled), [false, true, false, false, false, false]);

  // 3. Local export ON with path + siteUrlOverride set -> Copy Link unlocks too!
  plugin.settings.siteUrlOverride = 'https://preview.example.com';
  const s3 = await openHub();
  assert.deepEqual(s3.cards.map((c) => c.disabled), [false, false, false, false, false, false]);
});

test('BatchSyncModal native hover preview: registers hover-link source and triggers hover-link with pm-note-hover z-index class', async () => {
  const { vault, metadataCache } = createMockVault({
    'Posts/hello.md': '---\nshare: true\ntitle: Hello\n---\nBody',
  });
  const openedModals = [];
  const hoverCalls = [];
  const { PluginClass } = loadCompiledPlugin({
    language: 'zh',
    onModalOpen: (m) => openedModals.push(m),
  });

  const app = {
    vault,
    metadataCache,
    secretStorage: { getSecret: () => '', setSecret() {} },
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      updateOptions: () => {},
      trigger: (name, data) => {
        if (name === 'hover-link') hoverCalls.push(data);
      },
    },
  };

  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.0.3' });
  await plugin.onload();
  assert.deepEqual(plugin._hoverLinkSources, [
    { id: 'post-master', info: { display: 'Post Master', defaultMod: false } },
  ]);

  plugin.syncEngine.buildBatchSyncPlan = async () => ({
    mode: 'local',
    scanCounts: { posts: 1, pages: 0, books: 0, assets: 0 },
    unchangedCount: 0,
    warnings: [],
    toDelete: [
      {
        action: 'delete',
        itemKind: 'note',
        collection: 'posts',
        repoPath: 'src/content/posts/old.md',
        displayName: 'old.md',
        deleteReason: 'unpublished-note',
      },
    ],
    toUpdate: [],
    toAdd: [
      {
        action: 'add',
        itemKind: 'note',
        collection: 'posts',
        repoPath: 'src/content/posts/hello.md',
        displayName: 'hello.md',
        sourceNote: {
          vaultPath: 'Posts/hello.md',
          filename: 'hello.md',
          collection: 'posts',
          repoPath: 'src/content/posts/hello.md',
          content: '',
          sha: 'abc',
        },
      },
    ],
  });

  plugin._commands.find((c) => c.id === 'batch-sync-notes').callback();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  const modal = openedModals[openedModals.length - 1];
  const rows = modal.contentEl.querySelectorAll('.pm-list-item');
  assert.equal(rows.length, 2);
  // First row is delete (no local vaultPath -> not hoverable); second row is add (hoverable)
  assert.equal(rows[0].classList.contains('pm-list-item-hoverable'), false);
  assert.equal(rows[1].classList.contains('pm-list-item-hoverable'), true);

  rows[1].dispatchEvent('mouseenter', { type: 'mouseenter' });
  assert.equal(hoverCalls.length, 1);
  assert.equal(hoverCalls[0].source, 'post-master');
  assert.equal(hoverCalls[0].linktext, 'Posts/hello.md');
  assert.equal(hoverCalls[0].sourcePath, '');

  const fakeHoverEl = new MockElement('div');
  hoverCalls[0].hoverParent.hoverPopover = { hoverEl: fakeHoverEl };
  assert.equal(fakeHoverEl.classList.contains('pm-note-hover'), true);
});

test('SiteConfigPage never auto-overwrites local config on open or after switching repositories', async () => {
  const { normalizeSiteConfig } = loadInternalTsModule('src/core/site-config.ts');
  const remoteByRepo = {
    'demo/repo-a': { title: 'Repo A Remote', siteUrl: 'https://a.example.com', language: 'zh' },
    'demo/repo-b': { title: 'Repo B Default Template', siteUrl: 'https://b.example.com', language: 'en' },
  };
  const { PluginClass } = loadCompiledPlugin({
    language: 'zh',
    requestUrlImpl: async ({ url, method = 'GET' }) => {
      if (url.includes('/contents/site.config.json') && method === 'GET') {
        const key = url.includes('repo-b') ? 'demo/repo-b' : 'demo/repo-a';
        return {
          status: 200,
          headers: {},
          json: {
            sha: `sha-${key}`,
            content: Buffer.from(JSON.stringify(remoteByRepo[key]), 'utf8').toString('base64'),
          },
          text: '',
        };
      }
      return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
    },
  });

  const { vault, metadataCache } = createMockVault({});
  const app = {
    vault,
    metadataCache,
    secretStorage: { getSecret: () => 'ghp_valid', setSecret() {} },
    workspace: { getActiveFile: () => null, on: () => ({}), updateOptions: () => {} },
  };

  const plugin = new PluginClass(app, { id: 'post-master', name: 'Post Master', version: '1.0.3' });
  plugin._savedData = {
    githubOwner: 'demo',
    githubRepo: 'repo-a',
    githubBranch: 'main',
    repoVerified: true,
  };
  await plugin.onload();

  // Case 1: Fresh default local config must NOT be auto-overwritten by remote on open
  const settingTab = plugin._settingTabs[0];
  settingTab.display();
  settingTab.containerEl.querySelector('.pm-settings-nav-item').onclick();
  await new Promise((r) => setTimeout(r, 20));
  const titleInput1 = settingTab.containerEl.querySelector('input');
  assert.notEqual(titleInput1.value, 'Repo A Remote');

  // Case 2: User has saved settings on repo-a, then switches to repo-b -> must carry over repo-a settings, NOT overwrite with repo-b!
  const repoAKey = plugin.syncEngine.getSiteConfigTarget().key;
  const savedMyConfig = normalizeSiteConfig({ title: 'My Saved Garden', siteUrl: 'https://my.site' }).config;
  plugin.settings.siteConfigDrafts = {
    [repoAKey]: {
      config: savedMyConfig,
      baseline: savedMyConfig,
      hasBaseline: true,
    },
  };
  plugin.settings.githubRepo = 'repo-b';
  settingTab.display();
  settingTab.containerEl.querySelector('.pm-settings-nav-item').onclick();
  await new Promise((r) => setTimeout(r, 20));

  const titleInput2 = settingTab.containerEl.querySelector('input');
  assert.equal(titleInput2.value, 'My Saved Garden');
  const toolbar2 = settingTab.containerEl.querySelector('.pm-settings-site-toolbar');
  assert.equal(toolbar2.classList.contains('is-dirty'), true);
});
