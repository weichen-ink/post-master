import { GitHubApiClient, type GitTreeChange, type GitTreeFile } from './github-client';
import { computeGitBlobSha1 } from './hash';

export const TEMPLATE_REPOSITORY = 'weichen-ink/post-master-template';
export const TEMPLATE_URL = 'https://github.com/' + TEMPLATE_REPOSITORY;
const VERSION_FILE = '.post-master-template-version';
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
  | { kind: 'current' | 'available'; installed: string; latest: Release; prUrl?: string }
  | { kind: 'failed'; error: string };

export class TemplateConflict extends Error {
  constructor(readonly paths: string[]) {
    super('Local changes overlap the template update.');
  }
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

function updateBranchPrefix(client: GitHubApiClient, release: Release): string {
  const key = computeGitBlobSha1(JSON.stringify([client.branch, client.prefix, release.tag])).slice(0, 12);
  return `post-master/template-${release.version}-${key}-`;
}

const SUMMARY_LIST_LIMIT = 30;

function changeSummary(
  changes: GitTreeChange[],
  prefix: string,
  target: Map<string, GitTreeFile>,
): string {
  const groups = { added: [] as string[], modified: [] as string[], removed: [] as string[] };
  for (const change of changes) {
    const path = change.path.slice(prefix.length);
    if (!change.sha) groups.removed.push(path);
    else if (target.has(change.path)) groups.modified.push(path);
    else groups.added.push(path);
  }
  const lines = [
    '**Summary:** ' + groups.added.length + ' added, ' + groups.modified.length +
      ' modified, ' + groups.removed.length + ' removed.\n',
  ];
  for (const [label, paths] of Object.entries(groups)) {
    if (!paths.length) continue;
    lines.push('<details><summary>' + label + ' (' + paths.length + ')</summary>\n');
    for (const path of paths.sort().slice(0, SUMMARY_LIST_LIMIT)) lines.push('- `' + path + '`');
    if (paths.length > SUMMARY_LIST_LIMIT) {
      lines.push('- … and ' + (paths.length - SUMMARY_LIST_LIMIT) + ' more');
    }
    lines.push('\n</details>\n');
  }
  return lines.join('\n');
}

export class TemplateUpdater {
  private cache = new Map<string, { status: TemplateStatus; checkedAt: number }>();
  private checks = new Map<string, Promise<TemplateStatus>>();
  private updates = new Map<string, Promise<string>>();

  constructor(private readonly source = PUBLIC_CLIENT) {}

  getCachedStatus(client: GitHubApiClient | null): TemplateStatus | null {
    if (!client) return null;
    return this.cache.get(this.key(client))?.status ?? null;
  }

  check(client: GitHubApiClient | null, force = false): Promise<TemplateStatus> {
    if (!client) return Promise.resolve({ kind: 'unconfigured' });
    const key = this.key(client);
    const pending = this.checks.get(key);
    if (pending) return pending;
    const cached = this.cache.get(key);
    if (!force && cached && Date.now() - cached.checkedAt < CHECK_INTERVAL_MS) {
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

  update(client: GitHubApiClient, expected: Release): Promise<string> {
    const key = this.key(client);
    const pending = this.updates.get(key);
    if (pending) return pending;
    const update = this.openUpdate(client, expected).finally(() => {
      this.updates.delete(key);
      this.cache.delete(key);
    });
    this.updates.set(key, update);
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

  private async openUpdate(client: GitHubApiClient, expected: Release): Promise<string> {
    const snapshot = await client.getBranchHead();
    const [latest, installed] = await Promise.all([this.latest(), this.installed(client, snapshot.commitSha)]);
    if (!installed || !latest || latest.tag !== expected.tag || !isNewer(latest.version, installed)) {
      throw new Error('The available update changed. Check for updates again.');
    }

    const branchPrefix = updateBranchPrefix(client, latest);
    const existing = await client.findOpenTemplateUpdate(branchPrefix);
    if (existing) return existing;
    const branch = branchPrefix + snapshot.commitSha.slice(0, 16);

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
    const conflicts: string[] = [];
    const changes: GitTreeChange[] = [];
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
      const parts = targetPath.split('/');
      const blockedParent = parts.slice(1).some((_, index) => {
        const parent = target.get(parts.slice(0, index + 1).join('/'));
        return parent && parent.type !== 'tree';
      });
      const unmodified = path === VERSION_FILE
        ? isRegularFile(current)
        : sameFile(current, previous);
      if (blockedParent || !isRegularFile(previous) || !isRegularFile(next) || !unmodified) {
        conflicts.push(path);
        continue;
      }
      changes.push({ path: targetPath, mode: (next ?? previous)!.mode, type: 'blob', sha: next?.sha ?? null });
    }
    if (conflicts.length) throw new TemplateConflict(conflicts);
    if (changes.length === 0) throw new Error('No template changes to apply.');

    const blobs = [...new Set(changes.flatMap(({ sha }) => sha ? [sha] : []))];
    for (const sha of blobs) await client.copyBlobFrom(this.source, sha);
    const title = 'Update Post Master template to v' + latest.version;
    const releaseUrl = TEMPLATE_URL + '/releases/tag/' + encodeURIComponent(latest.tag);
    return client.createUpdatePullRequest(snapshot, changes, branch, title,
      'Updates the website template from v' + installed + ' to v' + latest.version +
      '. Review the template changes before merging.\n\n' +
      changeSummary(changes, client.prefix, target) +
      '\n[Release notes](' + releaseUrl + ')');
  }
}
