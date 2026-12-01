import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMockVault, loadInternalTsModule } from './helpers/mock-obsidian.mjs';

const hashMod = loadInternalTsModule('src/core/hash.ts');

function createMockGitHubServer(initialFiles = {}) {
  let commitCounter = 1;
  let treeCounter = 1;
  let blobCounter = 1;

  // current state of repo path -> { sha, contentBytes }
  const repoFiles = new Map();
  for (const [p, val] of Object.entries(initialFiles)) {
    const bytes = typeof val === 'string' ? Buffer.from(val, 'utf8') : Buffer.from(val);
    repoFiles.set(p, {
      sha: hashMod.computeGitBlobSha1(new Uint8Array(bytes)),
      bytes,
    });
  }

  const blobStore = new Map();
  const commits = [];

  const requestUrlImpl = async ({ url, method = 'GET', body }) => {
    const parsed = new URL(url);
    const pathname = parsed.pathname;
    const payload = body ? JSON.parse(body) : null;

    if (method === 'GET' && pathname === '/repos/alice/garden') {
      return {
        status: 200,
        headers: { 'x-ratelimit-remaining': '4999' },
        json: { default_branch: 'main', permissions: { push: true } },
        text: '',
      };
    }

    if (method === 'GET' && pathname === '/repos/alice/garden/git/ref/heads/main') {
      return {
        status: 200,
        headers: {},
        json: { object: { sha: `commit-${commitCounter}` } },
        text: '',
      };
    }

    if (method === 'GET' && pathname.startsWith('/repos/alice/garden/git/commits/')) {
      return {
        status: 200,
        headers: {},
        json: { tree: { sha: `tree-${treeCounter}` } },
        text: '',
      };
    }

    if (method === 'GET' && pathname.startsWith('/repos/alice/garden/git/trees/')) {
      const tree = [];
      for (const [p, info] of repoFiles.entries()) {
        tree.push({
          path: p,
          type: 'blob',
          mode: '100644',
          sha: info.sha,
          size: info.bytes.byteLength,
        });
      }
      return { status: 200, headers: {}, json: { tree }, text: '' };
    }

    if (method === 'POST' && pathname === '/repos/alice/garden/git/blobs') {
      const rawBytes =
        payload.encoding === 'base64'
          ? Buffer.from(payload.content, 'base64')
          : Buffer.from(payload.content, 'utf8');
      const sha = hashMod.computeGitBlobSha1(new Uint8Array(rawBytes));
      blobCounter++;
      blobStore.set(sha, rawBytes);
      return { status: 201, headers: {}, json: { sha }, text: '' };
    }

    if (method === 'POST' && pathname === '/repos/alice/garden/git/trees') {
      treeCounter++;
      for (const entry of payload.tree) {
        if (entry.sha === null) {
          repoFiles.delete(entry.path);
        } else {
          const bytes = blobStore.get(entry.sha) || Buffer.from('');
          repoFiles.set(entry.path, { sha: entry.sha, bytes });
        }
      }
      return { status: 201, headers: {}, json: { sha: `tree-${treeCounter}` }, text: '' };
    }

    if (method === 'POST' && pathname === '/repos/alice/garden/git/commits') {
      commitCounter++;
      const sha = `commit-${commitCounter}`;
      commits.push({ sha, message: payload.message, parents: payload.parents });
      return { status: 201, headers: {}, json: { sha }, text: '' };
    }

    if (method === 'PATCH' && pathname === '/repos/alice/garden/git/refs/heads/main') {
      return { status: 200, headers: {}, json: { object: { sha: payload.sha } }, text: '' };
    }

    if (pathname.startsWith('/repos/alice/garden/contents/')) {
      const filePath = decodeURIComponent(
        pathname.slice('/repos/alice/garden/contents/'.length)
      );
      if (method === 'GET') {
        const existing = repoFiles.get(filePath);
        if (!existing) {
          return { status: 404, headers: {}, json: { message: 'Not Found' }, text: '' };
        }
        return {
          status: 200,
          headers: {},
          json: {
            sha: existing.sha,
            content: existing.bytes.toString('base64'),
          },
          text: '',
        };
      }
      if (method === 'PUT') {
        const bytes = Buffer.from(payload.content, 'base64');
        const sha = hashMod.computeGitBlobSha1(new Uint8Array(bytes));
        repoFiles.set(filePath, { sha, bytes });
        commits.push({ sha: `cfg-${commits.length + 1}`, message: payload.message });
        return { status: 200, headers: {}, json: { content: { sha } }, text: '' };
      }
    }

    return { status: 404, headers: {}, json: { message: `Unhandled ${method} ${pathname}` }, text: '' };
  };

  return { requestUrlImpl, repoFiles, commits, advanceHead: () => { commitCounter++; }, getBlobUploadCount: () => blobCounter - 1 };
}

function ownershipScope(excluded = []) {
  return `${JSON.stringify(['github', 'alice', 'garden', 'main', ''])}:${JSON.stringify(excluded)}`;
}

test('SecretStorage isolates token from settings, and BatchSync performs atomic add/update/delete while protecting non-content files', async () => {
  const unchangedImg = new Uint8Array([10, 20, 30]);
  const gh = createMockGitHubServer({
    'package.json': '{"name":"post-master-template"}',
    'src/site.config.ts': 'export const x = 1;',
    'src/content/posts/.gitkeep': '',
    'src/content/posts/_draft_system.md': 'system file',
    'src/content/posts/unchanged.md': '---\nshare: true\n---\nSame text\n![[keep.png]]',
    'src/content/posts/keep.png': unchangedImg,
    'src/content/posts/to-update.md': '---\nshare: true\n---\nOld version',
    'src/content/posts/unshared-stale.md': '---\nshare: true\n---\nWas shared before',
    'src/content/posts/orphan-old.png': new Uint8Array([99, 99]),
    'src/content/posts/manual.md': 'Authored directly in GitHub',
    'src/content/posts/remote-edited.md': 'Manually edited after publishing',
  });

  const syncMod = loadInternalTsModule('src/core/sync-engine.ts', {
    requestUrlImpl: gh.requestUrlImpl,
  });

  const { vault, metadataCache } = createMockVault({
    'Notes/unchanged.md': '---\nshare: true\n---\nSame text\n![[keep.png]]',
    'Notes/to-update.md': '---\nshare: true\n---\nNew updated version!',
    'Notes/brand-new.md': '---\nshare: true\ntype: book\n---\nNew book!',
    'Notes/unshared-stale.md': '---\nshare: false\n---\nNow private',
    'Assets/keep.png': unchangedImg,
  });

  const secretStore = new Map();
  const settings = {
    githubOwner: 'alice',
    githubRepo: 'garden',
    githubBranch: 'main',
    contentBaseDir: '',
    githubTokenSecretId: 'post-master-github-token',
    legacyTokenFallback: '',
    enableLocalExport: false,
    localTemplatePath: '',
    siteUrlOverride: 'https://garden.example.com',
    excludedFolders: '',
  };

  const app = {
    vault,
    metadataCache,
    secretStorage: {
      getSecret: (id) => secretStore.get(id) || null,
      setSecret: (id, val) => secretStore.set(id, val),
    },
  };

  const engine = new syncMod.PostMasterSyncEngine(app, () => settings);
  const saved = engine.tokenManager.setToken('ghp_super_secret_token');
  assert.equal(saved, true);
  assert.equal(settings.legacyTokenFallback, '');
  assert.equal(engine.tokenManager.getToken(), 'ghp_super_secret_token');

  settings.publishedFiles = {
    [ownershipScope()]: {
      'src/content/posts/orphan-old.png': {
        sha: gh.repoFiles.get('src/content/posts/orphan-old.png').sha, sourcePath: 'Assets/orphan-old.png',
      },
      'src/content/posts/unshared-stale.md': {
        sha: gh.repoFiles.get('src/content/posts/unshared-stale.md').sha, sourcePath: 'Notes/unshared-stale.md',
      },
      'src/content/posts/remote-edited.md': {
        sha: hashMod.computeGitBlobSha1('previous publication'), sourcePath: 'Notes/remote-edited.md',
      },
    },
  };
  const plan = await engine.buildBatchSyncPlan();
  assert.deepEqual(plan.toAdd.map((x) => x.repoPath), ['src/content/books/brand-new.md']);
  assert.deepEqual(plan.toUpdate.map((x) => x.repoPath), ['src/content/posts/to-update.md']);
  assert.deepEqual(
    plan.toDelete.map((x) => x.repoPath).sort(),
    [
      'src/content/posts/manual.md',
      'src/content/posts/orphan-old.png',
      'src/content/posts/remote-edited.md',
      'src/content/posts/unshared-stale.md',
    ]
  );
  // unchanged.md + keep.png skipped!
  assert.equal(plan.unchangedCount, 2);

  settings.excludedFolders = 'Notes';
  await assert.rejects(() => engine.executeBatchSync(plan, { includeDeletes: true }), /excluded folders changed/);
  settings.excludedFolders = '';
  gh.advanceHead();
  await assert.rejects(() => engine.executeBatchSync(plan, { includeDeletes: true }), /branch or local directory changed/);
  assert.equal(gh.getBlobUploadCount(), 0);
  const staleVaultPlan = await engine.buildBatchSyncPlan();
  const updated = vault.getAbstractFileByPath('Notes/to-update.md');
  const draft = await vault.read(updated);
  await vault.modify(updated, draft.replace('share: true', 'share: false'));
  await assert.rejects(() => engine.executeBatchSync(staleVaultPlan), /Vault content or publishing settings changed/);
  assert.equal(gh.getBlobUploadCount(), 0);
  await vault.modify(updated, draft);
  const refreshed = await engine.buildBatchSyncPlan();
  const summary = await engine.executeBatchSync(refreshed);
  assert.equal(summary.added, 1);
  assert.equal(summary.updated, 1);
  assert.equal(summary.deleted, 0);
  // Only 2 blobs uploaded (unchanged image was NOT re-uploaded!) and 1 atomic commit!
  assert.equal(gh.getBlobUploadCount(), 2);
  assert.equal(gh.commits.length, 1);

  // Verify non-content files and .gitkeep / _draft_system.md were strictly preserved!
  assert.equal(gh.repoFiles.has('package.json'), true);
  assert.equal(gh.repoFiles.has('src/site.config.ts'), true);
  assert.equal(gh.repoFiles.has('src/content/posts/.gitkeep'), true);
  assert.equal(gh.repoFiles.has('src/content/posts/_draft_system.md'), true);
  assert.ok(gh.repoFiles.has('src/content/posts/unshared-stale.md'));
  const cleanup = await engine.buildBatchSyncPlan();
  assert.equal((await engine.executeBatchSync(cleanup, { includeDeletes: true })).deleted, 4);
  assert.equal(gh.repoFiles.has('src/content/posts/unshared-stale.md'), false);
  assert.equal(gh.repoFiles.has('src/content/posts/manual.md'), false);
  assert.equal(gh.repoFiles.has('src/content/posts/remote-edited.md'), false);
  assert.equal(gh.repoFiles.has('src/content/posts/orphan-old.png'), false);
});

test('Single note publish cleans up old collection path when type changes (post -> page) and chunks >100 entries', async () => {
  const gh = createMockGitHubServer({
    'src/content/posts/migrated.md': '---\nshare: true\n---\nPreviously a post',
    'src/content/books/migrated.md': 'Unrelated book with the same filename',
  });

  const syncMod = loadInternalTsModule('src/core/sync-engine.ts', {
    requestUrlImpl: gh.requestUrlImpl,
  });

  const vaultFiles = {
    'migrated.md': '---\nshare: true\ntype: page\nslug: migrated-page\n---\nNow a standalone page!',
  };
  // Also add 115 notes to test > 100 entries chunking
  for (let i = 0; i < 115; i++) {
    vaultFiles[`batch/note-${i}.md`] = `---\nshare: true\n---\nBody ${i}`;
  }

  const { vault, metadataCache } = createMockVault(vaultFiles);
  const settings = {
    githubOwner: 'alice',
    githubRepo: 'garden',
    githubBranch: 'main',
    contentBaseDir: '',
    githubTokenSecretId: 'tok',
    legacyTokenFallback: '',
    siteUrlOverride: 'https://garden.example.com',
    excludedFolders: 'batch',
  };

  settings.publishedFiles = {
    [ownershipScope(['batch'])]: {
      'src/content/posts/migrated.md': {
        sha: gh.repoFiles.get('src/content/posts/migrated.md').sha, sourcePath: 'migrated.md',
      },
    },
  };
  const secretStorage = { getSecret: () => 'ghp_tok', setSecret() {} };
  const engine = new syncMod.PostMasterSyncEngine({ vault, metadataCache, secretStorage }, () => settings);
  const file = vault.getAbstractFileByPath('migrated.md');
  const singleRes = await engine.publishSingleNote(file);

  assert.equal(singleRes.added, 1);
  assert.equal(singleRes.deleted, 1);
  assert.equal(singleRes.liveUrl, 'https://garden.example.com/migrated-page');
  assert.equal(gh.repoFiles.has('src/content/pages/migrated.md'), true);
  assert.equal(gh.repoFiles.has('src/content/posts/migrated.md'), false);
  assert.ok(gh.repoFiles.has('src/content/books/migrated.md'));

  // Security guard: trying to delete outside src/content must throw!
  const client = engine.createGitHubClient();
  await assert.rejects(
    () =>
      client.commitAtomicChanges({
        uploads: [],
        deletes: ['src/site.config.ts'],
        message: 'malicious',
      }),
    /Security guard blocked deletion/
  );

  // Now un-exclude batch (115 notes) and verify chained trees -> 1 single atomic commit!
  settings.excludedFolders = '';
  const bigPlan = await engine.buildBatchSyncPlan();
  assert.equal(bigPlan.toAdd.length, 115);
  const commitsBefore = gh.commits.length;
  await engine.executeBatchSync(bigPlan);
  assert.equal(gh.commits.length - commitsBefore, 1);

  // Verify site.config.json read & write round-trip
  const { config } = await engine.readSiteConfig();
  config.title = 'Alice Garden';
  await engine.writeSiteConfig(config);
  const reread = await engine.readSiteConfig();
  assert.equal(reread.config.title, 'Alice Garden');
});

test('LocalTemplateBackend exports shared notes & assets to local directory and preserves protected files', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-local-test-'));
  await fs.mkdir(path.join(tmpDir, 'src/content/posts'), { recursive: true });
  await fs.writeFile(path.join(tmpDir, 'src/content/posts/.gitkeep'), '', 'utf8');
  await fs.writeFile(path.join(tmpDir, 'src/content/posts/stale.md'), 'old', 'utf8');

  const syncMod = loadInternalTsModule('src/core/sync-engine.ts', {
    allowDesktopFs: true,
  });

  const { vault, metadataCache } = createMockVault({
    'post1.md': '---\nshare: true\n---\nHello Local! ![[pic.png]]',
    'pic.png': new Uint8Array([7, 8, 9]),
  });

  const settings = {
    githubOwner: '',
    githubRepo: '',
    githubBranch: 'main',
    contentBaseDir: '',
    githubTokenSecretId: '',
    legacyTokenFallback: '',
    enableLocalExport: true,
    localTemplatePath: tmpDir,
    siteUrlOverride: '',
    excludedFolders: '',
  };

  const engine = new syncMod.PostMasterSyncEngine({ vault, metadataCache }, () => settings);
  assert.equal(engine.getActiveMode(), 'local');

  const plan = await engine.buildBatchSyncPlan();
  assert.equal(plan.toAdd.length, 2);
  assert.equal(plan.toDelete.length, 1);
  assert.equal(plan.toDelete[0].repoPath, 'src/content/posts/stale.md');

  await engine.executeBatchSync(plan, { includeDeletes: true });

  const exportedMd = await fs.readFile(path.join(tmpDir, 'src/content/posts/post1.md'), 'utf8');
  assert.match(exportedMd, /Hello Local!/);
  const gitkeepExists = await fs.stat(path.join(tmpDir, 'src/content/posts/.gitkeep'));
  assert.ok(gitkeepExists);
  await assert.rejects(() => fs.stat(path.join(tmpDir, 'src/content/posts/stale.md')));

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('Failed secret writes cannot make a plaintext token usable', () => {
  const { SecretTokenManager } = loadInternalTsModule('src/core/sync-engine.ts');
  const settings = { githubTokenSecretId: 'tok', legacyTokenFallback: 'old-plaintext' };
  const secretStorage = { getSecret: () => null, setSecret() { throw new Error('locked'); } };
  const manager = new SecretTokenManager({ secretStorage }, () => settings);
  assert.equal(manager.setToken('new-token'), false);
  assert.equal(manager.getToken(), '');
  assert.equal(settings.legacyTokenFallback, 'old-plaintext');
});

test('Desktop export rejects redirected paths and surfaces an incomplete batch', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-local-guard-'));
  const root = path.join(tmp, 'site');
  const outside = path.join(tmp, 'outside');
  const group = path.join(root, 'src/content/posts');
  const { LocalTemplateBackend } = loadInternalTsModule('src/core/local-exporter.ts', { allowDesktopFs: true });
  const local = new LocalTemplateBackend(root);
  const postPath = 'src/content/posts/note.md';
  const upload = { repoPath: postPath, displayName: 'note.md', content: 'new', byteLength: 3 };
  try {
    await fs.mkdir(path.dirname(group), { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'note.md'), 'outside');
    await fs.symlink(outside, group, 'junction');
    await assert.rejects(local.getManagedTree(), /unsupported file or link/);
    await assert.rejects(local.applyAtomicChanges({ uploads: [upload], deletes: [] }), /unsupported file or link/);
    await assert.rejects(local.applyAtomicChanges({ uploads: [], deletes: [postPath] }), /unsupported file or link/);
    assert.equal(await fs.readFile(path.join(outside, 'note.md'), 'utf8'), 'outside');

    await fs.unlink(group);
    await fs.mkdir(group);
    const applied = { uploads: [], deletes: [] };
    const unstableUpload = { repoPath: 'src/content/posts/image.png', displayName: 'image.png',
      byteLength: 3, expectedSha: 'previous version', loadBytes: async () => new Uint8Array([0, 1, 2]) };
    await assert.rejects(local.applyAtomicChanges({ uploads: [upload, unstableUpload], deletes: [], applied }), /changed/);
    assert.deepEqual(applied.uploads, [upload]);
    assert.deepEqual(await fs.readdir(group), ['note.md']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('Batch preview retains attachment hashes and blocks conflicting URLs before publishing', async () => {
  const gh = createMockGitHubServer({});
  const { PostMasterSyncEngine } = loadInternalTsModule('src/core/sync-engine.ts', { requestUrlImpl: gh.requestUrlImpl });
  const { vault, metadataCache } = createMockVault({
    'Notes/first.md': '---\nshare: true\nslug: same\n---\n![[image.png]]',
    'Notes/second.md': '---\nshare: true\nslug: same\n---\nSecond note',
    'Assets/image.png': new Uint8Array([0, 1, 2]),
  });
  const settings = { githubOwner: 'alice', githubRepo: 'garden', githubBranch: 'main', contentBaseDir: '', excludedFolders: '' };
  const secretStorage = { getSecret: () => 'demo-token', setSecret() {} };
  const engine = new PostMasterSyncEngine({ vault, metadataCache, secretStorage }, () => settings);
  const plan = await engine.buildBatchSyncPlan();
  const attachment = plan.toAdd.find(({ itemKind }) => itemKind === 'asset').sourceAsset;
  assert.equal(attachment.sha1, hashMod.computeGitBlobSha1(new Uint8Array([0, 1, 2])));
  assert.ok(!Object.hasOwn(attachment, 'bytes'));
  assert.ok(plan.warnings.some(({ type }) => type === 'duplicate_note'));
  await assert.rejects(engine.executeBatchSync(plan), /conflicting/);
  assert.equal(gh.getBlobUploadCount(), 0);
});
