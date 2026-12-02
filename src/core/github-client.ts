import { requestUrl } from 'obsidian';
import {
  MANAGED_COLLECTION_DIRS,
  MAX_GITHUB_BLOB_BYTES,
  MAX_TREE_ENTRIES_PER_COMMIT,
  NOTE_EXTENSIONS,
  UPLOAD_CONCURRENCY,
} from '../constants';
import type { ContentCollection, ProgressReporter } from '../types';
import { base64ToUtf8, uint8ToBase64, utf8ToBase64 } from './hash';
import { classifyManagedRepoPath, normalizeContentBaseDir } from './url-helper';

import { isVersionedSiteAssetPath, readPublishFile, type PublishFile, type SiteAsset } from './publish-file';

export interface GitHubClientOptions {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  contentBaseDir?: string;
}

export interface RemoteTreeEntry {
  path: string;
  sha: string;
  size: number;
  collection: ContentCollection;
  isNote: boolean;
}

export type AtomicUploadInput = PublishFile;

export interface GitTreeFile {
  path: string;
  type: string;
  mode: string;
  sha: string;
}

export interface GitTreeChange extends Omit<GitTreeFile, 'sha'> {
  sha: string | null;
}

export interface GitSnapshot {
  commitSha: string;
  treeSha: string;
}

export class PublishBranchChanged extends Error {
  constructor() {
    super('The publish branch changed. Check for updates again.');
  }
}

export interface RepoVerifyResult {
  ok: boolean;
  canPush: boolean;
  defaultBranch: string;
  branchExists: boolean;
  rateLimitRemaining: string;
  error?: string;
}

const REQUEST_TIMEOUT_MS = 20000;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function encodeRepoPathSegments(repoPath: string): string {
  return repoPath
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

export class GitHubApiClient {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly prefix: string;
  private readonly token: string;

  constructor(opts: GitHubClientOptions) {
    this.owner = opts.owner.trim();
    this.repo = opts.repo.trim();
    this.branch = (opts.branch || 'main')
      .trim()
      .replace(/^refs\/heads\//, '')
      .replace(/^\/+|\/+$/g, '') || 'main';
    this.token = opts.token.trim();
    this.prefix = normalizeContentBaseDir(opts.contentBaseDir);
  }

  private encodeBranchRef(): string {
    return encodeRepoPathSegments(this.branch);
  }

  private validateJsonRepoPath(relativeRepoPath: string): string {
    const cleaned = relativeRepoPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const fullPath = `${this.prefix}${cleaned}`;
    const segments = fullPath.split('/');
    if (!cleaned || segments.some((s) => !s || s === '.' || s === '..' || s.includes('\0'))) {
      throw new Error(`Invalid repository file path: "${relativeRepoPath}"`);
    }
    return fullPath;
  }

  private async request<T = unknown>(
    method: string,
    endpoint: string,
    body?: unknown
  ): Promise<{ status: number; json: T; headers: Record<string, string> }> {
    const url = endpoint.startsWith('https://')
      ? endpoint
      : `https://api.github.com${endpoint}`;

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      serializedBody = JSON.stringify(body);
    }

    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let timer: number | null = null;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error(`GitHub API request timed out after ${REQUEST_TIMEOUT_MS / 1000}s`)),
            REQUEST_TIMEOUT_MS
          );
        });

        const response = await Promise.race([
          requestUrl({
            url,
            method,
            headers,
            body: serializedBody,
            throw: false,
          }),
          timeoutPromise,
        ]);

        if (timer) window.clearTimeout(timer);

        const retryAfterSec = Number(
          response.headers?.['retry-after'] || response.headers?.['Retry-After'] || 0
        );
        // 403 + Retry-After 是 GitHub 二级限流（secondary rate limit）的信号，值得退避重试
        const isSecondaryLimit = response.status === 403 && retryAfterSec > 0;
        if ((RETRYABLE_STATUSES.has(response.status) || isSecondaryLimit) && attempt < maxAttempts) {
          const delayMs = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 60000) : 400 * attempt;
          await new Promise((r) => window.setTimeout(r, delayMs));
          continue;
        }

        let parsedJson: Record<string, unknown> | null = null;
        try {
          parsedJson = (response.json ?? (response.text ? JSON.parse(response.text) : null)) as Record<string, unknown> | null;
        } catch {
          parsedJson = null;
        }

        if (response.status >= 400) {
          const apiMsg = (typeof parsedJson?.message === 'string' && parsedJson.message) || `HTTP ${response.status}`;
          // Never echo authorization token in error messages
          throw new Error(`GitHub API ${response.status}: ${apiMsg}`);
        }

        return {
          status: response.status,
          json: parsedJson as T,
          headers: response.headers || {},
        };
      } catch (err) {
        if (timer) window.clearTimeout(timer);
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        // requestUrl 无法取消：超时后原请求可能已在服务端生效。
        // 仅对幂等或重复无害的请求重试（GET/PATCH，以及内容寻址的 blob/tree/commit 创建）；
        // 创建 PR、创建 ref 等 POST 重试可能产生重复资源或 422，直接抛出让用户重试。
        const safeToRetry = method !== 'POST' || /\/git\/(blobs|trees|commits)(\?|$)/.test(endpoint);
        if (attempt < maxAttempts && msg.includes('timed out') && safeToRetry) {
          await new Promise((r) => window.setTimeout(r, 400 * attempt));
          continue;
        }
        throw err;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('GitHub API request failed');
  }

  async verifyRepository(): Promise<RepoVerifyResult> {
    if (!this.owner || !this.repo || !this.token) {
      return {
        ok: false,
        canPush: false,
        defaultBranch: this.branch,
        branchExists: false,
        rateLimitRemaining: '?',
        error: 'Missing owner, repository, or access token',
      };
    }

    try {
      const repoRes = await this.request<{
        default_branch?: string;
        permissions?: { push?: boolean; admin?: boolean; maintain?: boolean };
      }>(
        'GET',
        `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`
      );
      const remaining =
        repoRes.headers['x-ratelimit-remaining'] ||
        repoRes.headers['X-RateLimit-Remaining'] ||
        '5000';
      const defaultBranch = repoRes.json?.default_branch || 'main';
      // Fine-grained PATs may omit permissions object on GET /repos; treat undefined push as true unless explicitly false
      const perms = repoRes.json?.permissions;
      const canPush = perms ? Boolean(perms.push || perms.admin || perms.maintain) : true;

      let branchExists = false;
      try {
        await this.request(
          'GET',
          `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/ref/heads/${this.encodeBranchRef()}`
        );
        branchExists = true;
      } catch (branchErr: unknown) {
        const msg = branchErr instanceof Error ? branchErr.message : String(branchErr);
        if (msg.includes('409')) {
          return {
            ok: false,
            canPush,
            defaultBranch,
            branchExists: false,
            rateLimitRemaining: remaining,
            error: `Repository "${this.owner}/${this.repo}" is empty — initialize it with post-master-template first`,
          };
        }
        branchExists = false;
      }

      if (!branchExists) {
        return {
          ok: false,
          canPush,
          defaultBranch,
          branchExists: false,
          rateLimitRemaining: remaining,
          error: `Branch "${this.branch}" does not exist (default branch is "${defaultBranch}")`,
        };
      }

      return {
        ok: true,
        canPush,
        defaultBranch,
        branchExists: true,
        rateLimitRemaining: remaining,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        canPush: false,
        defaultBranch: this.branch,
        branchExists: false,
        rateLimitRemaining: '?',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getLatestBranchCommit(): Promise<{
    sha: string;
    shortSha: string;
    message: string;
    date: string;
    htmlUrl: string;
    rateLimitRemaining: string;
    rateLimitLimit: string;
  } | null> {
    try {
      const res = await this.request<{
        sha?: string;
        html_url?: string;
        commit?: {
          message?: string;
          committer?: { date?: string };
          author?: { date?: string };
        };
      }>('GET', this.repoEndpoint(`/commits/${encodeURIComponent(this.branch)}`));
      const sha = typeof res.json?.sha === 'string' ? res.json.sha : '';
      if (!sha) return null;
      const fullMessage = typeof res.json?.commit?.message === 'string' ? res.json.commit.message : '';
      const firstLine = fullMessage.split('\n')[0]?.trim() || '';
      const date =
        (typeof res.json?.commit?.committer?.date === 'string' && res.json.commit.committer.date) ||
        (typeof res.json?.commit?.author?.date === 'string' && res.json.commit.author.date) ||
        '';
      const htmlUrl =
        (typeof res.json?.html_url === 'string' && res.json.html_url) ||
        `https://github.com/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/commit/${sha}`;
      const rateLimitRemaining =
        res.headers['x-ratelimit-remaining'] || res.headers['X-RateLimit-Remaining'] || '';
      const rateLimitLimit =
        res.headers['x-ratelimit-limit'] || res.headers['X-RateLimit-Limit'] || '';
      return {
        sha,
        shortSha: sha.slice(0, 7),
        message: firstLine,
        date,
        htmlUrl,
        rateLimitRemaining,
        rateLimitLimit,
      };
    } catch {
      return null;
    }
  }

  /**
   * Classify whether a repository path belongs strictly to one of the 3 managed content directories,
   * contains zero traversal segments, and is NOT a hidden/system file (`.gitkeep`, `_template.md`, etc.).
   */
  classifyManagedRepoPath(repoPath: string): {
    collection: ContentCollection;
    filename: string;
    isNote: boolean;
  } | null {
    return classifyManagedRepoPath(repoPath, this.prefix);
  }

  async getBranchHead(): Promise<GitSnapshot> {
    let refRes: { json?: { object?: { sha?: string } } };
    try {
      refRes = await this.request<{ object?: { sha?: string } }>(
        'GET',
        `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/ref/heads/${this.encodeBranchRef()}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('409')) {
        throw new Error(
          `Repository "${this.owner}/${this.repo}" is empty — push post-master-template to "${this.branch}" first`
        );
      }
      throw err;
    }

    const commitSha = refRes.json?.object?.sha;
    if (!commitSha) {
      throw new Error(`Could not resolve HEAD SHA for branch "${this.branch}"`);
    }

    return this.getCommitSnapshot(commitSha);
  }

  private repoEndpoint(path: string): string {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}${path}`;
  }

  async getLatestReleaseTag(): Promise<string | null> {
    try {
      const { json } = await this.request<{ draft?: boolean; prerelease?: boolean; tag_name?: string }>(
        'GET',
        this.repoEndpoint('/releases/latest')
      );
      return !json?.draft && !json?.prerelease && typeof json?.tag_name === 'string' ? json.tag_name : null;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('GitHub API 404:')) {
        await this.request('GET', this.repoEndpoint(''));
        return null;
      }
      throw error;
    }
  }

  async getReleaseCommit(tag: string): Promise<GitSnapshot> {
    const { json } = await this.request<{ sha?: string; commit?: { tree?: { sha?: string } } }>(
      'GET',
      this.repoEndpoint(`/commits/${encodeURIComponent(tag)}`)
    );
    const commitSha = json?.sha;
    const treeSha = json?.commit?.tree?.sha;
    if (!commitSha || !treeSha) throw new Error(`Could not read the commit for release ${tag}.`);
    return { commitSha, treeSha };
  }

  private async getCommitSnapshot(commitSha: string): Promise<GitSnapshot> {
    const { json } = await this.request<{ tree?: { sha?: string } }>(
      'GET',
      this.repoEndpoint(`/git/commits/${encodeURIComponent(commitSha)}`)
    );
    const treeSha = json?.tree?.sha;
    if (!treeSha) throw new Error(`Could not resolve base tree SHA for commit ${commitSha}`);
    return { commitSha, treeSha };
  }

  async getFullTree(snapshot: GitSnapshot): Promise<GitTreeFile[]> {
    const { json } = await this.request<{ truncated?: boolean; tree?: GitTreeFile[] }>(
      'GET',
      this.repoEndpoint(`/git/trees/${snapshot.treeSha}?recursive=1`)
    );
    if (json?.truncated || !Array.isArray(json?.tree)) {
      throw new Error('GitHub could not return a complete repository tree.');
    }
    return json.tree;
  }

  async copyBlobFrom(source: GitHubApiClient, sha: string): Promise<void> {
    const { json } = await source.request<{ encoding?: string; content?: string }>(
      'GET',
      source.repoEndpoint(`/git/blobs/${encodeURIComponent(sha)}`)
    );
    if (json?.encoding !== 'base64' || typeof json?.content !== 'string') {
      throw new Error('GitHub could not read a template file.');
    }
    const result = await this.request<{ sha?: string }>('POST', this.repoEndpoint('/git/blobs'), {
      content: json.content.replace(/\s/g, ''),
      encoding: 'base64',
    });
    if (result.json?.sha !== sha) throw new Error('The template file checksum changed.');
  }

  private pullRequestUrl(number: unknown): string {
    if (!Number.isSafeInteger(number) || Number(number) < 1) throw new Error('Invalid pull request number.');
    return `https://github.com/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/pull/${String(number)}`;
  }

  async findUpdatePullRequest(head: string): Promise<string | null> {
    const query = new URLSearchParams({ state: 'open', head: `${this.owner}:${head}`, base: this.branch });
    const { json } = await this.request<Array<{ number?: number }>>(
      'GET',
      this.repoEndpoint(`/pulls?${query.toString()}`)
    );
    return Array.isArray(json) && json.length ? this.pullRequestUrl(json[0].number) : null;
  }

  async findOpenTemplateUpdate(prefix: string): Promise<string | null> {
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({ state: 'open', base: this.branch, per_page: '100', page: String(page) });
      const { json } = await this.request<
        Array<{ number?: number; head?: { ref?: string; repo?: { full_name?: string } } }>
      >('GET', this.repoEndpoint(`/pulls?${query.toString()}`));
      if (!Array.isArray(json)) throw new Error('GitHub could not list open pull requests.');
      const match = json.find((pr) =>
        pr.head?.repo?.full_name?.toLowerCase() === `${this.owner}/${this.repo}`.toLowerCase() &&
        pr.head?.ref?.startsWith(prefix)
      );
      if (match) return this.pullRequestUrl(match.number);
      if (json.length < 100) return null;
    }
  }

  async createUpdatePullRequest(
    snapshot: GitSnapshot,
    changes: GitTreeChange[],
    head: string,
    title: string,
    body: string
  ): Promise<string> {
    const existing = await this.findUpdatePullRequest(head);
    if (existing) return existing;

    let treeSha = snapshot.treeSha;
    for (let start = 0; start < changes.length; start += MAX_TREE_ENTRIES_PER_COMMIT) {
      const { json } = await this.request<{ sha: string }>('POST', this.repoEndpoint('/git/trees'), {
        base_tree: treeSha,
        tree: changes.slice(start, start + MAX_TREE_ENTRIES_PER_COMMIT),
      });
      treeSha = json.sha;
    }
    const { commitSha: current } = await this.getBranchHead();
    if (current !== snapshot.commitSha) throw new PublishBranchChanged();

    const { json: commit } = await this.request<{ sha: string }>('POST', this.repoEndpoint('/git/commits'), {
      message: title,
      tree: treeSha,
      parents: [snapshot.commitSha],
    });
    try {
      await this.request('POST', this.repoEndpoint('/git/refs'), { ref: `refs/heads/${head}`, sha: commit.sha });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('GitHub API 422:')) throw error;
      const prior = await this.request<{ object: { sha: string } }>(
        'GET',
        this.repoEndpoint(`/git/ref/heads/${encodeRepoPathSegments(head)}`)
      );
      const { json } = await this.request<{ tree?: { sha?: string }; parents?: Array<{ sha?: string }> }>(
        'GET',
        this.repoEndpoint(`/git/commits/${prior.json.object.sha}`)
      );
      if (json?.tree?.sha !== treeSha || json?.parents?.[0]?.sha !== snapshot.commitSha) throw error;
    }

    try {
      const { json } = await this.request<{ number?: number }>('POST', this.repoEndpoint('/pulls'), {
        title, body, head, base: this.branch,
      });
      return this.pullRequestUrl(json?.number);
    } catch (error) {
      const raced = await this.findUpdatePullRequest(head);
      if (raced) return raced;
      throw error;
    }
  }

  private async fetchManagedEntriesViaContentsApi(commitSha: string): Promise<Map<string, RemoteTreeEntry>> {
    const entries = new Map<string, RemoteTreeEntry>();
    const collections: ContentCollection[] = ['posts', 'pages', 'books'];

    for (const col of collections) {
      const dirPath = `${this.prefix}${MANAGED_COLLECTION_DIRS[col]}`;
      try {
        const res = await this.request<Array<{ type?: string; path?: string; sha?: string; size?: number }>>(
          'GET',
          `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/${encodeRepoPathSegments(dirPath)}?ref=${encodeURIComponent(commitSha)}`
        );
        if (!Array.isArray(res.json)) continue;
        for (const item of res.json) {
          if (item?.type !== 'file' || typeof item.path !== 'string' || typeof item.sha !== 'string') {
            continue;
          }
          const classified = this.classifyManagedRepoPath(item.path);
          if (!classified) continue;
          const ext = classified.filename.includes('.')
            ? classified.filename.split('.').pop()!.toLowerCase()
            : '';
          entries.set(item.path, {
            path: item.path,
            sha: item.sha,
            size: Number(item.size) || 0,
            collection: col,
            isNote: NOTE_EXTENSIONS.has(ext),
          });
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes('404')) {
          continue;
        }
        throw err;
      }
    }

    return entries;
  }

  /**
   * Fetch all managed entries under src/content/{posts,pages,books}/ in a single API call,
   * with automatic fallback if GitHub truncates huge repository trees.
   */
  async getRemoteManagedTree(): Promise<{
    commitSha: string;
    treeSha: string;
    entries: Map<string, RemoteTreeEntry>;
  }> {
    const { commitSha, treeSha } = await this.getBranchHead();
    const treeRes = await this.request<{
      truncated?: boolean;
      tree?: Array<{ type?: string; path?: string; sha?: string; size?: number }>;
    }>(
      'GET',
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/trees/${treeSha}?recursive=1`
    );

    if (treeRes.json?.truncated === true) {
      const fallbackEntries = await this.fetchManagedEntriesViaContentsApi(commitSha);
      return { commitSha, treeSha, entries: fallbackEntries };
    }

    const entries = new Map<string, RemoteTreeEntry>();
    const rawTree = Array.isArray(treeRes.json?.tree) ? treeRes.json.tree : [];

    for (const item of rawTree) {
      if (item.type !== 'blob' || typeof item.path !== 'string' || typeof item.sha !== 'string') {
        continue;
      }
      const classified = this.classifyManagedRepoPath(item.path);
      if (!classified) continue;

      entries.set(item.path, {
        path: item.path,
        sha: item.sha,
        size: Number(item.size) || 0,
        collection: classified.collection,
        isNote: classified.isNote,
      });
    }

    return { commitSha, treeSha, entries };
  }

  /**
   * Perform a true single-commit atomic update uploading blobs and deleting stale paths.
   * When >100 entries are modified, chains intermediate `POST /git/trees` calls onto `base_tree`
   * and finalizes with a single commit + single ref fast-forward so CI triggers only once.
   */
  async commitAtomicChanges(params: {
    uploads: AtomicUploadInput[];
    deletes: string[];
    message: string;
    expectedHead?: string;
    onProgress?: ProgressReporter;
  }): Promise<{ commitSha: string }> {
    const { uploads, deletes } = params;

    // Security guard: verify BOTH uploads and deletes strictly belong to managed content folders
    for (const up of uploads) {
      if (this.classifyManagedRepoPath(up.repoPath) === null) {
        throw new Error(
          `Security guard blocked upload outside managed src/content directories: "${up.repoPath}"`
        );
      }

    }

    const safeDeletes = deletes.filter((p) => this.classifyManagedRepoPath(p) !== null);
    if (safeDeletes.length !== deletes.length) {
      throw new Error('Security guard blocked deletion outside managed src/content directories');
    }

    const { commitSha: initialCommitSha, treeSha: initialTreeSha } = await this.getBranchHead();
    if (params.expectedHead && initialCommitSha !== params.expectedHead) {
      throw new Error('The GitHub branch changed after the scan. Open a new sync preview.');
    }
    return this.commitFiles({ commitSha: initialCommitSha, treeSha: initialTreeSha },
      uploads, safeDeletes, params.message, params.onProgress);
  }

  private async commitFiles(
    snapshot: GitSnapshot,
    uploads: AtomicUploadInput[],
    safeDeletes: string[],
    message: string,
    onProgress?: ProgressReporter
  ): Promise<{ commitSha: string }> {
    const { treeSha: initialTreeSha } = snapshot;
    for (const up of uploads) {
      if (up.byteLength > MAX_GITHUB_BLOB_BYTES) {
        throw new Error(
          `File "${up.displayName}" (${(up.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds GitHub 45 MB API limit`
        );
      }
    }
    if (uploads.length === 0 && safeDeletes.length === 0) {
      return { commitSha: snapshot.commitSha };
    }

    const totalChunks = Math.max(
      1,
      Math.ceil((uploads.length + safeDeletes.length) / MAX_TREE_ENTRIES_PER_COMMIT)
    );
    const totalOps = uploads.length + totalChunks + 1;
    let completedOps = 0;

    // 1. Upload blobs with bounded concurrency
    const uploadedTreeEntries = new Array<{
      path: string;
      mode: '100644';
      type: 'blob';
      sha: string | null;
    }>(uploads.length);

    let cursor = 0;
    const workerCount = Math.min(UPLOAD_CONCURRENCY, Math.max(1, uploads.length));

    const runWorker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= uploads.length) break;
        const item = uploads[idx];

        const data = await readPublishFile(item);
        const payload = typeof data === 'string'
          ? { content: data, encoding: 'utf-8' }
          : { content: uint8ToBase64(data), encoding: 'base64' };

        const blobRes = await this.request<{ sha: string }>(
          'POST',
          `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/blobs`,
          payload
        );

        uploadedTreeEntries[idx] = {
          path: item.repoPath,
          mode: '100644',
          type: 'blob',
          sha: blobRes.json.sha,
        };

        completedOps++;
        onProgress?.(completedOps, totalOps, item.displayName);
      }
    };

    if (uploads.length > 0) {
      const results = await Promise.allSettled(Array.from({ length: workerCount }, () => runWorker()));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    }

    const deleteTreeEntries = safeDeletes.map((repoPath) => ({
      path: repoPath,
      mode: '100644' as const,
      type: 'blob' as const,
      sha: null,
    }));

    const allTreeEntries = [...uploadedTreeEntries, ...deleteTreeEntries];

    // 2. Build final Git tree (chained across 100-item tree slices when needed)
    let currentTreeSha = initialTreeSha;
    for (let c = 0; c < totalChunks; c++) {
      const slice = allTreeEntries.slice(
        c * MAX_TREE_ENTRIES_PER_COMMIT,
        (c + 1) * MAX_TREE_ENTRIES_PER_COMMIT
      );
      const chunkSuffix = totalChunks > 1 ? ` (${c + 1}/${totalChunks})` : '';

      const newTreeRes = await this.request<{ sha: string }>(
        'POST',
        `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/trees`,
        {
          base_tree: currentTreeSha,
          tree: slice,
        }
      );

      currentTreeSha = newTreeRes.json.sha;
      completedOps++;
      onProgress?.(completedOps, totalOps, `Tree${chunkSuffix}`);
    }

    // 3. Create one atomic commit and advance branch ref once
    const commitSha = await this.advanceBranch(snapshot.commitSha, currentTreeSha, message);
    onProgress?.(completedOps + 1, totalOps, 'Commit');
    return { commitSha };
  }

  async triggerSiteBuild(): Promise<string> {
    const { commitSha, treeSha } = await this.getBranchHead();
    return this.advanceBranch(commitSha, treeSha, 'chore(deploy): build site');
  }

  private async advanceBranch(parentSha: string, treeSha: string, message: string): Promise<string> {
    const newCommitRes = await this.request<{ sha: string }>(
      'POST',
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/commits`,
      {
        message,
        tree: treeSha,
        parents: [parentSha],
      }
    );

    await this.request(
      'PATCH',
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/git/refs/heads/${this.encodeBranchRef()}`,
      {
        sha: newCommitRes.json.sha,
        force: false,
      }
    );

    return newCommitRes.json.sha;
  }

  async readRepositoryFile(
    relativeRepoPath: string,
    ref = this.branch
  ): Promise<{ source: string; sha: string } | null> {
    const fullPath = this.validateJsonRepoPath(relativeRepoPath);
    try {
      const res = await this.request<{ content?: string; sha?: string; encoding?: string; type?: string }>(
        'GET',
        `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/${encodeRepoPathSegments(fullPath)}?ref=${encodeURIComponent(ref)}`
      );
      const { content, sha, encoding, type } = res.json ?? {};
      if (typeof content !== 'string' || typeof sha !== 'string' || !sha ||
        (encoding && encoding !== 'base64') || (type && type !== 'file')) {
        throw new Error('GitHub did not return a readable file.');
      }
      return { source: base64ToUtf8(content), sha };
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('GitHub API 404:')) return null;
      throw err;
    }
  }

  async readJsonSource(relativeRepoPath: string): Promise<{ source: string; sha: string } | null> {
    return this.readRepositoryFile(relativeRepoPath);
  }

  async readJsonFile<T>(relativeRepoPath: string): Promise<{ data: T | null; sha?: string }> {
    const file = await this.readJsonSource(relativeRepoPath);
    return file ? { data: JSON.parse(file.source) as T, sha: file.sha } : { data: null };
  }

  async writeJsonFile<T>(
    relativeRepoPath: string,
    data: T,
    commitMessage: string,
    expectedSha?: string | null
  ): Promise<{ sha?: string }> {
    const fullPath = this.validateJsonRepoPath(relativeRepoPath);
    let shaToUse = expectedSha;
    if (shaToUse === undefined) {
      const existing = await this.readJsonSource(relativeRepoPath);
      shaToUse = existing?.sha ?? null;
    }

    const formatted = `${JSON.stringify(data, null, 2)}\n`;
    const payload: Record<string, unknown> = {
      message: commitMessage,
      content: utf8ToBase64(formatted),
      branch: this.branch,
    };
    if (shaToUse) {
      payload.sha = shaToUse;
    }

    const res = await this.request<{ content?: { sha?: string } }>(
      'PUT',
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/${encodeRepoPathSegments(fullPath)}`,
      payload
    );
    return { sha: res.json?.content?.sha };
  }

  async writeSiteConfigWithAssets<T>(
    configPath: string,
    data: T,
    assets: SiteAsset[],
    message: string,
    expectedSha?: string | null
  ): Promise<void> {
    if (configPath !== 'site.config.json' || assets.some((asset) => !isVersionedSiteAssetPath(asset.path))) {
      throw new Error('Invalid site publishing path.');
    }
    const snapshot = await this.getBranchHead();
    const current = await this.readRepositoryFile(configPath, snapshot.commitSha);
    if (expectedSha !== undefined && (current?.sha ?? null) !== expectedSha) {
      throw new Error('The website configuration changed. Read it again before publishing.');
    }
    const content = JSON.stringify(data, null, 2) + '\n';
    await this.commitFiles(snapshot, [
      ...assets.map(({ path, bytes }) => ({
        repoPath: this.prefix + path, bytes, byteLength: bytes.byteLength, displayName: path,
      })),
      {
        repoPath: this.prefix + configPath, content,
        byteLength: new TextEncoder().encode(content).byteLength, displayName: configPath,
      },
    ], [], message);
  }
}
