import { isSafePublicHttpUrl, sanitizeImageUrl } from '../core/url-helper';
import type { BookmarkMetaEntry } from '../types';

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

function extractMetaContent(html: string, attrPattern: string): string {
  // Match double-quoted and single-quoted attributes separately so apostrophes (e.g. `It's`) aren't truncated
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${attrPattern}["'][^>]+content="([^"]+)"`, 'i'),
    new RegExp(`<meta[^>]+(?:property|name)=["']${attrPattern}["'][^>]+content='([^']+)'`, 'i'),
    new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)=["']${attrPattern}["']`, 'i'),
    new RegExp(`<meta[^>]+content='([^']+)'[^>]+(?:property|name)=["']${attrPattern}["']`, 'i'),
    new RegExp(`<meta[^>]+(?:property|name)=${attrPattern}[\\s>][^>]*content=([^\\s>"']+)`, 'i'),
    new RegExp(`<meta[^>]+content=([^\\s>"']+)[^>]+(?:property|name)=${attrPattern}[\\s>]`, 'i'),
  ];

  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return decodeHtmlEntities(m[1]);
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

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle =
    extractMetaContent(html, 'og:title') ||
    extractMetaContent(html, 'twitter:title') ||
    (titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ')) : '') ||
    targetUrl;

  const description =
    extractMetaContent(html, 'og:description') ||
    extractMetaContent(html, 'description') ||
    extractMetaContent(html, 'twitter:description') ||
    '';

  const rawImage =
    extractMetaContent(html, 'og:image') ||
    extractMetaContent(html, 'twitter:image') ||
    '';
  const image = rawImage ? resolveRelativeImageUrl(rawImage, targetUrl) : '';

  const siteName = extractMetaContent(html, 'og:site_name') || hostname;
  const favicon = isSafePublicHttpUrl(targetUrl)
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`
    : '';

  return {
    title: rawTitle,
    description,
    image,
    favicon,
    siteName,
    fetchedAt: Date.now(),
  };
}
