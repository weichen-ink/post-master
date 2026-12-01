import { Platform } from 'obsidian';
import { MANAGED_COLLECTION_DIRS, NOTE_EXTENSIONS } from '../constants';
import type { ContentCollection, ProgressReporter } from '../types';
import type { AtomicUploadInput, RemoteTreeEntry } from './github-client';
import { computeGitBlobSha1 } from './hash';
import { classifyManagedRepoPath, normalizeContentBaseDir } from './url-helper';

import { isVersionedSiteAssetPath, readPublishFile, type SiteAsset } from './publish-file';

interface FileInfo {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
  nlink: number;
}

interface NodeFsPromises {
  lstat(p: string): Promise<FileInfo>;
  realpath(p: string): Promise<string>;
  rename(source: string, target: string): Promise<void>;
  link(source: string, target: string): Promise<void>;
  mkdtemp(prefix: string): Promise<string>;
  rmdir(p: string): Promise<void>;
  readdir(p: string, opts: { withFileTypes: true }): Promise<Array<{ name: string; isFile(): boolean; isDirectory(): boolean }>>;
  readFile(p: string): Promise<Uint8Array>;
  writeFile(p: string, data: string | Uint8Array, enc?: string | { encoding: string; flag: string }): Promise<void>;
  mkdir(p: string, opts?: { recursive?: boolean }): Promise<void>;
  unlink(p: string): Promise<void>;
}

interface NodePath {
  join(...parts: string[]): string;
  dirname(p: string): string;
  resolve(...parts: string[]): string;
  sep: string;
}

function loadDesktopNodeApis(): { fs: NodeFsPromises; path: NodePath } {
  if (Platform?.isMobile) {
    throw new Error('Local directory export is only supported on Desktop.');
  }
  // Indirect dynamic require so mobile bundles never evaluate Node builtins at plugin load time
  const winReq = (typeof window !== 'undefined'
    ? (window as unknown as { require?: (id: string) => unknown }).require
    : undefined);
  const req: ((id: string) => unknown) | undefined =
    typeof winReq === 'function'
      ? winReq
      : typeof require === 'function'
        ? require
        : undefined;

  if (!req) {
    throw new Error('Node.js filesystem API is unavailable in this environment.');
  }

  const fs = req('fs/promises') as NodeFsPromises;
  const path = req('path') as NodePath;
  return { fs, path };
}

function missingFile(error: unknown): boolean {
  return (error as { code?: string })?.code === 'ENOENT';
}

async function unlinkIfPresent(fs: NodeFsPromises, file: string): Promise<void> {
  try {
    await fs.unlink(file);
  } catch (error) {
    if (!missingFile(error)) throw error;
  }
}

function isProtectedSystemFilename(filename: string): boolean {
  return filename.startsWith('.') || filename.startsWith('_');
}

export class LocalTemplateBackend {
  readonly rootDir: string;
  readonly prefix: string;

  constructor(rootDir: string, contentBaseDir = '') {
    this.rootDir = rootDir.trim();
    this.prefix = normalizeContentBaseDir(contentBaseDir);
  }

  private async openRoot() {
    if (!this.rootDir) throw new Error('Local template folder path is empty');
    const { fs, path } = loadDesktopNodeApis();
    const requested = path.resolve(this.rootDir);
    const info = await fs.lstat(requested);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Select a local template directory.');
    return { fs, path, root: await fs.realpath(requested) };
  }

  async validateDirectory(): Promise<void> {
    await this.openRoot();
  }

  private async resolveContainedPath(
    backend: Awaited<ReturnType<LocalTemplateBackend['openRoot']>>,
    relPath: string,
    targetType: 'file' | 'directory' = 'file'
  ): Promise<string> {
    const { fs, path, root } = backend;
    const segments = relPath.split('/');
    if (/[\\:]/.test(relPath) || relPath.includes('\0') || segments.some((segment) => !segment || segment === '.' ||
        segment === '..' || /[. ]$/.test(segment) || segment.toLowerCase() === '.git')) {
      throw new Error('Security guard blocked invalid local path: ' + relPath);
    }
    const candidate = path.resolve(root, ...segments);
    if (!candidate.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) {
      throw new Error('Security guard blocked path outside the template: ' + relPath);
    }
    for (let index = 0; index < segments.length; index++) {
      const current = path.join(root, ...segments.slice(0, index + 1));
      let info: FileInfo;
      try {
        info = await fs.lstat(current);
      } catch (error) {
        if (missingFile(error)) break;
        throw error;
      }
      const directory = index < segments.length - 1 || targetType === 'directory';
      if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1)) {
        throw new Error('Security guard blocked unsupported file or link: ' + relPath);
      }
    }
    return candidate;
  }

  private async replaceFile(
    backend: Awaited<ReturnType<LocalTemplateBackend['openRoot']>>,
    relPath: string,
    data: string | Uint8Array,
    expectedSha?: string | null
  ): Promise<void> {
    const { fs, path } = backend;
    const target = await this.resolveContainedPath(backend, relPath);
    const parent = path.dirname(target);
    await fs.mkdir(parent, { recursive: true });
    await this.resolveContainedPath(backend, relPath);
    const temporaryDir = await fs.mkdtemp(path.join(parent, '.post-master-'));
    const temporaryFile = path.join(temporaryDir, 'file');
    try {
      await fs.writeFile(temporaryFile, data, { encoding: 'utf8', flag: 'wx' });
      await this.resolveContainedPath(backend, relPath);
      if (expectedSha !== undefined) {
        const existing = await this.readSource(backend, relPath);
        if ((existing?.sha ?? null) !== expectedSha) {
          throw new Error('The local file changed. Read it again before publishing: ' + relPath);
        }
      }
      if (expectedSha === null) await fs.link(temporaryFile, target);
      else await fs.rename(temporaryFile, target);
    } finally {
      await unlinkIfPresent(fs, temporaryFile);
      await fs.rmdir(temporaryDir);
    }
  }

  classifyManagedRepoPath(repoPath: string): {
    collection: ContentCollection;
    filename: string;
    isNote: boolean;
  } | null {
    return classifyManagedRepoPath(repoPath, this.prefix);
  }

  async getManagedTree(): Promise<Map<string, RemoteTreeEntry>> {
    const backend = await this.openRoot();
    const { fs } = backend;
    const entries = new Map<string, RemoteTreeEntry>();
    const collections: ContentCollection[] = ['posts', 'pages', 'books'];

    for (const col of collections) {
      const relDir = `${this.prefix}${MANAGED_COLLECTION_DIRS[col]}`;
      const absDir = await this.resolveContainedPath(backend, relDir, 'directory');

      let dirItems: Array<{ name: string; isFile(): boolean; isDirectory(): boolean }> = [];
      try {
        dirItems = await fs.readdir(absDir, { withFileTypes: true });
      } catch (error) {
        if (missingFile(error)) continue;
        throw error;
      }

      for (const item of dirItems) {
        if (!item.isFile() || isProtectedSystemFilename(item.name)) continue;
        const repoPath = `${relDir}/${item.name}`;
        if (!this.classifyManagedRepoPath(repoPath)) continue;
        const absFile = await this.resolveContainedPath(backend, repoPath);
        const rawBytes = new Uint8Array(await fs.readFile(absFile));
        const sha = computeGitBlobSha1(rawBytes);
        const ext = item.name.includes('.') ? item.name.split('.').pop()!.toLowerCase() : '';

        entries.set(repoPath, {
          path: repoPath,
          sha,
          size: rawBytes.byteLength,
          collection: col,
          isNote: NOTE_EXTENSIONS.has(ext),
        });
      }
    }

    return entries;
  }

  async applyAtomicChanges(params: {
    uploads: AtomicUploadInput[];
    deletes: string[];
    onProgress?: ProgressReporter;
    applied?: { uploads: AtomicUploadInput[]; deletes: string[] };
  }): Promise<void> {
    const backend = await this.openRoot();
    const { fs } = backend;
    const { uploads, deletes, onProgress, applied } = params;

    for (const up of uploads) {
      if (this.classifyManagedRepoPath(up.repoPath) === null) {
        throw new Error(
          `Security guard blocked local write outside managed src/content directories: "${up.repoPath}"`
        );
      }
    }

    const safeDeletes = deletes.filter((p) => this.classifyManagedRepoPath(p) !== null);
    if (safeDeletes.length !== deletes.length) {
      throw new Error('Security guard blocked deletion outside managed src/content directories');
    }

    for (const relPath of [...uploads.map((file) => file.repoPath), ...safeDeletes]) {
      await this.resolveContainedPath(backend, relPath);
    }
    const total = uploads.length + safeDeletes.length;
    let done = 0;

    for (const up of uploads) {
      await this.replaceFile(backend, up.repoPath, await readPublishFile(up));
      applied?.uploads.push(up);
      onProgress?.(++done, total, up.displayName);
    }

    for (const relPath of safeDeletes) {
      await unlinkIfPresent(fs, await this.resolveContainedPath(backend, relPath));
      applied?.deletes.push(relPath);
      onProgress?.(++done, total, relPath.split('/').pop() || relPath);
    }
  }

  private async readSource(
    backend: Awaited<ReturnType<LocalTemplateBackend['openRoot']>>,
    relPath: string
  ): Promise<{ source: string; sha: string } | null> {
    const file = await this.resolveContainedPath(backend, relPath);
    try {
      const bytes = await backend.fs.readFile(file);
      return { source: new TextDecoder().decode(bytes), sha: computeGitBlobSha1(bytes) };
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
  }

  async readJsonSource(relativeRepoPath: string): Promise<{ source: string; sha: string } | null> {
    return this.readSource(await this.openRoot(), this.prefix + relativeRepoPath);
  }

  async readJsonFile<T>(relativeRepoPath: string): Promise<T | null> {
    const file = await this.readJsonSource(relativeRepoPath);
    return file ? JSON.parse(file.source) as T : null;
  }

  async writeJsonFile<T>(relativeRepoPath: string, data: T, expectedSha?: string | null): Promise<void> {
    await this.replaceFile(await this.openRoot(), this.prefix + relativeRepoPath,
      JSON.stringify(data, null, 2) + '\n', expectedSha);
  }

  async writeSiteConfigWithAssets<T>(configPath: string, data: T, assets: SiteAsset[], expectedSha?: string | null): Promise<void> {
    if (configPath !== 'site.config.json' || assets.some((asset) => !isVersionedSiteAssetPath(asset.path))) {
      throw new Error('Invalid site publishing path.');
    }
    const backend = await this.openRoot();
    const config = this.prefix + configPath;
    const current = await this.readSource(backend, config);
    if (expectedSha !== undefined && (current?.sha ?? null) !== expectedSha) {
      throw new Error('The local website configuration changed. Read it again before publishing.');
    }
    // A previous config keeps referencing its existing files even if the operation is interrupted.
    for (const { path, bytes } of assets) {
      const destination = this.prefix + path;
      const sha = computeGitBlobSha1(bytes);
      try {
        await this.replaceFile(backend, destination, bytes, null);
      } catch (error) {
        if ((await this.readSource(backend, destination))?.sha !== sha) throw error;
      }
    }
    await this.replaceFile(backend, config, JSON.stringify(data, null, 2) + '\n', expectedSha);
  }
}
