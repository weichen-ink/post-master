import { requestUrl } from 'obsidian';
import { isSafePublicHttpUrl, sanitizeImageUrl } from '../core/url-helper';
import type { BookmarkMetaEntry } from '../types';

const MAX_CACHE_ENTRIES = 150;
const REQUEST_TIMEOUT_MS = 10000;
const FAILURE_COOLDOWN_MS = 10 * 60 * 1000;

const inflightRequests = new Map<string, Promise<BookmarkMetaEntry | null>>();
const failedRequests = new Map<string, number>();

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_: string, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_: string, dec: string) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
}

function parseTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const body = tag.replace(/^<\s*[a-zA-Z0-9]+\b/, '').replace(/\/?\s*>$/, '');
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const key = m[1].toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

function collectMetaMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = parseTagAttributes(tag);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const val = (attrs.content || '').trim();
    if (key && val && !map.has(key)) {
      map.set(key, val);
    }
  }
  return map;
}

function extractFaviconHref(html: string): string {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = parseTagAttributes(tag);
    const rel = (attrs.rel || '').toLowerCase();
    const href = (attrs.href || '').trim();
    if (href && /\b(?:shortcut\s+icon|icon|apple-touch-icon)\b/.test(rel)) {
      return href;
    }
  }
  return '';
}

function resolveRelativeImageUrl(candidate: string, pageUrl: string): string {
  if (!candidate) return '';
  try {
    const resolved = new URL(candidate, pageUrl).toString();
    if (!isSafePublicHttpUrl(resolved)) return '';
    return sanitizeImageUrl(resolved);
  } catch {
    return '';
  }
}

export function parseHtmlBookmarkMetadata(html: string, targetUrl: string): BookmarkMetaEntry {
  let hostname = targetUrl;
  try {
    hostname = new URL(targetUrl).hostname;
  } catch {
    // keep raw
  }

  const meta = collectMetaMap(html);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle =
    meta.get('og:title') ||
    meta.get('twitter:title') ||
    (titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ')) : '') ||
    targetUrl;

  const description =
    meta.get('og:description') ||
    meta.get('description') ||
    meta.get('twitter:description') ||
    '';

  const rawImage = meta.get('og:image') || meta.get('twitter:image') || '';
  const image = rawImage ? resolveRelativeImageUrl(rawImage, targetUrl) : '';

  const siteName = meta.get('og:site_name') || hostname;
  const rawFavicon = extractFaviconHref(html);
  const parsedFavicon = rawFavicon ? resolveRelativeImageUrl(rawFavicon, targetUrl) : '';
  const favicon =
    parsedFavicon ||
    (isSafePublicHttpUrl(targetUrl)
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`
      : '');

  return {
    title: rawTitle,
    description,
    image,
    favicon,
    siteName,
    fetchedAt: Date.now(),
  };
}

export async function fetchBookmarkMetadata(
  url: string,
  cacheStore: Record<string, BookmarkMetaEntry>,
  onSaveCache?: () => Promise<void> | void
): Promise<BookmarkMetaEntry | null> {
  const trimmed = (url || '').trim();
  if (!isSafePublicHttpUrl(trimmed)) {
    return null;
  }

  if (cacheStore[trimmed]) {
    return cacheStore[trimmed];
  }

  const lastFailed = failedRequests.get(trimmed);
  if (lastFailed && Date.now() - lastFailed < FAILURE_COOLDOWN_MS) {
    return null;
  }

  if (inflightRequests.has(trimmed)) {
    return inflightRequests.get(trimmed)!;
  }

  const promise = (async () => {
    let timer: number | null = null;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Bookmark fetch timeout')), REQUEST_TIMEOUT_MS);
      });

      const res = await Promise.race([
        requestUrl({
          url: trimmed,
          method: 'GET',
          headers: {
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          },
          throw: false,
        }),
        timeoutPromise,
      ]);

      if (timer !== null) window.clearTimeout(timer);

      if (res.status >= 400 || !res.text) {
        failedRequests.set(trimmed, Date.now());
        return null;
      }

      const meta = parseHtmlBookmarkMetadata(res.text.slice(0, 120000), trimmed);
      cacheStore[trimmed] = meta;
      failedRequests.delete(trimmed);

      // Prune oldest entries if exceeding max cache size
      const keys = Object.keys(cacheStore);
      if (keys.length > MAX_CACHE_ENTRIES) {
        keys
          .sort((a, b) => (cacheStore[a]?.fetchedAt || 0) - (cacheStore[b]?.fetchedAt || 0))
          .slice(0, keys.length - MAX_CACHE_ENTRIES)
          .forEach((k) => delete cacheStore[k]);
      }

      await onSaveCache?.();
      return meta;
    } catch {
      if (timer !== null) window.clearTimeout(timer);
      failedRequests.set(trimmed, Date.now());
      return null;
    } finally {
      inflightRequests.delete(trimmed);
    }
  })();

  inflightRequests.set(trimmed, promise);
  return promise;
}
