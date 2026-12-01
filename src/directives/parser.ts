export type DirectiveKind = 'container' | 'leaf';

export interface ParsedDirectiveBlock {
  kind: DirectiveKind;
  name: string;
  label: string;
  attributes: Record<string, string>;
  innerContent: string;
  children: ParsedDirectiveBlock[];
  rawText: string;
  startLine: number;
  endLine: number;
  from: number;
  to: number;
}

const SUPPORTED_CONTAINERS = new Set([
  'collapse',
  'details',
  'columns',
  'cols',
  'col',
  'gallery',
  'cards',
]);

const SUPPORTED_LEAVES = new Set([
  'button',
  'btn',
  'media',
  'bookmark',
  'card',
  'video',
]);

function startsMarkdownBlock(line: string): boolean {
  return /^(?: {4}|\t| {0,3}(?:[#>]|:{2,}|(?:`{3,}|~{3,})|[-+*]\s|\d+[.)]\s|(?:[-*_=]\s*){3,}$|[=-]+\s*$|[|<]|!?\[\[|!\[))/.test(line);
}

/** Keep the first ordinary paragraph with a side-aligned image across Obsidian render sections. */
export function includeMediaParagraphs(
  blocks: ParsedDirectiveBlock[],
  text: string
): ParsedDirectiveBlock[] {
  return blocks.map((block) => {
    if (block.name !== 'media' || !['left', 'right'].includes(block.attributes.align)) return block;
    const tail = text.slice(block.to);
    const paragraph = /^\r?\n(?:[ \t]*\r?\n)*([^\r\n]+(?:\r?\n[^\r\n]+)*)/.exec(tail);
    if (!paragraph) return block;
    const paragraphStart = block.to + paragraph[0].length - paragraph[1].length;
    let length = 0;
    for (const match of paragraph[1].matchAll(/[^\r\n]+/g)) {
      if (length && /^[=-]+\s*$/.test(match[0])) return block;
      if (!match[0].trim() || startsMarkdownBlock(match[0])) break;
      length = (match.index ?? 0) + match[0].length;
    }
    if (!length) return block;
    const to = paragraphStart + length;
    return {
      ...block,
      innerContent: text.slice(paragraphStart, to),
      rawText: text.slice(block.from, to),
      endLine: block.endLine + (text.slice(block.to, to).match(/\n/g)?.length ?? 0),
      to,
    };
  });
}

function unescapeAttrString(raw: string): string {
  return raw.replace(/\\(["'\\])/g, '$1');
}

/**
 * Parse `{ key="val" key2='val2' bare=2 flag }` into a key-value map.
 * Supports `\"`, `\'`, `\\` escapes and `{...}` braces inside quoted values.
 */
export function parseDirectiveAttributes(attrRaw?: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!attrRaw) return attrs;
  const trimmed = attrRaw.trim();
  const inner =
    trimmed.startsWith('{') && trimmed.endsWith('}')
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  if (!inner) return attrs;

  const tokenRe = /([A-Za-z0-9_-]+)(?:\s*=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\s"'}]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(inner)) !== null) {
    const key = m[1];
    if (m[2] !== undefined) {
      attrs[key] = unescapeAttrString(m[2]);
    } else if (m[3] !== undefined) {
      attrs[key] = unescapeAttrString(m[3]);
    } else if (m[4] !== undefined) {
      attrs[key] = m[4];
    } else {
      attrs[key] = 'true';
    }
  }
  return attrs;
}

function parseDirectiveHeaderLine(line: string): {
  colons: number;
  name: string;
  label: string;
  attributes: Record<string, string>;
} | null {
  // Match ::name[optional label]{optional attrs} with quote-aware brace matching
  const m = line.match(
    /^[ \t]*(::+)([A-Za-z][A-Za-z0-9_-]*)(?:\[([^\]]*)\])?(?:\{((?:\\.|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[^{}])*)\})?[ \t]*$/
  );
  if (!m) return null;

  const colons = m[1].length;
  const name = m[2].toLowerCase();
  const label = (m[3] || '').trim();
  const attrPart = m[4] !== undefined ? `{${m[4]}}` : '';
  const attributes = parseDirectiveAttributes(attrPart);

  return { colons, name, label, attributes };
}

/**
 * Parse top-level shortcode blocks in a Markdown document while strictly skipping
 * YAML frontmatter and fenced code blocks (``` or ~~~).
 * Matches `remark-directive` colon fence semantics 1:1 (e.g. `::::columns` > `:::col`).
 */
export function parseDocumentDirectives(
  docText: string,
  options: { skipFrontmatter?: boolean; allowImplicitCloseAtEof?: boolean } = {}
): ParsedDirectiveBlock[] {
  const blocks: ParsedDirectiveBlock[] = [];
  if (!docText) return blocks;

  const lines = docText.split('\n');
  const lineOffsets: number[] = new Array(lines.length);
  let runningOffset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineOffsets[i] = runningOffset;
    runningOffset += lines[i].length + 1;
  }

  const getLineStart = (idx: number) => lineOffsets[idx] ?? docText.length;
  const getLineEnd = (idx: number) => {
    const line = lines[idx] ?? '';
    const cleanLen = line.endsWith('\r') ? line.length - 1 : line.length;
    return (lineOffsets[idx] ?? 0) + cleanLen;
  };

  let i = 0;
  // Skip YAML frontmatter at top of document
  if (options.skipFrontmatter !== false && lines[0]?.replace(/\r$/, '').trim() === '---') {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].replace(/\r$/, '').trim() === '---') {
        i = j + 1;
        break;
      }
    }
  }

  let inCodeFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  while (i < lines.length) {
    const rawLine = lines[i].replace(/\r$/, '');

    // Track code fences so examples inside ```md are never parsed
    const fenceMatch = rawLine.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inCodeFence) {
        inCodeFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*$/.test(rawLine)
      ) {
        inCodeFence = false;
      }
      i++;
      continue;
    }

    if (inCodeFence) {
      i++;
      continue;
    }

    const header = parseDirectiveHeaderLine(rawLine);
    if (!header) {
      i++;
      continue;
    }

    // Case 1: Single-line leaf directive `::button{...}`
    if (header.colons === 2 && SUPPORTED_LEAVES.has(header.name)) {
      blocks.push({
        kind: 'leaf',
        name: header.name,
        label: header.label,
        attributes: header.attributes,
        innerContent: '',
        children: [],
        rawText: rawLine,
        startLine: i,
        endLine: i,
        from: getLineStart(i),
        to: getLineEnd(i),
      });
      i++;
      continue;
    }

    // Case 2: Multi-line container directive `:::collapse` / `::::columns`
    if (header.colons >= 3 && SUPPORTED_CONTAINERS.has(header.name)) {
      const startLine = i;
      let closeLine = -1;
      let implicitNextStart = -1;
      let innerFence = false;
      let innerFenceChar = '';
      let innerFenceLen = 0;

      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j].replace(/\r$/, '');
        const fm = l.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
        if (fm) {
          const mk = fm[1];
          if (!innerFence) {
            innerFence = true;
            innerFenceChar = mk[0];
            innerFenceLen = mk.length;
          } else if (
            mk[0] === innerFenceChar &&
            mk.length >= innerFenceLen &&
            /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*$/.test(l)
          ) {
            innerFence = false;
          }
          continue;
        }
        if (innerFence) continue;

        // Standard remark-directive rule: inside a container of N colons, another container
        // header of >= N colons implicitly closes the current container!
        const subHeader = parseDirectiveHeaderLine(l);
        if (subHeader && subHeader.colons >= header.colons) {
          if (options.allowImplicitCloseAtEof) {
            closeLine = j - 1;
            implicitNextStart = j;
          }
          break;
        }

        const closeMatch = l.match(/^[ \t]*(::+)[ \t]*$/);
        if (closeMatch && closeMatch[1].length >= header.colons) {
          closeLine = j;
          break;
        }
      }

      if (closeLine === -1 && options.allowImplicitCloseAtEof) {
        closeLine = lines.length - 1;
        implicitNextStart = lines.length;
      }

      if (closeLine !== -1) {
        const innerEndExclusive = implicitNextStart !== -1 ? closeLine + 1 : closeLine;
        const innerLines = lines
          .slice(startLine + 1, innerEndExclusive)
          .map((l) => l.replace(/\r$/, ''));
        const innerContent = innerLines.join('\n');
        const children = parseNestedDirectives(header.name, innerContent);

        blocks.push({
          kind: 'container',
          name: header.name,
          label: header.label,
          attributes: header.attributes,
          innerContent,
          children,
          rawText: lines
            .slice(startLine, closeLine + 1)
            .map((l) => l.replace(/\r$/, ''))
            .join('\n'),
          startLine,
          endLine: closeLine,
          from: getLineStart(startLine),
          to: getLineEnd(closeLine),
        });
        i = implicitNextStart !== -1 ? implicitNextStart : closeLine + 1;
        continue;
      }
    }

    i++;
  }

  return blocks;
}

function parseNestedDirectives(parentName: string, innerContent: string): ParsedDirectiveBlock[] {
  if (parentName === 'columns' || parentName === 'cols' || parentName === 'cards') {
    return parseDocumentDirectives(innerContent, {
      skipFrontmatter: false,
      allowImplicitCloseAtEof: true,
    });
  }
  return [];
}

export function extractYoutubeId(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|youtube-nocookie\.com\/embed\/)([A-Za-z0-9_-]{11})/,
    /[?&]v=([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m) return m[1];
  }
  return null;
}

export function extractBilibiliId(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (/^BV[A-Za-z0-9]{10}$/i.test(trimmed)) {
    return `BV${trimmed.slice(2)}`;
  }
  if (/^av\d+$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  const bvMatch = trimmed.match(/(?:bilibili\.com\/video\/|b23\.tv\/|bvid=)(BV[A-Za-z0-9]{10})/i);
  if (bvMatch) {
    return `BV${bvMatch[1].slice(2)}`;
  }

  const bareBvInPath = trimmed.match(/(?:^|[/?#&])(BV[A-Za-z0-9]{10})(?:[/?#&]|$)/i);
  if (bareBvInPath) {
    return `BV${bareBvInPath[1].slice(2)}`;
  }

  const avMatch = trimmed.match(/(?:bilibili\.com\/video\/|b23\.tv\/)(av\d+)(?:[/?#&]|$)/i);
  if (avMatch) {
    return avMatch[1].toLowerCase();
  }

  return null;
}

export function extractBilibiliPage(input: string): number | null {
  if (!input) return null;
  const m = input.match(/[?&]p=(\d+)/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  return Number.isFinite(num) && num > 1 ? num : null;
}

export interface GalleryParsedItem {
  rawSrc: string;
  alt: string;
  span: number;
}

const GALLERY_IMG_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#].*)?$/i;

export function extractGalleryImages(innerContent: string): GalleryParsedItem[] {
  const items: GalleryParsedItem[] = [];
  const lines = innerContent.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Obsidian ![[img.png|alt{span=2}]] or [[img.png]]
    const wikiRe = /!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
    let m: RegExpExecArray | null;
    const lineItems: Array<{ index: number; item: GalleryParsedItem }> = [];
    while ((m = wikiRe.exec(line)) !== null) {
      const src = m[1].replace(/\\+$/g, '').trim();
      if (!GALLERY_IMG_EXT_RE.test(src)) continue;
      const parsed = parseSpanFromAlt(m[2] || '');
      lineItems.push({ index: m.index, item: { rawSrc: src, alt: parsed.alt, span: parsed.span } });
    }

    // 2. Markdown ![alt{span=2}](url) or [label](url.png) supporting <...> and balanced parens
    const mdRe = /(!?)\[([^\]]*)\]\((<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)\)/g;
    while ((m = mdRe.exec(line)) !== null) {
      const isBangImage = m[1] === '!';
      const altRaw = m[2] || '';
      let dest = m[3].trim();
      if (dest.startsWith('<') && dest.includes('>')) {
        dest = dest.slice(1, dest.indexOf('>')).trim();
      } else {
        dest = dest.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
      }
      try {
        dest = decodeURIComponent(dest);
      } catch {
        // ignore malformed % sequence
      }
      if (!isBangImage && !GALLERY_IMG_EXT_RE.test(dest)) {
        continue;
      }
      const parsed = parseSpanFromAlt(altRaw);
      lineItems.push({ index: m.index, item: { rawSrc: dest, alt: parsed.alt, span: parsed.span } });
    }
    items.push(...lineItems.sort((a, b) => a.index - b.index).map(({ item }) => item));
  }

  return items;
}

function parseSpanFromAlt(rawAlt: string): { alt: string; span: number } {
  const spanMatch = rawAlt.match(/\{span=(\d+)\}/);
  if (!spanMatch) {
    return { alt: rawAlt.trim(), span: 1 };
  }
  const span = Math.max(1, Math.min(4, parseInt(spanMatch[1], 10) || 1));
  const alt = rawAlt.replace(/\{span=\d+\}/g, '').trim();
  return { alt, span };
}
