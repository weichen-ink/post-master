import { demoCover, findSiteTemplate } from './paths.mjs';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createMockVault, loadCompiledPlugin, loadInternalTsModule } from '../tests/helpers/mock-obsidian.mjs';
import { createSiteBuilder } from './build-site.mjs';
import { archivePath, archivedNote, articlePath, demoSettings, seedVault, token } from './fixtures.mjs';
import { createRemote } from './remote.mjs';

const buildSite = process.argv.includes('--build');
const template = buildSite ? findSiteTemplate() : null;
const basePath = process.argv.includes('--pages') ? '/garden' : '';
const { computeGitBlobSha1 } = loadInternalTsModule('src/core/hash.ts');
const { DEFAULT_SITE_CONFIG } = loadInternalTsModule('src/constants.ts');
const siteUrl = 'http://127.0.0.1:4177';
const siteConfig = buildSite
  ? JSON.parse(await readFile(join(template, 'site.config.json'), 'utf8'))
  : { ...DEFAULT_SITE_CONFIG, footer: { ...DEFAULT_SITE_CONFIG.footer, copyrightHolder: 'Weichen' } };
const cover = await readFile(demoCover);
const builder = buildSite ? createSiteBuilder(template, siteUrl, { basePath }) : null;
const remote = createRemote(siteConfig, (sha, snapshot) => builder?.enqueue(sha, snapshot));
const { vault, metadataCache } = createMockVault({ ...seedVault(), 'Demo/demo-cover.png': cover });
const { PluginClass } = loadCompiledPlugin({
  requestUrlImpl: async ({ url, method, body, headers }) => {
    try {
      return {
        status: 200,
        headers: {},
        json: remote.request(method, new URL(url), body ? JSON.parse(body) : undefined, headers.Authorization),
      };
    } catch (error) {
      return { status: error.status ?? 500, headers: {}, json: { message: error.message } };
    }
  },
});
const active = vault.getAbstractFileByPath('Demo/First post.md');
const secretStorage = { getSecret: () => token, setSecret() {} };
const plugin = new PluginClass({ vault, metadataCache, secretStorage, workspace: { on() {}, getActiveFile: () => active } });
plugin.loadData = async () => demoSettings(siteUrl + basePath, computeGitBlobSha1(archivedNote));
const renderedPath = (route) => join(builder.output, basePath ? `${route}/index.html` : `${route}.html`);

try {
  await plugin.onload();
  const engine = plugin.syncEngine;
  assert.equal((await engine.verifyGitHubConnection()).ok, true);
  assert.equal((await engine.publishSingleNote(active)).added, 2);
  assert.equal((await engine.publishSingleNote(active)).added, 0);
  assert.deepEqual(remote.status().files.filter((path) => path.startsWith('src/content/')).sort(),
    [archivePath, articlePath, 'src/content/posts/demo-cover.png'].sort());

  if (builder) {
    await builder.wait();
    assert.equal(builder.builds[0].status, 'success', builder.builds[0].log);
    const firstPost = await readFile(renderedPath('posts/demo-first-post'), 'utf8');
    assert.match(firstPost, /First Demo Post/);
    assert.match(firstPost, /class=site-footer__author[^>]*>微尘<\/a>/);
    assert.match(firstPost, /<html lang="?zh-CN/);
    assert.ok(await stat(renderedPath('posts/demo-archived')));
  }

  await vault.modify(active, `${await vault.read(active)}
An update from the smoke test.
`);
  const before = await engine.buildBatchSyncPlan({});
  assert.deepEqual(before.toDelete.map(({ repoPath }) => repoPath), [archivePath]);
  assert.equal(before.toAdd.length, 2);
  assert.deepEqual(before.toUpdate.map(({ repoPath }) => repoPath), [articlePath]);
  const batch = await engine.executeBatchSync(before, { includeDeletes: true });
  assert.equal(batch.added, 2);
  assert.equal(batch.updated, 1);
  assert.equal(batch.deleted, 1);
  assert.ok(!remote.status().files.includes(archivePath));

  const after = await engine.buildBatchSyncPlan({});
  assert.equal(after.toAdd.length + after.toUpdate.length + after.toDelete.length, 0);
  assert.deepEqual(after.remoteCounts, { posts: 1, pages: 1, books: 1, assets: 1, totalManaged: 4 });

  const edit = await engine.readSiteConfig();
  edit.config.language = 'en';
  const siteLogo = engine.prepareSiteAsset('logo', new Uint8Array(cover), 'png');
  edit.config.branding.logo = '/' + siteLogo.path;
  const beforeSiteConfig = remote.status().commits.length;
  await engine.writeSiteConfig(edit.config, edit.mode, edit.sha, engine.getSiteConfigTarget().key, [siteLogo]);
  assert.equal(remote.status().commits.length, beforeSiteConfig + 1);
  assert.ok(remote.status().files.includes(siteLogo.path));
  assert.equal((await engine.readSiteConfig()).config.language, 'en');
  assert.equal((await engine.readSiteConfig()).config.footer.copyrightHolder, 'Weichen');

  if (builder) {
    await builder.wait();
    assert.equal(builder.builds.length, 3);
    for (const run of builder.builds) assert.equal(run.status, 'success', run.log);
    assert.equal(builder.builds[0].sha, remote.head);
    const index = await readFile(join(builder.output, 'index.html'), 'utf8');
    assert.match(index, /<html lang="?en/);
    assert.match(index, /©\s*20\d{2}/);
    assert.match(index, /class=site-footer__author[^>]*>Weichen<\/a>/);
    const posts = await readFile(renderedPath('posts'), 'utf8');
    assert.match(posts, /All posts/);
    if (basePath) {
      assert.match(index, /href=["']?\/garden\/favicon\.svg/);
      assert.match(posts, /href=["']?\/garden\/posts\/demo-first-post/);
      const rss = await readFile(join(builder.output, 'rss.xml'), 'utf8');
      assert.match(rss, /http:\/\/127\.0\.0\.1:4177\/garden\/posts\/demo-first-post/);
      assert.ok(await stat(join(builder.output, 'pagefind/pagefind.js')));
    }
    const updatedPost = await readFile(renderedPath('posts/demo-first-post'), 'utf8');
    assert.match(updatedPost, /An update from the smoke test/);
    await assert.rejects(stat(renderedPath('posts/demo-archived')), { code: 'ENOENT' });
  }
  const target = engine.createGitHubClient();
  const available = await plugin.templateUpdater.check(target, true);
  assert.equal(available.kind, 'available');
  assert.equal(available.installed, '1.0.0');
  assert.equal(available.latest.version, '1.1.0');
  const originalHead = remote.head;
  const preview = await plugin.templateUpdater.preview(target, available.latest);
  assert.equal(preview.kind, 'preview');
  assert.equal(remote.status().pulls.length, 0);
  const prUrl = await plugin.templateUpdater.update(target, preview);
  assert.match(prUrl, /\/pull\/1$/);
  assert.deepEqual(await plugin.templateUpdater.preview(target, available.latest), { kind: 'pending', prUrl });
  assert.equal(remote.head, originalHead);
  assert.equal(remote.status().pulls.length, 1);
  assert.equal((await plugin.templateUpdater.check(target, true)).prUrl, prUrl);
  console.log(JSON.stringify({
    published: 2, batchAdded: batch.added, updated: batch.updated, deleted: batch.deleted, remote: after.remoteCounts,
    templatePullRequest: prUrl, siteLanguages: ['zh', 'en'], astroBuilds: builder?.builds.length ?? 0,
  }));
} finally {
  plugin.onunload();
  await builder?.close();
}
