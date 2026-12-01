import { Platform } from 'obsidian';
import { MANAGED_COLLECTION_DIRS, NOTE_EXTENSIONS } from '../constants';
import type { ContentCollection, ProgressReporter } from '../types';
import type { AtomicUploadInput, RemoteTreeEntry } from './github-client';
import { computeGitBlobSha1 } from './hash';
import { classifyManagedRepoPath, normalizeContentBaseDir } from './url-helper';

interface NodeFsPromises {
  stat(p: string): Promise<{ isDirectory(): boolean; size: number }>;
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

  private resolveContainedPath(pathMod: NodePath, relRepoPath: string): string {
    if (!relRepoPath || relRepoPath.includes('\\') || relRepoPath.includes('\0')) {
      throw new Error(`Security guard blocked invalid local path: "${relRepoPath}"`);
    }
    const segments = relRepoPath.split('/').filter(Boolean);
    if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
      throw new Error(`Security guard blocked traversal in local path: "${relRepoPath}"`);
    }
    const resolvedRoot = pathMod.resolve(this.rootDir);
    const resolvedTarget = pathMod.resolve(resolvedRoot, ...segments);
    const rootWithSep = resolvedRoot.endsWith(pathMod.sep)
      ? resolvedRoot
      : `${resolvedRoot}${pathMod.sep}`;

    if (!resolvedTarget.startsWith(rootWithSep)) {
      throw new Error(`Security guard blocked write outside local template root: "${relRepoPath}"`);
    }
    return resolvedTarget;
  }

  async validateDirectory(): Promise<void> {
    if (!this.rootDir) {
      throw new Error('Local template folder path is empty');
    }
    const { fs, path } = loadDesktopNodeApis();
    const st = await fs.stat(path.resolve(this.rootDir));
    if (!st.isDirectory()) {
      throw new Error(`Not a directory: ${this.rootDir}`);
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
    await this.validateDirectory();
    const { fs, path } = loadDesktopNodeApis();
    const entries = new Map<string, RemoteTreeEntry>();
    const collections: ContentCollection[] = ['posts', 'pages', 'books'];

    for (const col of collections) {
      const relDir = `${this.prefix}${MANAGED_COLLECTION_DIRS[col]}`;
      const absDir = this.resolveContainedPath(path, relDir);

      let dirItems: Array<{ name: string; isFile(): boolean; isDirectory(): boolean }> = [];
      try {
        dirItems = await fs.readdir(absDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const item of dirItems) {
        if (!item.isFile() || isProtectedSystemFilename(item.name)) continue;
        const repoPath = `${relDir}/${item.name}`;
        if (!this.classifyManagedRepoPath(repoPath)) continue;
        const absFile = this.resolveContainedPath(path, repoPath);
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
  }): Promise<void> {
    await this.validateDirectory();
    const { fs, path } = loadDesktopNodeApis();
    const { uploads, deletes, onProgress } = params;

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

    const total = uploads.length + safeDeletes.length;
    let done = 0;

    for (const up of uploads) {
      const absTarget = this.resolveContainedPath(path, up.repoPath);
      await fs.mkdir(path.dirname(absTarget), { recursive: true });
      if (up.content !== undefined) {
        await fs.writeFile(absTarget, up.content, 'utf8');
      } else if (up.bytes) {
        await fs.writeFile(absTarget, up.bytes);
      }
      done++;
      onProgress?.(done, Math.max(1, total), up.displayName);
    }

    for (const delPath of safeDeletes) {
      const absTarget = this.resolveContainedPath(path, delPath);
      try {
        await fs.unlink(absTarget);
      } catch {
        // ignore if already removed
      }
      done++;
      onProgress?.(done, Math.max(1, total), delPath.split('/').pop() || delPath);
    }
  }

  async readJsonSource(relativeRepoPath: string): Promise<{ source: string; sha: string } | null> {
    await this.validateDirectory();
    const { fs, path } = loadDesktopNodeApis();
    const absFile = this.resolveContainedPath(path, this.prefix + relativeRepoPath);
    try {
      const bytes = await fs.readFile(absFile);
      return { source: new TextDecoder().decode(bytes), sha: computeGitBlobSha1(bytes) };
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return null;
      throw error;
    }
  }

  async readJsonFile<T>(relativeRepoPath: string): Promise<T | null> {
    const file = await this.readJsonSource(relativeRepoPath);
    return file ? JSON.parse(file.source) as T : null;
  }

  async writeJsonFile<T>(relativeRepoPath: string, data: T, expectedSha?: string | null): Promise<void> {
    await this.validateDirectory();
    const { fs, path } = loadDesktopNodeApis();
    const absFile = this.resolveContainedPath(path, this.prefix + relativeRepoPath);
    await fs.mkdir(path.dirname(absFile), { recursive: true });
    const current = await this.readJsonSource(relativeRepoPath);
    if (expectedSha !== undefined && (current?.sha ?? null) !== expectedSha) {
      throw new Error('The local site configuration changed. Read the site settings and try again.');
    }

    const text = JSON.stringify(data, null, 2) + '\n';
    await fs.writeFile(absFile, text, { encoding: 'utf8', flag: current ? 'w' : 'wx' });
  }

  async writeSiteAssetFile(relativeAssetPath: string, bytes: Uint8Array): Promise<void> {
    await this.validateDirectory();
    if (!/^src\/assets\/(?:site-logo|watermark\/wm-(?:light|dark))\.(?:png|jpe?g|webp|svg)$/i.test(relativeAssetPath)) {
      throw new Error(`Security guard blocked site asset write: "${relativeAssetPath}"`);
    }
    const { fs, path } = loadDesktopNodeApis();
    const absFile = this.resolveContainedPath(path, this.prefix + relativeAssetPath);
    await fs.mkdir(path.dirname(absFile), { recursive: true });
    await fs.writeFile(absFile, bytes);
  }
}
