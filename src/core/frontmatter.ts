import type { ContentCollection } from '../types';

export interface ParsedNoteDocument {
  hasFrontmatter: boolean;
  frontmatterRaw: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

function unquoteYamlScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  if (lower === 'null' || lower === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => String(unquoteYamlScalar(s)));
  }
  return trimmed;
}

/**
 * Strip YAML inline `# comment` only when `#` is preceded by whitespace
 * and lies outside both single-quoted and double-quoted strings.
 */
function stripYamlInlineComment(rawLine: string): string {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i];
    if (ch === '\\' && inDouble) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && rawLine[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || rawLine[i - 1] === ' ' || rawLine[i - 1] === '\t') {
        return rawLine.slice(0, i).trimEnd();
      }
    }
  }

  return rawLine;
}

/**
 * Lightweight, zero-dependency YAML frontmatter parser tailored for Obsidian notes.
 * Accurately handles CRLF/LF, empty `---\n---` blocks, quotes, booleans, strings,
 * inline arrays, and multi-line list items.
 */
export function parseNoteFrontmatter(markdown: string): ParsedNoteDocument {
  const match = markdown.match(/^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return {
      hasFrontmatter: false,
      frontmatterRaw: '',
      frontmatter: {},
      body: markdown,
    };
  }

  const frontmatterRaw = match[1] ?? '';
  const body = markdown.slice(match[0].length);
  const lines = frontmatterRaw ? frontmatterRaw.split(/\r?\n/) : [];
  const result: Record<string, unknown> = {};

  let currentListKey: string | null = null;

  for (const rawLine of lines) {
    const line = stripYamlInlineComment(rawLine);

    if (!line.trim() || line.trim().startsWith('#')) {
      continue;
    }

    const listMatch = line.match(/^[ \t]+-[ \t]+(.*)$/);
    if (listMatch && currentListKey) {
      const arr = (result[currentListKey] as unknown[]) || [];
      arr.push(unquoteYamlScalar(listMatch[1]));
      result[currentListKey] = arr;
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+):[ \t]*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const valPart = kvMatch[2].trim();
      if (!valPart) {
        currentListKey = key;
        result[key] = null;
      } else {
        currentListKey = null;
        result[key] = unquoteYamlScalar(valPart);
      }
    }
  }

  return {
    hasFrontmatter: true,
    frontmatterRaw,
    frontmatter: result,
    body,
  };
}

export function isNoteMarkedShared(frontmatter?: Record<string, unknown> | null): boolean {
  if (!frontmatter) return false;
  const val = frontmatter.share;
  if (val === true) return true;
  if (typeof val === 'string' && val.trim().toLowerCase() === 'true') return true;
  return false;
}

/**
 * Determine target collection from frontmatter `type` (primary) or legacy `blog-type` (fallback).
 * - `page` -> 'pages'
 * - `book` -> 'books'
 * - default / `post` -> 'posts'
 */
export function resolveNoteCollection(frontmatter?: Record<string, unknown> | null): ContentCollection {
  if (!frontmatter) return 'posts';
  const rawType = frontmatter.type ?? frontmatter['blog-type'];
  if (typeof rawType === 'string') {
    const normalized = rawType.trim().replace(/^["']|["']$/g, '').toLowerCase();
    if (normalized === 'page' || normalized === 'pages') return 'pages';
    if (normalized === 'book' || normalized === 'books') return 'books';
  }
  return 'posts';
}

/**
 * Surgically insert or update a scalar key (e.g. `share: true`) in frontmatter
 * without reformatting or disturbing existing frontmatter lines or note body.
 */
export function setFrontmatterScalar(markdown: string, key: string, value: string | boolean): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const formattedLine = `${key}: ${String(value)}`;

  // Handle empty frontmatter `---\n---` cleanly without duplicating fences
  const emptyFmMatch = markdown.match(/^(---[ \t]*\r?\n)(---[ \t]*(?:\r?\n|$))/);
  if (emptyFmMatch) {
    const rest = markdown.slice(emptyFmMatch[0].length);
    return `${emptyFmMatch[1]}${formattedLine}${eol}${emptyFmMatch[2]}${rest}`;
  }

  const fmMatch = markdown.match(/^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!fmMatch) {
    return `---${eol}${formattedLine}${eol}---${eol}${eol}${markdown}`;
  }

  const [, openFence, inner, closeFence] = fmMatch;
  const rest = markdown.slice(fmMatch[0].length);
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyRegex = new RegExp(`^${escapedKey}:[ \\t]*.*$`, 'm');

  if (keyRegex.test(inner)) {
    const updatedInner = inner.replace(keyRegex, () => formattedLine);
    return `${openFence}${updatedInner}${closeFence}${rest}`;
  }

  const updatedInner = inner.trim().length > 0 ? `${inner}${eol}${formattedLine}` : formattedLine;
  return `${openFence}${updatedInner}${closeFence}${rest}`;
}
