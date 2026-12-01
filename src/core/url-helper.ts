import { MANAGED_COLLECTION_DIRS, NOTE_EXTENSIONS } from '../constants';
import type { ContentCollection } from '../types';

function deterministicShortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Mirrors post-master-template/src/utils/path-utils.ts `filenameToSlug` 1:1.
 * Normalizes Unicode NFC, preserves all Unicode letters/digits (`\p{L}\p{N}`),
 * and falls back to a deterministic short hash for punctuation-only filenames.
 */
export function filenameToSlug(filename: string): string {
  const base = filename
    .normalize('NFC')
    .replace(/\.(md|mdx|markdown)$/i, '')
    .trim();

  const slug = base
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/^-+|-+$/g, '');

  if (slug) return slug;
  return `note-${deterministicShortHash(base || filename)}`;
}

export function resolveNoteSlug(filename: string, frontmatter?: Record<string, unknown> | null): string {
  const rawSlug = frontmatter?.slug;
  if (typeof rawSlug === 'number' && Number.isFinite(rawSlug)) {
    return String(rawSlug);
  }
  if (typeof rawSlug === 'string' && rawSlug.trim().length > 0) {
    const clean = rawSlug.trim().replace(/^\/+|\/+$/g, '');
    if (clean) return clean;
  }
  const fallback = filenameToSlug(filename);
  return fallback.replace(/^\/+|\/+$/g, '');
}

export function buildContentPath(
  collection: ContentCollection,
  slug: string,
  filename: string,
  heroPost = '首页.md'
): string {
  const cleanHero = (heroPost || '首页.md').normalize('NFC').replace(/\.(md|mdx|markdown)$/i, '');
  const cleanName = filename.normalize('NFC').replace(/\.(md|mdx|markdown)$/i, '');
  if (collection === 'posts' && cleanHero && cleanName === cleanHero) {
    return '/';
  }
  const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
  if (collection === 'books') return `/books/${cleanSlug}`;
  if (collection === 'pages') return `/${cleanSlug}`;
  return `/posts/${cleanSlug}`;
}

export function buildLiveNoteUrl(
  siteUrl: string,
  collection: ContentCollection,
  slug: string,
  filename: string,
  heroPost = '首页.md'
): string {
  const base = (siteUrl || 'https://example.com').trim().replace(/\/+$/, '');
  const contentPath = buildContentPath(collection, slug, filename, heroPost);
  const usesPagesDirectories = /^https?:\/\/[^/]+\.github\.io(?::\d+)?(?:\/|$)/i.test(base);
  const suffix = usesPagesDirectories && !contentPath.endsWith('/') ? '/' : '';
  return `${base}${contentPath}${suffix}`;
}

/**
 * Normalize optional repository subfolder prefix (e.g. "Web" -> "Web/", "" -> "").
 * Normalizes backslashes and strictly rejects `.` / `..` / hidden dot segments.
 */
export function normalizeContentBaseDir(raw?: string): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  const segments = cleaned.split('/');
  if (
    segments.some(
      (seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.') || seg.includes('\0')
    )
  ) {
    return '';
  }
  return `${segments.join('/')}/`;
}

/**
 * Shared DRY path guard used by both GitHubApiClient and LocalTemplateBackend.
 * Verifies a repository path belongs strictly to one of the 3 managed content directories,
 * contains zero traversal/backslash/empty segments, and has no `.` or `_` prefixed segments.
 */
export function classifyManagedRepoPath(
  repoPath: string,
  prefix = ''
): {
  collection: ContentCollection;
  filename: string;
  isNote: boolean;
} | null {
  if (!repoPath || repoPath.includes('\\') || repoPath.includes('\0')) {
    return null;
  }

  const collections: ContentCollection[] = ['posts', 'pages', 'books'];
  for (const col of collections) {
    const dirPrefix = `${prefix}${MANAGED_COLLECTION_DIRS[col]}/`;
    if (repoPath.startsWith(dirPrefix)) {
      const relative = repoPath.slice(dirPrefix.length);
      if (!relative) return null;
      const segments = relative.split('/');
      if (
        segments.some(
          (seg) =>
            !seg ||
            seg === '.' ||
            seg === '..' ||
            seg.startsWith('.') ||
            seg.startsWith('_')
        )
      ) {
        return null;
      }
      const filename = segments[segments.length - 1];
      const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
      return {
        collection: col,
        filename,
        isNote: NOTE_EXTENSIONS.has(ext),
      };
    }
  }
  return null;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Security helper: allow only safe navigation protocols in rendered DOM attributes.
 * Blocks `javascript:`, `vbscript:`, `data:`, protocol-relative `//`, and backslash `\\`.
 */
export function sanitizeSafeUrl(rawUrl?: string, fallback = '#'): string {
  if (!rawUrl) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return fallback;

  // Explicitly block protocol-relative URLs and backslash-confused origins
  if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.startsWith('/\\')) {
    return fallback;
  }

  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../')
  ) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:' || proto === 'mailto:') {
      return trimmed;
    }
  } catch {
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !trimmed.includes('\\')) {
      return trimmed;
    }
  }
  return fallback;
}

/**
 * Security helper for `<img src>` inside Obsidian shortcodes:
 * allows `https:`, `http:`, and Obsidian's local vault resource URLs (`app:`, `capacitor:`),
 * while blocking `javascript:`, `data:`, `file:`, and `//`.
 */
export function sanitizeImageUrl(rawUrl?: string, fallback = ''): string {
  if (!rawUrl) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:' || proto === 'app:' || proto === 'capacitor:') {
      return trimmed;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * SSRF protection helper: allow only public `http:` / `https:` URLs, blocking
 * localhost, loopback, RFC1918 private networks, link-local metadata IPs, and `.local` hosts.
 */
export function isSafePublicHttpUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:1' ||
      host === '0.0.0.0' ||
      /^0\./.test(host) ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^fe80:/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}
