import type { App, TFile } from 'obsidian';
import {
  ATTACHMENT_EXTENSIONS,
  MANAGED_COLLECTION_DIRS,
  MAX_GITHUB_BLOB_BYTES,
  NOTE_EXTENSIONS,
} from '../constants';
import type {
  ContentCollection,
  ProgressReporter,
  ScannedAssetItem,
  ScannedNoteItem,
  ScanWarning,
  VaultScanResult,
} from '../types';
import { isNoteMarkedShared, parseNoteFrontmatter, resolveNoteCollection } from './frontmatter';
import { computeGitBlobSha1, stringToUtf8Bytes } from './hash';
import { buildContentPath, normalizeContentBaseDir, resolveNoteSlug } from './url-helper';

/**
 * Strip fenced code blocks (``` and ~~~), multi-backtick inline code (`` `...` ``),
 * and Obsidian `%% comments %%` in a single pass so code spans containing `%%`
 * or tutorial examples never trigger false attachment extraction.
 */
export function stripNonRenderableRegions(body: string): string {
  const lines = body.split(/\r?\n/);
  const keptLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        continue;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*$/.test(line)
      ) {
        inFence = false;
        continue;
      }
    }
    if (!inFence) {
      keptLines.push(line);
    }
  }

  return keptLines
    .join('\n')
    .replace(/(`+)([\s\S]*?)\1|%%[\s\S]*?%%/g, '');
}

function cleanRawLinkTarget(raw: string): string {
  let ref = raw.trim();
  if (!ref) return '';

  // Unwrap [[wiki|alias]] or [label](url) if nested inside shortcode/frontmatter attributes
  const wikiWrap = ref.match(/^\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/);
  if (wikiWrap) {
    ref = wikiWrap[1].trim();
  } else {
    const mdWrap = ref.match(/^\[[^\]]*\]\(([\s\S]+)\)$/);
    if (mdWrap) {
      ref = mdWrap[1].trim();
    }
  }

  // Strip trailing table-escaped backslashes (e.g. ![[img.png\|300]])
  ref = ref.replace(/\\+$/g, '').trim();

  if (ref.startsWith('<') && ref.includes('>')) {
    const closeAngle = ref.indexOf('>');
    ref = ref.slice(1, closeAngle).trim();
  } else {
    // Remove optional title suffix in standard markdown links: path.png "title"
    ref = ref.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
  }

  ref = ref.split(/[?#]/)[0].trim();

  if (
    !ref ||
    ref.startsWith('//') ||
    ref.startsWith('\\\\') ||
    /^(?:https?:|mailto:|tel:|data:|javascript:|vbscript:|app:|capacitor:|\/)/i.test(ref)
  ) {
    return '';
  }

  try {
    ref = decodeURIComponent(ref);
  } catch {
    // keep raw if malformed % sequence
  }

  // Normalize Windows path separators after stripping trailing table escape
  return ref.replace(/\\+$/g, '').replace(/\\/g, '/').trim();
}

function getFileExtension(target: string): string {
  const base = target.split('/').pop() || target;
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

/**
 * Scan standard Markdown `[label](destination)` links supporting `<...>` and
 * one level of balanced parentheses in filenames like `![alt](image (1).png)`.
 */
function extractMarkdownLinkTargets(text: string): string[] {
  const results: string[] = [];
  const mdLinkRe = /!?\[[^\]]*\]\((<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdLinkRe.exec(text)) !== null) {
    results.push(m[1]);
  }
  return results;
}

function normalizeVaultRelativePath(baseDir: string, rawRel: string): string {
  const combined = baseDir
    ? `${baseDir}/${rawRel.replace(/\\/g, '/')}`
    : rawRel.replace(/\\/g, '/');
  const stack: string[] = [];
  for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

/**
 * Extract all local attachment candidates from a note's frontmatter and body.
 */
export function extractNoteAssetCandidates(
  frontmatter: Record<string, unknown>,
  rawBody: string
): string[] {
  const candidates = new Set<string>();
  const addCandidate = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const cleaned = cleanRawLinkTarget(raw);
    if (!cleaned) return;
    const ext = getFileExtension(cleaned);
    if (!ext || NOTE_EXTENSIONS.has(ext)) return;
    if (ATTACHMENT_EXTENSIONS.has(ext)) {
      candidates.add(cleaned);
    }
  };

  // 1. Frontmatter cover
  if (frontmatter.cover) {
    addCandidate(frontmatter.cover);
  }

  const cleanBody = stripNonRenderableRegions(rawBody);

  // 2. Obsidian embeds: ![[file.ext|alt]]
  const embedRe = /!\[\[([^\]|#\r\n]+)(?:[|#][^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = embedRe.exec(cleanBody)) !== null) {
    addCandidate(m[1]);
  }

  // 3. Bare Obsidian WikiLinks to attachments: [[file.pdf]]
  const wikiRe = /(?<!!)\[\[([^\]|#\r\n]+)(?:[|#][^\]]*)?\]\]/g;
  while ((m = wikiRe.exec(cleanBody)) !== null) {
    addCandidate(m[1]);
  }

  // 4. Standard Markdown images & links: ![alt](path) or [text](path)
  for (const target of extractMarkdownLinkTargets(cleanBody)) {
    addCandidate(target);
  }

  // 5. Shortcode attributes (`::media{src="..."}`, `::card{img="..."}`, `::bookmark{image="..."}`)
  // and HTML `<img src="...">` tags — scoped strictly so ordinary prose `src = "foo.png"` is ignored.
  const directiveBlockRe = /:{2,}[A-Za-z][\w-]*(?:\[[^\]]*\])?\{((?:\\.|"[^"]*"|'[^']*'|[^}\r\n])*)\}/g;
  const attrPairRe = /\b(?:src|img|image|favicon)\s*=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\s}]+))/g;
  while ((m = directiveBlockRe.exec(cleanBody)) !== null) {
    const attrZone = m[1];
    attrPairRe.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = attrPairRe.exec(attrZone)) !== null) {
      const rawVal = (am[1] ?? am[2] ?? am[3] ?? '').replace(/\\(["'\\])/g, '$1');
      addCandidate(rawVal);
    }
  }

  const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  while ((m = htmlImgRe.exec(cleanBody)) !== null) {
    addCandidate(m[1] ?? m[2] ?? m[3]);
  }

  return Array.from(candidates);
}

export function parseExcludedFolderPrefixes(excludedRaw: string): string[] {
  if (!excludedRaw) return [];
  return excludedRaw
    .split(/[,，\n]/)
    .map((s) => s.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
}

export function isPathInExcludedFolders(filePath: string, excludedPrefixes: string[]): boolean {
  if (excludedPrefixes.length === 0) return false;
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return excludedPrefixes.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

export class VaultScanner {
  private app: App;

  constructor(app: App) {
    this.app = app;
  }

  private buildVaultFileIndex(): {
    byBasename: Map<string, TFile[]>;
    byPath: Map<string, TFile>;
  } {
    const byBasename = new Map<string, TFile[]>();
    const byPath = new Map<string, TFile>();

    for (const file of this.app.vault.getFiles()) {
      const normPath = file.path.replace(/\\/g, '/');
      if (normPath.startsWith('.') || normPath.includes('/.')) continue;
      byPath.set(normPath, file);
      const list = byBasename.get(file.name) || [];
      list.push(file);
      byBasename.set(file.name, list);
    }

    return { byBasename, byPath };
  }

  resolveAttachmentFile(
    rawRef: string,
    sourceNotePath: string,
    index: { byBasename: Map<string, TFile[]>; byPath: Map<string, TFile> }
  ): { file: TFile | null; duplicates?: string[] } {
    const cleanRef = rawRef.replace(/\\/g, '/');
    const cleanSource = sourceNotePath.replace(/\\/g, '/');

    // 1. Official Obsidian linkpath resolution
    const viaCache = this.app.metadataCache?.getFirstLinkpathDest?.(cleanRef, cleanSource);
    if (viaCache) {
      const baseMatches = index.byBasename.get(viaCache.name);
      return {
        file: viaCache,
        duplicates: baseMatches && baseMatches.length > 1 ? baseMatches.map((f) => f.path) : undefined,
      };
    }

    // 2. Normalized relative path from source note directory (supports ./ and ../)
    const dirIdx = cleanSource.lastIndexOf('/');
    const noteDir = dirIdx >= 0 ? cleanSource.slice(0, dirIdx) : '';
    const relCandidate = normalizeVaultRelativePath(noteDir, cleanRef);
    const rootCandidate = normalizeVaultRelativePath('', cleanRef);
    const exactRel = index.byPath.get(relCandidate) || index.byPath.get(rootCandidate);
    if (exactRel) {
      return { file: exactRel };
    }

    // 3. Basename fallback
    const base = cleanRef.split('/').pop() || cleanRef;
    const matches = index.byBasename.get(base);
    if (matches && matches.length > 0) {
      return {
        file: matches[matches.length - 1],
        duplicates: matches.length > 1 ? matches.map((f) => f.path) : undefined,
      };
    }

    return { file: null };
  }

  async scanNoteFile(
    file: TFile,
    contentBaseDir = '',
    existingIndex?: { byBasename: Map<string, TFile[]>; byPath: Map<string, TFile> }
  ): Promise<{
    isShared: boolean;
    note?: ScannedNoteItem;
    assets: ScannedAssetItem[];
    warnings: ScanWarning[];
  }> {
    if (file.name.startsWith('.') || file.name.startsWith('_')) {
      return { isShared: false, assets: [], warnings: [] };
    }

    const content = await this.app.vault.cachedRead(file);
    const parsed = parseNoteFrontmatter(content);
    // Authoritative frontmatter comes strictly from the freshly read note text so deleted keys
    // (`share`, `type`, `cover`) are never resurrected from a stale Obsidian metadataCache.
    const fm = parsed.frontmatter;

    if (!isNoteMarkedShared(fm)) {
      return { isShared: false, assets: [], warnings: [] };
    }

    const prefix = normalizeContentBaseDir(contentBaseDir);
    const collection: ContentCollection = resolveNoteCollection(fm);
    const targetRepoPath = `${prefix}${MANAGED_COLLECTION_DIRS[collection]}/${file.name}`;
    const utf8Bytes = stringToUtf8Bytes(content);
    const sha1 = computeGitBlobSha1(utf8Bytes);
    const slug = resolveNoteSlug(file.name, fm);
    const title =
      typeof fm.title === 'string' && fm.title.trim() ? fm.title.trim() : file.basename;

    const warnings: ScanWarning[] = [];
    if (utf8Bytes.byteLength > MAX_GITHUB_BLOB_BYTES) {
      warnings.push({
        type: 'oversize_file',
        name: file.name,
        detail: `${(utf8Bytes.byteLength / (1024 * 1024)).toFixed(1)} MB`,
        sourceNote: file.path,
      });
    }

    const noteItem: ScannedNoteItem = {
      kind: 'note',
      file,
      vaultPath: file.path,
      basename: file.basename,
      filename: file.name,
      collection,
      targetRepoPath,
      slug,
      title,
      content,
      sha1,
      byteLength: utf8Bytes.byteLength,
    };

    const index = existingIndex || this.buildVaultFileIndex();
    const assetRefs = extractNoteAssetCandidates(fm, parsed.body);
    const assetsByRepoPath = new Map<string, ScannedAssetItem>();
    const assetTargetCollection: 'posts' | 'books' = collection === 'books' ? 'books' : 'posts';

    for (const ref of assetRefs) {
      const resolved = this.resolveAttachmentFile(ref, file.path, index);
      if (!resolved.file) {
        warnings.push({
          type: 'missing_asset',
          name: ref,
          detail: ref,
          sourceNote: file.path,
        });
        continue;
      }

      if (resolved.file.name.startsWith('.') || resolved.file.name.startsWith('_')) {
        continue;
      }

      if (resolved.duplicates && resolved.duplicates.length > 1) {
        warnings.push({
          type: 'duplicate_asset',
          name: resolved.file.name,
          detail: resolved.duplicates.join(' | '),
          sourceNote: file.path,
        });
      }

      const size = resolved.file.stat?.size ?? 0;
      if (size > MAX_GITHUB_BLOB_BYTES) {
        warnings.push({
          type: 'oversize_file',
          name: resolved.file.name,
          detail: `${(size / (1024 * 1024)).toFixed(1)} MB`,
          sourceNote: file.path,
        });
      }

      const assetRepoPath = `${prefix}${MANAGED_COLLECTION_DIRS[assetTargetCollection]}/${resolved.file.name}`;
      const existingAsset = assetsByRepoPath.get(assetRepoPath);
      if (existingAsset) {
        if (existingAsset.vaultPath !== resolved.file.path) {
          warnings.push({
            type: 'duplicate_asset',
            name: resolved.file.name,
            detail: `${existingAsset.vaultPath} | ${resolved.file.path}`,
            sourceNote: file.path,
          });
        }
        continue;
      }

      assetsByRepoPath.set(assetRepoPath, {
        kind: 'asset',
        file: resolved.file,
        vaultPath: resolved.file.path,
        filename: resolved.file.name,
        collection: assetTargetCollection,
        targetRepoPath: assetRepoPath,
        referencedBy: [file.path],
        byteLength: size,
      });
    }

    return {
      isShared: true,
      note: noteItem,
      assets: Array.from(assetsByRepoPath.values()),
      warnings,
    };
  }

  async scanSharedVault(options: {
    contentBaseDir?: string;
    excludedFolders?: string;
    computeAssetHashes?: boolean;
    heroPost?: string;
    signal?: AbortSignal;
    onProgress?: ProgressReporter;
  } = {}): Promise<VaultScanResult> {
    const excludedPrefixes = parseExcludedFolderPrefixes(options.excludedFolders || '');
    const mdFiles = this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const normPath = f.path.replace(/\\/g, '/');
        return (
          !normPath.startsWith('.') &&
          !normPath.includes('/.') &&
          !f.name.startsWith('.') &&
          !f.name.startsWith('_') &&
          !isPathInExcludedFolders(normPath, excludedPrefixes)
        );
      });

    const index = this.buildVaultFileIndex();
    const notesByTarget = new Map<string, ScannedNoteItem>();
    const duplicateNotePaths = new Map<string, string[]>();
    const notesByRoute = new Map<string, string[]>();
    const assetsByTarget = new Map<string, ScannedAssetItem>();
    const duplicateAssetPaths = new Map<string, Set<string>>();
    const warnings: ScanWarning[] = [];
    const seenWarnKeys = new Set<string>();
    const heroPost = options.heroPost || '首页.md';

    const pushWarn = (w: ScanWarning) => {
      const key = `${w.type}:${w.name}:${w.sourceNote || ''}`;
      if (!seenWarnKeys.has(key)) {
        seenWarnKeys.add(key);
        warnings.push(w);
      }
    };

    for (let i = 0; i < mdFiles.length; i++) {
      if (options.signal?.aborted) {
        throw new Error('Scan cancelled');
      }
      const mdFile = mdFiles[i];
      if (i % 15 === 0 || i === mdFiles.length - 1) {
        options.onProgress?.(i + 1, mdFiles.length, mdFile.name);
      }

      const res = await this.scanNoteFile(mdFile, options.contentBaseDir || '', index);
      if (!res.isShared || !res.note) continue;

      const targetKey = res.note.targetRepoPath;
      if (notesByTarget.has(targetKey)) {
        const prev = notesByTarget.get(targetKey)!;
        const list = duplicateNotePaths.get(targetKey) || [prev.vaultPath];
        list.push(res.note.vaultPath);
        duplicateNotePaths.set(targetKey, list);
      }
      notesByTarget.set(targetKey, res.note);

      const routeKey = buildContentPath(
        res.note.collection,
        res.note.slug,
        res.note.filename,
        heroPost
      );
      const routeList = notesByRoute.get(routeKey) || [];
      if (!routeList.includes(res.note.vaultPath)) {
        routeList.push(res.note.vaultPath);
      }
      notesByRoute.set(routeKey, routeList);

      for (const w of res.warnings) {
        pushWarn(w);
      }

      for (const asset of res.assets) {
        const existing = assetsByTarget.get(asset.targetRepoPath);
        if (existing) {
          if (existing.vaultPath !== asset.vaultPath) {
            const set = duplicateAssetPaths.get(asset.targetRepoPath) || new Set([existing.vaultPath]);
            set.add(asset.vaultPath);
            duplicateAssetPaths.set(asset.targetRepoPath, set);
          }
          if (!existing.referencedBy.includes(res.note.vaultPath)) {
            existing.referencedBy.push(res.note.vaultPath);
          }
        } else {
          assetsByTarget.set(asset.targetRepoPath, asset);
        }
      }
    }

    for (const [targetKey, paths] of duplicateNotePaths.entries()) {
      const name = targetKey.split('/').pop() || targetKey;
      pushWarn({
        type: 'duplicate_note',
        name,
        detail: paths.join(' | '),
      });
    }

    for (const [routeKey, paths] of notesByRoute.entries()) {
      if (paths.length > 1) {
        pushWarn({
          type: 'duplicate_note',
          name: routeKey,
          detail: paths.join(' | '),
        });
      }
    }

    for (const [targetKey, pathSet] of duplicateAssetPaths.entries()) {
      const name = targetKey.split('/').pop() || targetKey;
      pushWarn({
        type: 'duplicate_asset',
        name,
        detail: Array.from(pathSet).join(' | '),
      });
    }

    const notes = Array.from(notesByTarget.values());
    const assets = Array.from(assetsByTarget.values());

    if (options.computeAssetHashes !== false) {
      for (let i = 0; i < assets.length; i++) {
        if (options.signal?.aborted) {
          throw new Error('Scan cancelled');
        }
        const asset = assets[i];
        options.onProgress?.(i + 1, assets.length, asset.filename);
        const buf = await this.app.vault.readBinary(asset.file);
        const bytes = new Uint8Array(buf);
        asset.bytes = bytes;
        asset.byteLength = bytes.byteLength;
        asset.sha1 = computeGitBlobSha1(bytes);
      }
    }

    let posts = 0;
    let pages = 0;
    let books = 0;
    let totalBytes = 0;

    for (const n of notes) {
      if (n.collection === 'pages') pages++;
      else if (n.collection === 'books') books++;
      else posts++;
      totalBytes += n.byteLength;
    }
    for (const a of assets) {
      totalBytes += a.byteLength;
    }

    return {
      notes,
      assets,
      warnings,
      counts: {
        posts,
        pages,
        books,
        assets: assets.length,
        totalBytes,
      },
    };
  }
}
