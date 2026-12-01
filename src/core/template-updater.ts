import { GitHubApiClient, PublishBranchChanged, type GitSnapshot, type GitTreeChange, type GitTreeFile } from './github-client';
import { computeGitBlobSha1 } from './hash';

export const TEMPLATE_REPOSITORY = 'weichen-ink/post-master-template';
export const TEMPLATE_URL = 'https://github.com/' + TEMPLATE_REPOSITORY;
export const VERSION_FILE = '.post-master-template-version';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const VERSION_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ROOT_FILES = new Set([
  VERSION_FILE, 'astro.config.mjs', 'package.json', 'package-lock.json', 'tsconfig.json',
  'src/content.config.ts', 'src/i18n.ts', 'src/site.config.ts',
]);
const TEMPLATE_FOLDERS = /^(scripts|src\/(components|layouts|pages|plugins|styles|utils))\//;
const [templateOwner, templateRepo] = TEMPLATE_REPOSITORY.split('/');
const PUBLIC_CLIENT = new GitHubApiClient({
  owner: templateOwner, repo: templateRepo, branch: 'main', token: '',
});

type Release = { version: string; tag: string };
export type TemplateStatus =
  | { kind: 'unconfigured' | 'no-release' }
  | { kind: 'unknown'; latest: Release }
  | { kind: 'current'; installed: string; latest: Release }
  | { kind: 'available'; installed: string; latest: Release; prUrl?: string }
  | { kind: 'failed'; error: string };

export class TemplatePathBlocked extends Error {
  constructor(readonly paths: string[]) {
    super('Some template paths do not point to regular files.');
  }
}

export class TemplatePreviewExpired extends Error {
  constructor() {
    super('The site branch or template release changed. Preview the update again.');
  }
}

export type ChangeKind = 'added' | 'modified' | 'removed';

export interface TemplateFileChange {
  change: GitTreeChange;
  current?: GitTreeFile;
  path: string;
  kind: ChangeKind;
  customized: boolean;
}

export interface TemplateUpdatePreview {
  kind: 'preview';
  targetKey: string;
  snapshot: GitSnapshot;
  releaseCommit: string;
  installed: string;
  latest: Release;
  files: TemplateFileChange[];
}

function version(value: string): string | null {
  const match = VERSION_PATTERN.exec(value.trim());
  return match && match.slice(1).every((part) => Number.isSafeInteger(Number(part)))
    ? match.slice(1).join('.')
    : null;
}

function isNewer(latest: string, installed: string): boolean {
  const current = installed.split('.').map(Number);
  const remote = latest.split('.').map(Number);
  const difference = remote.findIndex((part, index) => part !== current[index]);
  return difference !== -1 && remote[difference] > current[difference];
}

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isTemplateFile(path: string): boolean {
  return !path.includes('\\') && !hasControlChars(path) &&
    path.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git') &&
    (ROOT_FILES.has(path) || TEMPLATE_FOLDERS.test(path));
}

function sameFile(left?: GitTreeFile, right?: GitTreeFile): boolean {
  return left?.sha === right?.sha && left?.mode === right?.mode && left?.type === right?.type;
}

function isRegularFile(file?: GitTreeFile): boolean {
  return !file || (file.type === 'blob' && (file.mode === '100644' || file.mode === '100755'));
}

function filesByPath(tree: GitTreeFile[]) {
  return new Map(tree.map((entry) => [entry.path, entry]));
}

function hasBlockedParent(tree: Map<string, GitTreeFile>, path: string): boolean {
  const parts = path.split('/');
  return parts.slice(1).some((_, index) => {
    const parent = tree.get(parts.slice(0, index + 1).join('/'));
    return parent !== undefined && parent.type !== 'tree';
  });
}

function updateBranchPrefix(client: GitHubApiClient, release: Release): string {
  const key = computeGitBlobSha1(JSON.stringify([client.branch, client.prefix, release.tag])).slice(0, 12);
  return `post-master/template-${release.version}-${key}-`;
}

const SUMMARY_LIST_LIMIT = 30;

function changeSummary(files: TemplateFileChange[]): string {
  const groups = { added: 0, modified: 0, removed: 0 };
  for (const file of files) groups[file.kind]++;
  const lines = [
    `**Summary:** ${groups.added} added, ${groups.modified} modified, ${groups.removed} removed.\n`,
  ];
  const customized = files.filter((file) => file.customized);
  if (customized.length) {
    lines.push(`The update replaces, restores, or removes ${customized.length} customized template files.\n`);
  }
  lines.push('<details><summary>Files changed</summary>\n');
  for (const file of files.slice(0, SUMMARY_LIST_LIMIT)) {
    const ticks = '`'.repeat(1 + Math.max(0, ...(file.path.match(/`+/g) ?? []).map((run) => run.length)));
    const path = ticks.length === 1 ? file.path : ' ' + file.path + ' ';
    lines.push(`- ${ticks}${path}${ticks} · ${file.kind}${file.customized ? ' (customized)' : ''}`);
  }
  if (files.length > SUMMARY_LIST_LIMIT) lines.push(`- … and ${files.length - SUMMARY_LIST_LIMIT} more`);
  lines.push('\n</details>\n');
  return lines.join('\n');
}

export class TemplateUpdater {
  private cache = new Map<string, { status: TemplateStatus; checkedAt: number }>();
  private checks = new Map<string, Promise<TemplateStatus>>();
  private updates = new Map<string, { preview: TemplateUpdatePreview; promise: Promise<string> }>();

  constructor(private readonly source = PUBLIC_CLIENT) {}

  getCachedStatus(client: GitHubApiClient | null): TemplateStatus | null {
    if (!client) return null;
    return this.cache.get(this.key(client))?.status ?? null;
  }

  check(client: GitHubApiClient | null, force = false, maxAge = CHECK_INTERVAL_MS): Promise<TemplateStatus> {
    if (!client) return Promise.resolve({ kind: 'unconfigured' });
    const key = this.key(client);
    const pending = this.checks.get(key);
    if (pending) return pending;
    const cached = this.cache.get(key);
    if (!force && cached && Date.now() - cached.checkedAt < maxAge) {
      return Promise.resolve(cached.status);
    }
    const check = this.readStatus(client).catch((error: unknown): TemplateStatus => ({
      kind: 'failed',
      error: error instanceof Error ? error.message : String(error),
    })).then((status) => {
      this.cache.set(key, { status, checkedAt: Date.now() });
      return status;
    }).finally(() => this.checks.delete(key));
    this.checks.set(key, check);
    return check;
  }

  update(client: GitHubApiClient, preview: TemplateUpdatePreview): Promise<string> {
    const key = this.key(client);
    if (key !== preview.targetKey) return Promise.reject(new TemplatePreviewExpired());
    const pending = this.updates.get(key);
    if (pending) {
      const samePreview = pending.preview.snapshot.commitSha === preview.snapshot.commitSha &&
        pending.preview.releaseCommit === preview.releaseCommit;
      return samePreview ? pending.promise : Promise.reject(new TemplatePreviewExpired());
    }
    const update = this.openUpdate(client, preview).finally(() => {
      this.updates.delete(key);
      this.cache.delete(key);
    });
    this.updates.set(key, { preview, promise: update });
    return update;
  }

  private key(target: GitHubApiClient): string {
    return JSON.stringify([target.owner.toLowerCase(), target.repo.toLowerCase(), target.branch, target.prefix]);
  }

  private async latest(): Promise<Release | null> {
    const tag = await this.source.getLatestReleaseTag();
    const latestVersion = tag ? version(tag) : null;
    return latestVersion && tag ? { version: latestVersion, tag } : null;
  }

  private async installed(client: GitHubApiClient, ref?: string): Promise<string | null> {
    const file = await client.readRepositoryFile(VERSION_FILE, ref);
    return file ? version(file.source) : null;
  }

  private async readStatus(client: GitHubApiClient): Promise<TemplateStatus> {
    const [latest, installed] = await Promise.all([this.latest(), this.installed(client)]);
    if (!latest) return { kind: 'no-release' };
    if (!installed) return { kind: 'unknown', latest };
    if (!isNewer(latest.version, installed)) return { kind: 'current', installed, latest };
    const prUrl = await client.findOpenTemplateUpdate(updateBranchPrefix(client, latest)).catch((error: unknown) => {
      if (error instanceof Error && /^GitHub API (403|404):/.test(error.message)) return null;
      throw error;
    });
    return { kind: 'available', installed, latest, prUrl: prUrl ?? undefined };
  }

  async preview(client: GitHubApiClient, expected: Release): Promise<TemplateUpdatePreview | { kind: 'pending'; prUrl: string }> {
    const snapshot = await client.getBranchHead();
    const [latest, installed] = await Promise.all([this.latest(), this.installed(client, snapshot.commitSha)]);
    if (!installed || !latest || latest.tag !== expected.tag || !isNewer(latest.version, installed)) {
      throw new TemplatePreviewExpired();
    }

    const existing = await client.findOpenTemplateUpdate(updateBranchPrefix(client, latest));
    if (existing) return { kind: 'pending', prUrl: existing };

    const tagged = await this.source.getReleaseCommit(latest.tag);
    const baseline = await this.source.getReleaseCommit('v' + installed).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.startsWith('GitHub API 404:')) throw error;
      return this.source.getReleaseCommit(installed);
    });
    const [baselineTree, latestTree, targetTree, releasedMarker] = await Promise.all([
      this.source.getFullTree(baseline),
      this.source.getFullTree(tagged),
      client.getFullTree(snapshot),
      this.installed(this.source, tagged.commitSha),
    ]);
    if (releasedMarker !== latest.version) throw new Error('The template release has an invalid version file.');

    const before = filesByPath(baselineTree);
    const after = filesByPath(latestTree);
    const target = filesByPath(targetTree);
    const blocked: string[] = [];
    const files: TemplateFileChange[] = [];
    const paths = new Set([...before.keys(), ...after.keys()]);
    for (const path of paths) {
      if (!isTemplateFile(path)) continue;
      const previous = before.get(path);
      const next = after.get(path);
      if ((!previous || previous.type === 'tree') && (!next || next.type === 'tree')) continue;
      if (sameFile(previous, next)) continue;

      const targetPath = client.prefix + path;
      const current = target.get(targetPath);
      if (sameFile(current, next)) continue;
      if (hasBlockedParent(target, targetPath) || !isRegularFile(previous) || !isRegularFile(next) || !isRegularFile(current)) {
        blocked.push(path);
        continue;
      }
      files.push({
        change: { path: targetPath, mode: (next ?? previous)!.mode, type: 'blob', sha: next?.sha ?? null },
        current,
        path,
        kind: !next ? 'removed' : current ? 'modified' : 'added',
        customized: path !== VERSION_FILE && !sameFile(current, previous),
      });
    }
    if (blocked.length) throw new TemplatePathBlocked(blocked.sort());
    if (files.length === 0) throw new Error('No template changes to apply.');
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { kind: 'preview', targetKey: this.key(client), snapshot, releaseCommit: tagged.commitSha, installed, latest, files };
  }

  private async openUpdate(client: GitHubApiClient, preview: TemplateUpdatePreview): Promise<string> {
    const { latest, installed, releaseCommit, files } = preview;
    const branchPrefix = updateBranchPrefix(client, latest);
    const existing = await client.findOpenTemplateUpdate(branchPrefix);
    if (existing) return existing;

    const [base, available] = await Promise.all([this.getApprovedBase(client, preview), this.latest()]);
    if (available?.tag !== latest.tag) {
      throw new TemplatePreviewExpired();
    }
    const tagged = await this.source.getReleaseCommit(latest.tag);
    if (tagged.commitSha !== releaseCommit) throw new TemplatePreviewExpired();

    const changes = files.map(({ change }) => change);
    const blobs = [...new Set(changes.flatMap(({ sha }) => sha ? [sha] : []))];
    for (const sha of blobs) await client.copyBlobFrom(this.source, sha);
    const title = 'Update Post Master template to v' + latest.version;
    const releaseUrl = TEMPLATE_URL + '/releases/tag/' + encodeURIComponent(latest.tag);
    const body = 'Updates the website template from v' + installed + ' to v' + latest.version +
      '. Review the template changes before merging.\n\n' +
      changeSummary(files) +
      '\n[Release notes](' + releaseUrl + ')';
    const create = (snapshot: GitSnapshot) => client.createUpdatePullRequest(
      snapshot, changes, branchPrefix + snapshot.commitSha.slice(0, 16), title, body,
    );
    try {
      return await create(base);
    } catch (error) {
      if (!(error instanceof PublishBranchChanged)) throw error;
      const current = await this.getApprovedBase(client, preview);
      return create(current);
    }
  }

  private async getApprovedBase(client: GitHubApiClient, preview: TemplateUpdatePreview): Promise<GitSnapshot> {
    const latest = await client.getBranchHead();
    if (latest.commitSha !== preview.snapshot.commitSha) {
      const tree = filesByPath(await client.getFullTree(latest));
      for (const { change, current } of preview.files) {
        if (!sameFile(tree.get(change.path), current) || hasBlockedParent(tree, change.path)) {
          throw new TemplatePreviewExpired();
        }
      }
    }
    return latest;
  }
}
