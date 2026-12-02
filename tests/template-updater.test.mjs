import test from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../demo/remote.mjs';
import { repository, token } from '../demo/fixtures.mjs';
import { loadInternalTsModule } from './helpers/mock-obsidian.mjs';

function setup() {
  const remote = createRemote({ title: 'My site', language: 'zh' }, () => {});
  const requests = [];
  let localTemplateFile = {};
  const host = {
    requestUrlImpl: async ({ method, url, body, headers }) => {
      const endpoint = new URL(url);
      requests.push({ method, path: endpoint.pathname });
      try {
        const json = remote.request(method, endpoint, body ? JSON.parse(body) : undefined, headers.Authorization);
        if (endpoint.pathname.includes('/repos/post-master-demo/digital-garden/git/trees/')) {
          const file = json.tree.find(({ path }) => path === 'src/styles/components/surfaces.css');
          if (file) Object.assign(file, localTemplateFile);
        }
        return { status: 200, json, headers: {} };
      } catch (error) {
        return { status: error.status ?? 500, json: { message: error.message }, headers: {} };
      }
    },
  };
  const { TemplateUpdater, isTemplateFile } = loadInternalTsModule('src/core/template-updater.ts', host);
  const { GitHubApiClient } = loadInternalTsModule('src/core/github-client.ts', host);
  const client = new GitHubApiClient({ owner: repository.owner, repo: repository.name, branch: repository.branch, token });
  return {
    remote, requests, updater: new TemplateUpdater(), client, isTemplateFile,
    customize: (file = { sha: 'locally customized' }) => { localTemplateFile = file; },
  };
}

test('Automatic template checks are cached and read-only; a pending PR is reused across publishing changes', async () => {
  const { remote, requests, updater, client } = setup();
  const status = await updater.check(client);
  assert.equal(status.kind, 'available');
  assert.equal(status.installed, '1.0.0');
  assert.equal(status.latest.version, '1.1.0');
  assert.ok(requests.every(({ method }) => method === 'GET'));
  const count = requests.length;
  assert.equal(await updater.check(client), status);
  assert.equal(requests.length, count);

  const head = remote.head;
  const preview = await updater.preview(client, status.latest);
  assert.equal(preview.kind, 'preview');
  assert.ok(preview.files.every(({ customized }) => !customized));
  const url = await updater.update(client, preview);
  assert.equal(remote.head, head);
  assert.match(url, /\/pull\/1$/);
  assert.deepEqual(remote.review(1).files.sort(), ['.post-master-template-version', 'src/styles/components/surfaces.css']);
  const prBody = remote.status().pulls[0].body;
  assert.match(prBody, /\*\*Summary:\*\* \d+ added, \d+ modified, \d+ removed/);
  assert.match(prBody, /`src\/styles\/components\/surfaces\.css`/);
  await client.writeJsonFile('site.config.json', { title: 'New title' }, 'Website settings');
  assert.notEqual(remote.head, head);
  assert.equal((await updater.check(client, true)).prUrl, url);
  assert.deepEqual(await updater.preview(client, status.latest), { kind: 'pending', prUrl: url });
  assert.equal(await updater.update(client, preview), url);
  assert.equal(remote.status().pulls.length, 1);
});

test('Preview is read-only and confirmation replaces customized files in a PR while preserving site content', async () => {
  const { remote, requests, updater, client, isTemplateFile, customize } = setup();
  for (const path of ['site.config.json', 'src/content/posts/post.md', 'src/assets/cover.png', 'public/CNAME',
    '.github/workflows/deploy.yml', 'src/styles/../site.config.json', 'scripts/.git/config']) {
    assert.equal(isTemplateFile(path), false, path);
  }
  assert.equal(isTemplateFile('src/styles/components/surfaces.css'), true);
  const status = await updater.check(client);
  customize();
  const preview = await updater.preview(client, status.latest);
  assert.equal(preview.kind, 'preview');
  assert.deepEqual(preview.files.filter(({ customized }) => customized).map(({ path, kind }) => ({ path, kind })), [
    { path: 'src/styles/components/surfaces.css', kind: 'modified' },
  ]);
  assert.equal(remote.status().pulls.length, 0);
  assert.ok(requests.every(({ method }) => method === 'GET'));

  const head = remote.head;
  const prUrl = await updater.update(client, preview);
  assert.match(prUrl, /\/pull\/1$/);
  assert.equal(remote.head, head);
  const pr = remote.review(1);
  assert.deepEqual(pr.files.sort(), ['.post-master-template-version', 'src/styles/components/surfaces.css']);
  assert.match(pr.body, /`src\/styles\/components\/surfaces\.css` · modified \(customized\)/);
});

test('A site settings save after preview is carried into the template PR', async () => {
  const { remote, updater, client } = setup();
  const { latest } = await updater.check(client);
  const preview = await updater.preview(client, latest);
  assert.equal(preview.kind, 'preview');

  const config = { title: 'New title', language: 'en', branding: { favicon: '🌱' } };
  await client.writeJsonFile('site.config.json', config, 'Website settings');
  const headWithSettings = remote.head;

  assert.match(await updater.update(client, preview), /\/pull\/1$/);
  assert.equal(remote.head, headWithSettings);
  assert.deepEqual(JSON.parse(remote.snapshot().get('site.config.json')), config);
  assert.deepEqual(remote.review(1).files.sort(), ['.post-master-template-version', 'src/styles/components/surfaces.css']);
});

test('An overlapping edit expires the preview and special files remain ineligible for replacement', async () => {
  const { remote, requests, updater, client, customize } = setup();
  const { latest } = await updater.check(client);
  const preview = await updater.preview(client, latest);
  assert.equal(preview.kind, 'preview');
  await client.writeJsonFile('site.config.json', { title: 'New title' }, 'Website settings');
  customize();
  requests.length = 0;
  await assert.rejects(updater.update(client, preview), /Preview the update again/);
  customize({ mode: '120000' });
  await assert.rejects(updater.preview(client, latest), {
    paths: ['src/styles/components/surfaces.css'],
  });
  assert.equal(remote.status().pulls.length, 0);
  assert.ok(requests.every(({ method }) => method === 'GET'));
});

test('Site config and uploaded images are committed together after checking the config revision', async () => {
  const { remote, requests, client } = setup();
  const { computeGitBlobSha1 } = loadInternalTsModule('src/core/hash.ts');
  const bytes = new Uint8Array([0, 1, 2]);
  const path = 'src/assets/site-logo-' + computeGitBlobSha1(bytes) + '.png';
  const assets = [{ path, bytes }];
  const first = await client.readJsonSource('site.config.json');
  const before = remote.head;
  const config = { title: 'Updated website', branding: { logo: '/' + path } };

  requests.length = 0;
  await assert.rejects(client.writeSiteConfigWithAssets('site.config.json', config, assets, 'Update site', 'stale'), /changed/);
  assert.ok(requests.every(({ method }) => method === 'GET'));
  assert.equal(remote.head, before);

  await client.writeSiteConfigWithAssets('site.config.json', config, assets, 'Update site', first.sha);
  assert.equal(remote.status().commits.length, 2);
  assert.deepEqual(remote.snapshot().get(path), Buffer.from(bytes));
  assert.deepEqual(JSON.parse(remote.snapshot().get('site.config.json')), config);
});

test('Manual build advances the publishing branch without changing site files', async () => {
  const { remote, requests, client } = setup();
  const before = remote.snapshot();
  const previous = remote.head;
  const sha = await client.triggerSiteBuild();

  assert.notEqual(sha, previous);
  assert.equal(remote.head, sha);
  assert.deepEqual(remote.snapshot(), before);
  assert.match(remote.status().commits[0].message, /^chore\(deploy\): build site$/);
  assert.deepEqual(requests.filter(({ method }) => method !== 'GET').map(({ method }) => method), ['POST', 'PATCH']);
});
