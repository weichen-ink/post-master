import { Component, MarkdownRenderer, Menu, setIcon, type App, type TFile } from 'obsidian';
import { isSafePublicHttpUrl, sanitizeImageUrl, sanitizeSafeUrl } from '../core/url-helper';
import { translate } from '../i18n';
import type { InserterPluginHost } from './inserter';
import type { BookmarkMetaEntry } from '../types';
import { fetchBookmarkMetadata } from './bookmark-cache';
import {
  extractBilibiliId,
  extractBilibiliPage,
  extractGalleryImages,
  extractYoutubeId,
  type ParsedDirectiveBlock,
} from './parser';

export interface DirectiveRenderContext {
  app: App;
  sourcePath: string;
  component: Component;
  isLivePreview?: boolean;
  siteUrl?: string;
  bookmarkCache: Record<string, BookmarkMetaEntry>;
  onSaveBookmarkCache?: () => Promise<void> | void;
  onEditSource?: () => void;
  onEditVisual?: () => void;
  onDeleteBlock?: () => void;
  t?: InserterPluginHost['t'];
}

function renderText(
  ctx: DirectiveRenderContext,
  key: Parameters<InserterPluginHost['t']>[0],
  params?: Record<string, string | number>
): string {
  return ctx.t ? ctx.t(key, params) : translate('auto', key, params);
}

/**
 * Resolve an image reference (`[[img.png]]`, `[alt](img.png)`, `img.png`, or `https://...`)
 * into a safe browser-renderable URL inside Obsidian, or `''` if unresolvable locally.
 */
export function resolveVaultOrRemoteImageSrc(
  app: App,
  rawAttr: string,
  sourcePath: string
): string {
  if (!rawAttr) return '';
  let target = rawAttr.trim();

  const wikiMatch = target.match(/^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/);
  if (wikiMatch) {
    target = wikiMatch[1].replace(/\\+$/g, '').trim();
  } else {
    const mdMatch = target.match(/^!?\[[^\]]*\]\((<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)\)$/);
    if (mdMatch) {
      let inner = mdMatch[1].trim();
      if (inner.startsWith('<') && inner.includes('>')) {
        inner = inner.slice(1, inner.indexOf('>')).trim();
      } else {
        inner = inner.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
      }
      target = inner;
      try {
        target = decodeURIComponent(target);
      } catch {
        // ignore
      }
    }
  }

  if (
    /^https?:\/\//i.test(target) ||
    target.startsWith('app://') ||
    target.startsWith('capacitor://')
  ) {
    return sanitizeImageUrl(target);
  }

  if (target.startsWith('//') || target.startsWith('\\\\') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) {
    return '';
  }

  const cleanTarget = target.replace(/\\/g, '/').replace(/^\.\//, '');

  // Try Obsidian metadataCache first
  let resolvedFile: TFile | null =
    app.metadataCache?.getFirstLinkpathDest?.(cleanTarget, sourcePath) ?? null;

  if (!resolvedFile) {
    const cleanBase = cleanTarget.split('/').pop() || cleanTarget;
    const allFiles = app.vault?.getFiles?.() || [];
    resolvedFile =
      allFiles.find((f) => f.path === cleanTarget || f.name === cleanBase) ?? null;
  }

  if (resolvedFile && typeof app.vault?.getResourcePath === 'function') {
    return sanitizeImageUrl(app.vault.getResourcePath(resolvedFile));
  }

  // Return empty string so callers display a clean placeholder instead of a broken <img>
  return '';
}

/**
 * Safely wire link clicks inside Obsidian's Electron renderer (`app://obsidian.md/...`).
 * Prevents root-relative (`/posts`, `/about`) or relative links from navigating the entire
 * Obsidian app window to a blank `app://obsidian.md/...` screen!
 */
function attachSafeDirectiveLink(
  linkEl: HTMLAnchorElement,
  rawHref: string,
  ctx: DirectiveRenderContext
): void {
  const href = sanitizeSafeUrl(rawHref, '#');
  const isExternal = /^https?:\/\//i.test(href) || /^mailto:/i.test(href);

  linkEl.href = href;
  linkEl.setAttribute('href', href);
  if (isExternal) {
    if (/^https?:\/\//i.test(href)) {
      linkEl.setAttribute('target', '_blank');
      linkEl.setAttribute('rel', 'noopener noreferrer');
    }
    return;
  }

  linkEl.onclick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!href || href === '#') return;

    // 1. Try resolving as an internal vault note (e.g. `[[about]]`, `about`, `/about`)
    const wikiUnwrap = href.replace(/^\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/, '$1');
    const cleanSlug = wikiUnwrap
      .replace(/^\/+(?:posts\/|books\/)?/, '')
      .replace(/\/+$/, '')
      .split(/[?#]/)[0]
      .trim();

    if (cleanSlug) {
      const dest = ctx.app.metadataCache?.getFirstLinkpathDest?.(cleanSlug, ctx.sourcePath);
      if (dest && typeof ctx.app.workspace?.openLinkText === 'function') {
        void ctx.app.workspace.openLinkText(dest.path, ctx.sourcePath, e.ctrlKey || e.metaKey);
        return;
      }
    }

    // 2. If root-relative (e.g. `/posts`, `/books`) and a valid live siteUrl is configured, open in browser
    const baseSite = (ctx.siteUrl || '').trim().replace(/\/+$/, '');
    if (
      href.startsWith('/') &&
      /^https?:\/\//i.test(baseSite) &&
      baseSite !== 'https://example.com' &&
      typeof window !== 'undefined' &&
      typeof window.open === 'function'
    ) {
      window.open(`${baseSite}${href}`, '_blank', 'noopener,noreferrer');
    }
  };
}

function collectAnchors(root: HTMLElement): HTMLAnchorElement[] {
  const result: HTMLAnchorElement[] = [];
  const stack: Element[] = Array.from(root.children || []);
  while (stack.length > 0) {
    const el = stack.pop();
    if (!el) continue;
    if (el.tagName?.toUpperCase() === 'A') {
      result.push(el as HTMLAnchorElement);
    }
    const kids = el.children;
    if (kids && kids.length > 0) {
      for (let i = kids.length - 1; i >= 0; i--) {
        stack.push(kids[i]);
      }
    }
  }
  return result;
}

async function renderMarkdownInto(
  markdown: string,
  targetEl: HTMLElement,
  ctx: DirectiveRenderContext
): Promise<void> {
  const trimmed = markdown.trim();
  if (!trimmed) return;
  if (typeof MarkdownRenderer?.render === 'function') {
    await MarkdownRenderer.render(ctx.app, trimmed, targetEl, ctx.sourcePath, ctx.component);
    // Ensure internal WikiLinks inside custom containers open properly in Live Preview & Reading View
    const links = collectAnchors(targetEl);
    for (const node of links) {
      if (!node.classList.contains('internal-link')) continue;
      node.onclick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const linktext = node.getAttribute?.('data-href') || node.getAttribute?.('href') || '';
        if (linktext && typeof ctx.app.workspace?.openLinkText === 'function') {
          void ctx.app.workspace.openLinkText(
            linktext,
            ctx.sourcePath,
            Boolean(e.ctrlKey || e.metaKey)
          );
        }
      };
    }
  } else {
    targetEl.createEl('p', { text: trimmed });
  }
}

export function renderDirectiveBlock(
  block: ParsedDirectiveBlock,
  containerEl: HTMLElement,
  ctx: DirectiveRenderContext
): HTMLElement {
  const wrapper = containerEl.createDiv({
    cls: `pm-directive-scope${ctx.isLivePreview ? ' is-live-preview' : ' is-reading-view'}`,
  });

  if (ctx.isLivePreview && (ctx.onEditVisual || ctx.onEditSource || ctx.onDeleteBlock)) {
    wrapper.addEventListener('contextmenu', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof Menu !== 'function') {
        (ctx.onEditVisual || ctx.onEditSource)?.();
        return;
      }
      const menu = new Menu();
      if (ctx.onEditVisual) {
        menu.addItem((item) => {
          item
            .setTitle(renderText(ctx, 'insMenuEditComponent'))
            .setIcon('sliders-horizontal')
            .onClick(() => ctx.onEditVisual?.());
        });
      }
      if (ctx.onEditSource) {
        menu.addItem((item) => {
          item
            .setTitle(renderText(ctx, 'insMenuEditSource'))
            .setIcon('code-2')
            .onClick(() => ctx.onEditSource?.());
        });
      }
      if (ctx.onDeleteBlock) {
        menu.addSeparator();
        menu.addItem((item) => {
          item
            .setTitle(renderText(ctx, 'insMenuDeleteComponent'))
            .setIcon('trash-2')
            .onClick(() => ctx.onDeleteBlock?.());
        });
      }
      menu.showAtMouseEvent(e);
    });
  }

  if (ctx.isLivePreview && ctx.onEditSource) {
    const editBtn = wrapper.createEl('button', {
      cls: 'pm-directive-edit-btn',
      attr: {
        type: 'button',
        'aria-label': renderText(ctx, 'insEditSourceTip'),
        title: renderText(ctx, 'insEditSourceTip'),
      },
    });
    setIcon(editBtn, 'code-2');
    editBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.onEditSource?.();
    };
  }

  switch (block.name) {
    case 'collapse':
    case 'details':
      renderCollapse(block, wrapper, ctx);
      break;
    case 'columns':
    case 'cols':
      renderColumns(block, wrapper, ctx);
      break;
    case 'button':
    case 'btn':
      renderButton(block, wrapper, ctx);
      break;
    case 'media':
      renderMedia(block, wrapper, ctx);
      break;
    case 'gallery':
      renderGallery(block, wrapper, ctx);
      break;
    case 'cards':
      renderCards(block, wrapper, ctx);
      break;
    case 'card':
      renderSingleCard(block, wrapper, ctx);
      break;
    case 'bookmark':
      renderBookmark(block, wrapper, ctx);
      break;
    case 'video':
      renderVideo(block, wrapper, ctx);
      break;
    default:
      wrapper.createEl('pre', { text: block.rawText });
      break;
  }

  return wrapper;
}

function renderCollapse(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const summaryText = block.label || block.attributes.title || renderText(ctx, 'insCollapseText');
  const detailsEl = parent.createEl('details', { cls: 'directive-collapse' });
  if (block.attributes.open !== undefined && block.attributes.open !== 'false') {
    detailsEl.setAttribute('open', '');
  }
  detailsEl.createEl('summary', { text: summaryText });
  const contentEl = detailsEl.createDiv({ cls: 'collapse-content' });
  void renderMarkdownInto(block.innerContent, contentEl, ctx);
}

function renderColumns(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const colsNum = Math.max(1, Math.min(4, parseInt(block.attributes.cols || '2', 10) || 2));
  const gridEl = parent.createDiv({
    cls: 'directive-columns',
    attr: { style: `--cols: ${colsNum}` },
  });

  const colBlocks = block.children.filter((c) => c.name === 'col');
  if (colBlocks.length > 0) {
    for (const col of colBlocks) {
      const colEl = gridEl.createDiv({ cls: 'directive-col' });
      void renderMarkdownInto(col.innerContent, colEl, ctx);
    }
  } else {
    // Fallback if user wrote content directly without nested :::col
    const colEl = gridEl.createDiv({ cls: 'directive-col' });
    void renderMarkdownInto(block.innerContent, colEl, ctx);
  }
}

function renderButton(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const text = block.attributes.text || block.label || renderText(ctx, 'insTypeButton');
  const rawStyle = (block.attributes.style || 'green').trim();
  const lowerStyle = rawStyle.toLowerCase();
  const allowedStyles = new Set(['primary', 'secondary', 'green', 'blue', 'orange', 'purple', 'gray']);
  const isCustomHex = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(rawStyle);
  const style = allowedStyles.has(lowerStyle) ? lowerStyle : isCustomHex ? 'custom' : 'green';
  const rawHref = block.attributes.href || '#';

  const row = parent.createDiv({ cls: 'pm-button-wrap' });
  const linkEl = row.createEl('a', {
    cls: `directive-button directive-button--${style}`,
    text,
    attr: {
      role: 'button',
      ...(isCustomHex ? { style: `--pm-btn-color: ${rawStyle}` } : {}),
    },
  });
  attachSafeDirectiveLink(linkEl, rawHref, ctx);
}

function renderMedia(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const srcAttr = block.attributes.src || block.attributes.img || block.attributes.image || '';
  const src = resolveVaultOrRemoteImageSrc(ctx.app, srcAttr, ctx.sourcePath);
  const alt = block.attributes.alt || '';
  const caption = block.attributes.caption || '';
  const align = ['left', 'right', 'center'].includes(block.attributes.align)
    ? block.attributes.align
    : 'center';
  const shape = block.attributes.shape === 'circle' ? 'circle' : 'rect';
  const effect = block.attributes.effect === 'lift' ? 'lift' : 'none';

  let width = block.attributes.width || '';
  if (width && /^\d+(\.\d+)?$/.test(width)) {
    width = `${width}px`;
  } else if (width && !/^\d+(\.\d+)?(px|%|rem|em|vw)$/.test(width)) {
    width = '';
  }

  if (align !== 'center' && block.innerContent) {
    parent.addClass('has-floated-media');
  }

  const classes = [
    'media',
    `media--${align}`,
    shape === 'circle' ? 'media--circle' : '',
    effect === 'lift' ? 'media--lift' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const figure = parent.createEl('figure', {
    cls: classes,
    attr: width ? { style: `--media-width: ${width}` } : {},
  });

  const frame = figure.createDiv({ cls: 'media__frame' });
  if (src) {
    frame.createEl('img', {
      cls: 'media__image',
      attr: {
        src,
        alt,
        loading: 'lazy',
      },
    });
  } else {
    frame.createDiv({
      cls: 'pm-directive-placeholder',
      text: srcAttr ? `🖼️ ${srcAttr}` : renderText(ctx, 'previewImage'),
    });
  }

  if (caption) {
    figure.createEl('figcaption', {
      cls: 'media__caption',
      text: caption,
    });
  }
  if (block.innerContent) {
    const prose = parent.createDiv({ cls: 'pm-media-prose' });
    void renderMarkdownInto(block.innerContent, prose, ctx);
  }
}

function renderGallery(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const cols = Math.max(1, Math.min(6, parseInt(block.attributes.cols || '3', 10) || 3));
  const rawLayout = block.attributes.layout || 'grid';
  const layout = ['grid', 'fluid', 'masonry', 'bento'].includes(rawLayout) ? rawLayout : 'grid';
  const width = block.attributes.width === 'wide' ? 'wide' : 'none';

  const galleryEl = parent.createDiv({
    cls: ['directive-gallery', `gallery-${layout}`, width === 'wide' ? 'gallery-wide' : '']
      .filter(Boolean)
      .join(' '),
    attr: { style: `--cols: ${cols}` },
  });

  const images = extractGalleryImages(block.innerContent);
  for (const img of images) {
    const src = resolveVaultOrRemoteImageSrc(ctx.app, img.rawSrc, ctx.sourcePath);
    const itemEl = galleryEl.createDiv({
      cls: 'gallery-item',
      attr: layout === 'bento' && img.span > 1 ? { style: `--span: ${Math.min(img.span, cols)};` } : {},
    });
    if (src) {
      const image = itemEl.createEl('img', {
        cls: 'gallery-img',
        attr: {
          src,
          alt: img.alt,
          loading: 'lazy',
        },
      });
      if (layout === 'fluid' || layout === 'masonry') {
        const updateRatio = () => {
          if (image.naturalWidth && image.naturalHeight) {
            itemEl.style.setProperty('--ratio', (image.naturalWidth / image.naturalHeight).toFixed(3));
          }
        };
        image.onload = updateRatio;
        if (image.complete) updateRatio();
      }
    } else {
      itemEl.createDiv({ cls: 'pm-directive-placeholder', text: `🖼️ ${img.rawSrc}` });
    }
  }
}

function renderCards(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const cols = Math.max(1, Math.min(4, parseInt(block.attributes.cols || '2', 10) || 2));
  const layout = block.attributes.layout === 'vertical' ? 'vertical' : 'horizontal';
  const gap = /^\d+(px|rem)$/.test(block.attributes.gap || '') ? block.attributes.gap : '16px';

  const gridEl = parent.createDiv({
    cls: `cards-grid layout-${layout}`,
    attr: { style: `--cols: ${cols}; --gap: ${gap}` },
  });

  const cardChildren = block.children.filter((c) => c.name === 'card');
  for (const card of cardChildren) {
    renderSingleCard(card, gridEl, ctx);
  }
}

function renderSingleCard(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const title = block.attributes.title || '';
  if (!title) return;

  const desc = block.attributes.desc || block.attributes.description || '';
  const imgAttr = block.attributes.img || block.attributes.image || '';
  const imgSrc = imgAttr ? resolveVaultOrRemoteImageSrc(ctx.app, imgAttr, ctx.sourcePath) : '';
  const rawUrl = block.attributes.url || block.attributes.link || '#';

  const cardEl = parent.createEl('a', {
    cls: 'directive-card',
  });
  attachSafeDirectiveLink(cardEl, rawUrl, ctx);

  if (imgSrc) {
    const imgWrap = cardEl.createDiv({ cls: 'card-image' });
    imgWrap.createEl('img', {
      attr: {
        src: imgSrc,
        alt: title,
        loading: 'lazy',
      },
    });
  }

  const bodyEl = cardEl.createDiv({ cls: 'card-body' });
  bodyEl.createDiv({ cls: 'card-title', text: title });
  if (desc) {
    bodyEl.createEl('p', { cls: 'card-desc', text: desc });
  }
}

function renderBookmark(
  block: ParsedDirectiveBlock,
  parent: HTMLElement,
  ctx: DirectiveRenderContext
): void {
  const rawUrl = block.attributes.url || '';
  const safeUrl = sanitizeSafeUrl(rawUrl, '');
  if (!safeUrl) return;

  let defaultHost = safeUrl;
  try {
    defaultHost = new URL(safeUrl).hostname;
  } catch {
    // keep raw
  }

  const cached = ctx.bookmarkCache[safeUrl];
  const explicitTitle = block.attributes.title || '';
  const explicitDesc = block.attributes.description || block.attributes.desc || '';
  const explicitImg = block.attributes.image
    ? resolveVaultOrRemoteImageSrc(ctx.app, block.attributes.image, ctx.sourcePath)
    : '';
  const explicitFavicon = block.attributes.favicon
    ? resolveVaultOrRemoteImageSrc(ctx.app, block.attributes.favicon, ctx.sourcePath)
    : '';
  const explicitSite = block.attributes.siteName || block.attributes.site || '';

  const cardEl = parent.createDiv({ cls: 'bookmark' });
  const contentEl = cardEl.createDiv({ cls: 'bookmark__content' });
  const titleEl = contentEl.createDiv({
    cls: 'bookmark__title',
    text: explicitTitle || cached?.title || safeUrl,
  });

  const descText = explicitDesc || cached?.description || '';
  const descEl = contentEl.createDiv({
    cls: 'bookmark__description',
    text: descText,
  });
  if (!descText) descEl.addClass('pm-hidden');

  const metaEl = contentEl.createDiv({ cls: 'bookmark__meta' });
  const safeCachedFavicon = cached?.favicon ? sanitizeImageUrl(cached.favicon) : '';
  const initialFaviconUrl =
    explicitFavicon ||
    safeCachedFavicon ||
    (isSafePublicHttpUrl(safeUrl)
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(defaultHost)}&sz=64`
      : '');
  let iconEl: HTMLImageElement | null = null;
  const attachFavicon = (src: string) => {
    if (!src) return;
    if (!iconEl) {
      iconEl = metaEl.createEl('img', {
        cls: 'bookmark__icon link-favicon',
        attr: { src, alt: '', width: '14', height: '14', loading: 'lazy' },
      });
      iconEl.onerror = () => {
        iconEl?.addClass('pm-hidden');
      };
      if (metaEl.firstChild && metaEl.firstChild !== iconEl) {
        metaEl.insertBefore(iconEl, metaEl.firstChild);
      }
    } else {
      iconEl.removeClass('pm-hidden');
      iconEl.setAttribute('src', src);
    }
  };
  if (initialFaviconUrl) {
    attachFavicon(initialFaviconUrl);
  }
  const siteSpan = metaEl.createSpan({
    cls: 'bookmark__site',
    text: explicitSite || cached?.siteName || defaultHost,
  });

  let thumbEl: HTMLElement | null = null;
  const attachThumb = (src: string, altText: string) => {
    if (!src || thumbEl) return;
    thumbEl = cardEl.createDiv({ cls: 'bookmark__thumbnail' });
    const thumbImg = thumbEl.createEl('img', {
      cls: 'bookmark__thumbnail-image',
      attr: { src, alt: altText, loading: 'lazy' },
    });
    thumbImg.onerror = () => {
      thumbEl?.remove();
      thumbEl = null;
    };
  };

  const safeCachedImg = cached?.image ? sanitizeImageUrl(cached.image) : '';
  const initialImg = explicitImg || safeCachedImg || '';
  if (initialImg) {
    attachThumb(initialImg, titleEl.textContent || '');
  }

  const overlayEl = cardEl.createEl('a', {
    cls: 'bookmark__link-overlay',
    attr: { 'aria-label': titleEl.textContent || safeUrl },
  });
  attachSafeDirectiveLink(overlayEl, safeUrl, ctx);

  // Dynamically fetch OpenGraph metadata via requestUrl when missing from cache
  if (!cached && (!explicitTitle || !explicitDesc || !explicitImg) && isSafePublicHttpUrl(safeUrl)) {
    void fetchBookmarkMetadata(safeUrl, ctx.bookmarkCache, ctx.onSaveBookmarkCache).then((fetched) => {
      if (!fetched || !cardEl.isConnected) return;
      if (!explicitTitle && fetched.title) {
        titleEl.setText(fetched.title);
        overlayEl.setAttribute('aria-label', fetched.title);
      }
      if (!explicitDesc && fetched.description) {
        descEl.setText(fetched.description);
        descEl.removeClass('pm-hidden');
      }
      if (!explicitSite && fetched.siteName) {
        siteSpan.setText(fetched.siteName);
      }
      const safeFetchedFavicon = fetched.favicon ? sanitizeImageUrl(fetched.favicon) : '';
      if (!explicitFavicon && safeFetchedFavicon) {
        attachFavicon(safeFetchedFavicon);
      }
      const safeFetchedImg = fetched.image ? sanitizeImageUrl(fetched.image) : '';
      if (!explicitImg && safeFetchedImg && !thumbEl) {
        attachThumb(safeFetchedImg, fetched.title || '');
        if (overlayEl.parentElement === cardEl) {
          cardEl.appendChild(overlayEl);
        }
      }
    });
  }
}

function renderVideo(block: ParsedDirectiveBlock, parent: HTMLElement, ctx: DirectiveRenderContext): void {
  const youtubeRaw = block.attributes.youtube || block.attributes.url || '';
  const bilibiliRaw = block.attributes.bilibili || '';
  const title = block.attributes.title || '';

  const ytId = youtubeRaw ? extractYoutubeId(youtubeRaw) : null;
  const biliId = bilibiliRaw ? extractBilibiliId(bilibiliRaw) : null;
  const biliPage = bilibiliRaw ? extractBilibiliPage(bilibiliRaw) : null;

  if (!ytId && !biliId) {
    parent.createDiv({
      cls: 'pm-directive-placeholder',
      text: renderText(ctx, 'previewVideoLinkRequired'),
    });
    return;
  }

  interface VideoPlatform {
    key: 'youtube' | 'bilibili';
    label: string;
    linkLabel: string;
    watchUrl: string;
    embedUrl: string;
  }

  const platforms: VideoPlatform[] = [];
  if (ytId) {
    platforms.push({
      key: 'youtube',
      label: 'YouTube',
      linkLabel: 'YouTube',
      watchUrl: `https://www.youtube.com/watch?v=${ytId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0`,
    });
  }
  if (biliId) {
    const param = biliId.startsWith('BV')
      ? `bvid=${biliId}`
      : `aid=${biliId.replace(/^av/i, '')}`;
    const pageQuery = biliPage ? `&page=${biliPage}` : '';
    const watchPageSuffix = biliPage ? `?p=${biliPage}` : '';
    platforms.push({
      key: 'bilibili',
      label: 'Bilibili',
      linkLabel: 'Bilibili',
      watchUrl: `https://www.bilibili.com/video/${biliId}${watchPageSuffix}`,
      embedUrl: `https://player.bilibili.com/player.html?${param}${pageQuery}&autoplay=1&high_quality=1&danmaku=0`,
    });
  }

  const isMulti = platforms.length > 1;
  const rootEl = parent.createDiv({ cls: 'youtube-embed' });
  const playerArea = rootEl.createDiv({
    cls: 'youtube-embed__player',
    attr: isMulti
      ? {}
      : {
          role: 'button',
          tabindex: '0',
          'aria-label': renderText(ctx, 'previewPlay', { name: title || platforms[0].label }),
        },
  });

  if (ytId) {
    playerArea.createEl('img', {
      cls: 'youtube-embed__cover',
      attr: {
        src: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        alt: title || renderText(ctx, 'previewVideo'),
        loading: 'lazy',
      },
    });
  } else {
    playerArea.createDiv({
      cls: 'youtube-embed__cover youtube-embed__cover--missing',
      text: platforms[0].label,
    });
  }

  const mountIframe = (embedUrl: string) => {
    playerArea.empty();
    playerArea.addClass('is-playing');
    playerArea.removeAttribute('role');
    playerArea.removeAttribute('tabindex');
    playerArea.createEl('iframe', {
      cls: 'youtube-embed__iframe',
      attr: {
        src: embedUrl,
        title: title || renderText(ctx, 'previewVideo'),
        frameborder: '0',
        referrerpolicy: 'strict-origin-when-cross-origin',
        allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
        allowfullscreen: 'true',
      },
    });
  };

  if (isMulti) {
    const btnGroup = playerArea.createDiv({ cls: 'youtube-embed__platforms' });
    for (const p of platforms) {
      const btn = btnGroup.createEl('button', {
        cls: `youtube-embed__platform-btn youtube-embed__platform-btn--${p.key}`,
        attr: { type: 'button', 'aria-label': renderText(ctx, 'previewPlay', { name: p.label }) },
      });
      btn.createSpan({ text: `▶ ${p.label}`, cls: 'youtube-embed__platform-label' });
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        mountIframe(p.embedUrl);
      };
    }
  } else {
    playerArea.createDiv({ cls: 'youtube-embed__play-btn' });
    playerArea.onclick = (e) => {
      e.preventDefault();
      mountIframe(platforms[0].embedUrl);
    };
    playerArea.onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        mountIframe(platforms[0].embedUrl);
      }
    };
  }

  const infoArea = rootEl.createDiv({ cls: 'youtube-embed__info' });
  if (title) {
    infoArea.createSpan({ cls: 'youtube-embed__title', text: title });
  }
  const linksWrap = infoArea.createDiv({ cls: 'youtube-embed__links' });
  for (const p of platforms) {
    const a = linksWrap.createEl('a', {
      cls: `youtube-embed__link youtube-embed__link--${p.key}`,
      href: p.watchUrl,
      attr: { target: '_blank', rel: 'noopener noreferrer' },
    });
    a.createSpan({ cls: 'youtube-embed__link-text', text: `↗ ${p.linkLabel}` });
  }
}
