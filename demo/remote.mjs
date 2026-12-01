import { createHash } from 'node:crypto';
import { archivePath, archivedNote, repository, token } from './fixtures.mjs';

const repoPath = `/repos/${repository.owner}/${repository.name}`;
const upstreamPath = '/repos/weichen-ink/post-master-template';
const generatedSiteAsset = /^src\/assets\/(?:site-logo|site-favicon|watermark\/wm-(?:light|dark))-[a-f0-9]{40}\.(?:png|jpe?g|webp|svg)$/;
const versionPath = '.post-master-template-version';
const demoTemplatePath = 'src/styles/components/surfaces.css';
const demoHeaderPath = 'src/components/Header.astro';
const installedTag = 'v1.0.0';
const latestTag = 'v1.1.0';
const branch = repository.branch;

function hash(type, data) {
  return createHash('sha1').update(`${type} ${data.length}\0`).update(data).digest('hex');
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function safePath(path) {
  return typeof path === 'string' && !path.includes('\\') && !path.includes('\0') &&
    path.split('/').every((part) => part && part !== '.' && part !== '..');
}

export function createRemote(siteConfig, onPush, options = {}) {
  const includeCustomizedDemo = Boolean(options.includeCustomizedDemo);
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const history = [];
  const refs = new Map();
  const pulls = [];
  const releases = new Map();
  let head;

  function storeBlob(data) {
    const sha = hash('blob', data);
    blobs.set(sha, data);
    return sha;
  }

  function storeTree(files) {
    const entries = [...files].sort(([a], [b]) => a.localeCompare(b));
    const sha = hash('tree', Buffer.from(JSON.stringify(entries)));
    trees.set(sha, new Map(entries));
    return sha;
  }

  function storeCommit(tree, parent, message) {
    const sha = hash('commit', Buffer.from(JSON.stringify({ tree, parent, message })));
    commits.set(sha, { sha, tree, parent, message });
    return sha;
  }

  function advance(sha) {
    const commit = commits.get(sha);
    if (!commit || commit.parent !== head) fail(422, 'Update is not a fast-forward');
    head = sha;
    history.unshift({ sha, message: commit.message });
    onPush(sha, snapshot());
  }

  function headFiles() {
    return trees.get(commits.get(head).tree);
  }

  function snapshot() {
    return new Map([...headFiles()].filter(([path]) => path !== demoTemplatePath && path !== demoHeaderPath).map(([path, sha]) => [path, blobs.get(sha)]));
  }

  function reset() {
    blobs.clear();
    trees.clear();
    commits.clear();
    refs.clear();
    pulls.length = 0;
    releases.clear();
    for (const tag of [installedTag, latestTag]) {
      const version = tag.slice(1);
      const release = new Map([
        [versionPath, storeBlob(Buffer.from(version + '\n'))],
        [demoTemplatePath, storeBlob(Buffer.from('/* Demo template ' + version + ' */\n'))],
        ...(includeCustomizedDemo ? [[demoHeaderPath, storeBlob(Buffer.from('<!-- Demo Header ' + version + ' -->\n'))]] : []),
      ]);
      releases.set(tag, storeCommit(storeTree(release), null, tag));
    }
    const files = new Map([
      ['site.config.json', storeBlob(Buffer.from(JSON.stringify(siteConfig, null, 2)))],
      [archivePath, storeBlob(Buffer.from(archivedNote))],
      [versionPath, storeBlob(Buffer.from(installedTag.slice(1) + '\n'))],
      [demoTemplatePath, storeBlob(Buffer.from(includeCustomizedDemo ? '/* Local customized surfaces.css */\n' : '/* Demo template 1.0.0 */\n'))],
      ...(includeCustomizedDemo ? [[demoHeaderPath, storeBlob(Buffer.from('<!-- Demo Header 1.0.0 -->\n'))]] : []),
    ]);
    head = storeCommit(storeTree(files), null, 'Initialize demo repository');
    history.splice(0, history.length, { sha: head, message: commits.get(head).message });
  }

  function listTree(files, type = 'blob') {
    return [...files].map(([path, sha]) => ({ path, sha, type, size: blobs.get(sha).length }));
  }

  function readUpstream(endpoint, url) {
    if (endpoint === '/releases/latest') return { tag_name: latestTag, draft: false, prerelease: false };
    if (endpoint.startsWith('/commits/')) {
      const commit = commits.get(releases.get(decodeURIComponent(endpoint.slice('/commits/'.length))));
      if (commit) return { sha: commit.sha, commit: { tree: { sha: commit.tree } } };
    }
    if (endpoint.startsWith('/git/trees/')) {
      const tree = trees.get(endpoint.split('/').pop());
      if (tree && [...releases.values()].some((sha) => commits.get(sha).tree === endpoint.split('/').pop())) {
        return { tree: listTree(tree).map((entry) => ({ ...entry, mode: '100644' })), truncated: false };
      }
    }
    if (endpoint.startsWith('/git/blobs/')) {
      const sha = endpoint.split('/').pop();
      const publicBlob = [...releases.values()].some((commit) =>
        [...trees.get(commits.get(commit).tree).values()].includes(sha));
      if (publicBlob) return { encoding: 'base64', content: blobs.get(sha).toString('base64') };
    }
    if (endpoint === '/contents/' + versionPath && [...releases.values()].includes(url.searchParams.get('ref'))) {
      const commit = commits.get(url.searchParams.get('ref'));
      const sha = trees.get(commit.tree).get(versionPath);
      return { encoding: 'base64', sha, content: blobs.get(sha).toString('base64') };
    }
    fail(404, 'Demo release file not found');
  }

  function request(method, url, body, authorization) {
    if (url.pathname.startsWith(upstreamPath + '/')) {
      if (method !== 'GET' || authorization) fail(403, 'The template repository is read-only');
      return readUpstream(url.pathname.slice(upstreamPath.length), url);
    }
    if (authorization !== `Bearer ${token}`) fail(401, 'Use the demo token');
    if (url.pathname === repoPath && method === 'GET') {
      return { default_branch: branch, permissions: { push: true } };
    }
    if (!url.pathname.startsWith(`${repoPath}/`)) fail(404, 'Demo repository not found');
    const endpoint = url.pathname.slice(repoPath.length);

    if (method === 'GET' && endpoint.startsWith('/git/ref/heads/')) {
      const ref = decodeURIComponent(endpoint.slice('/git/ref/heads/'.length));
      const sha = ref === branch ? head : refs.get(ref);
      if (!sha) fail(404, 'Branch not found');
      return { object: { sha } };
    }
    if (method === 'POST' && endpoint === '/git/refs') {
      const name = body?.ref?.replace(/^refs\/heads\//, '');
      if (!/^post-master\/template-[\w.-]+$/.test(name) || !commits.has(body?.sha) || refs.has(name)) {
        fail(422, 'Invalid or existing update branch');
      }
      refs.set(name, body.sha);
      return { ref: body.ref };
    }
    if (endpoint === '/pulls') {
      if (method === 'GET') {
        const requestedHead = url.searchParams.get('head');
        return pulls
          .filter((pr) => !pr.merged && pr.base === url.searchParams.get('base') &&
            (!requestedHead || `${repository.owner}:${pr.head}` === requestedHead))
          .map((pr) => ({
            ...pr, head: { ref: pr.head, repo: { full_name: repository.owner + '/' + repository.name } },
          }));
      }
      if (method === 'POST') {
        if (!refs.has(body?.head) || body?.base !== branch || pulls.some((pr) => pr.head === body.head)) {
          fail(422, 'Invalid or existing update pull request');
        }
        const pr = { number: pulls.length + 1, title: body.title, body: body.body, head: body.head, base: branch };
        pulls.push(pr);
        return pr;
      }
    }
    if (method === 'GET' && endpoint.startsWith('/git/commits/')) {
      const commit = commits.get(endpoint.split('/').pop());
      if (!commit) fail(404, 'Commit not found');
      return { sha: commit.sha, tree: { sha: commit.tree }, parents: [{ sha: commit.parent }] };
    }
    if (method === 'GET' && endpoint.startsWith('/git/trees/')) {
      const tree = trees.get(endpoint.split('/').pop());
      if (!tree) fail(404, 'Tree not found');
      return { tree: listTree(tree).map((entry) => ({ ...entry, mode: '100644' })), truncated: false };
    }
    if (method === 'POST' && endpoint === '/git/blobs') {
      if (!['utf-8', 'base64'].includes(body?.encoding) || typeof body.content !== 'string') {
        fail(422, 'Invalid blob');
      }
      return { sha: storeBlob(Buffer.from(body.content, body.encoding)) };
    }
    if (method === 'POST' && endpoint === '/git/trees') {
      const base = trees.get(body?.base_tree);
      if (!base || !Array.isArray(body.tree)) fail(422, 'Invalid tree');
      const files = new Map(base);
      for (const { path, sha } of body.tree) {
        const allowed = [versionPath, demoTemplatePath, demoHeaderPath, 'site.config.json'].includes(path) ||
          generatedSiteAsset.test(path) || /^src\/content\/(posts|pages|books)\/.+/.test(path);
        if (!safePath(path) || !allowed) {
          fail(422, 'Path is outside the demo content collections');
        }
        if (sha === null) files.delete(path);
        else if (blobs.has(sha)) files.set(path, sha);
        else fail(422, 'Unknown blob');
      }
      return { sha: storeTree(files) };
    }
    if (method === 'POST' && endpoint === '/git/commits') {
      const parent = body?.parents?.[0];
      if (!commits.has(parent) || !trees.has(body?.tree) || typeof body.message !== 'string') {
        fail(422, 'Invalid commit');
      }
      return { sha: storeCommit(body.tree, parent, body.message) };
    }
    if (method === 'PATCH' && endpoint === `/git/refs/heads/${branch}`) {
      advance(body?.sha);
      return { object: { sha: head } };
    }
    if (endpoint.startsWith('/contents/')) {
      const path = decodeURIComponent(endpoint.slice('/contents/'.length));
      const ref = url.searchParams.get('ref') || branch;
      const commit = commits.get(ref === branch ? head : ref);
      if (!safePath(path) || !commit) {
        fail(404, 'Path not found');
      }
      const files = trees.get(commit.tree);
      const existing = files.get(path);
      if (method === 'GET') {
        if (existing) return { sha: existing, content: blobs.get(existing).toString('base64') };
        const children = [...files].filter(([name]) => name.startsWith(`${path}/`) &&
          !name.slice(path.length + 1).includes('/'));
        if (children.length) return listTree(children, 'file');
      }
      if (method === 'PUT' && path === 'site.config.json') {
        if (body?.branch !== branch || typeof body.content !== 'string') fail(422, 'Invalid file update');
        if (existing !== body.sha) fail(409, 'File has changed');
        const sha = storeBlob(Buffer.from(body.content, 'base64'));
        advance(storeCommit(storeTree(new Map(files).set(path, sha)), head, body.message));
        return { content: { sha } };
      }
    }
    fail(404, 'Demo API route not found');
  }

  function review(number) {
    const pr = pulls.find((item) => item.number === number);
    if (!pr) fail(404, 'Demo pull request not found');
    const commit = commits.get(refs.get(pr.head));
    const previous = trees.get(commits.get(commit.parent).tree);
    const proposed = trees.get(commit.tree);
    const files = [...new Set([...previous.keys(), ...proposed.keys()])].filter((path) =>
      previous.get(path) !== proposed.get(path));
    return { ...pr, files };
  }

  function merge(number) {
    const pr = pulls.find((item) => item.number === number);
    if (!pr) fail(404, 'Demo pull request not found');
    if (pr.merged) return pr;
    const prCommit = commits.get(refs.get(pr.head));
    const currentTree = new Map(headFiles());
    const baseTree = trees.get(commits.get(prCommit.parent).tree);
    const nextTree = trees.get(prCommit.tree);
    for (const path of new Set([...baseTree.keys(), ...nextTree.keys()])) {
      if (baseTree.get(path) === nextTree.get(path)) continue;
      if (nextTree.has(path)) currentTree.set(path, nextTree.get(path));
      else currentTree.delete(path);
    }
    advance(storeCommit(storeTree(currentTree), head, `Merge pull request #${pr.number}: ${pr.title}`));
    pr.merged = true;
    return pr;
  }

  function inspectBlob(kind, ref, path) {
    if (!safePath(path)) fail(400, 'Invalid path');
    const commitSha = kind === 'upstream' ? releases.get(ref) : ref;
    const commit = commits.get(commitSha);
    if (!commit) fail(404, 'Demo commit not found');
    const sha = trees.get(commit.tree).get(path);
    if (!sha) fail(404, 'Demo file not found');
    return { path, ref, content: blobs.get(sha).toString('utf8') };
  }

  reset();
  return {
    request, reset, snapshot, review, merge, inspectBlob,
    get head() { return head; },
    status: () => ({ head, commits: [...history], files: [...headFiles().keys()], pulls: [...pulls] }),
  };
}
