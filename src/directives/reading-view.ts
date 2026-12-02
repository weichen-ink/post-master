import {
  Component,
  MarkdownRenderChild,
  MarkdownRenderer,
  type App,
  type MarkdownPostProcessorContext,
} from 'obsidian';
import type { BookmarkMetaEntry } from '../types';
import { includeMediaParagraphs, parseDocumentDirectives, type ParsedDirectiveBlock } from './parser';
import { renderDirectiveBlock, type DirectiveRenderContext } from './renderer';

export interface ReadingViewHostBridge {
  app: App;
  t?: DirectiveRenderContext['t'];
  isEnabled: () => boolean;
  getSiteUrl?: () => string;
  getBookmarkCache: () => Record<string, BookmarkMetaEntry>;
  saveBookmarkCache?: () => Promise<void> | void;
}

function createManagedRenderChild(
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext
): Component {
  const child =
    typeof MarkdownRenderChild === 'function'
      ? new MarkdownRenderChild(el)
      : new Component();
  if (typeof ctx?.addChild === 'function') {
    ctx.addChild(child);
  } else {
    child.load();
  }
  return child;
}

/**
 * Create a Reading View MarkdownPostProcessor that accurately renders single-line,
 * consecutive, inline-adjacent, and multi-paragraph container directives without
 * losing surrounding prose or leaking Component lifecycles.
 */
export function createDirectivePostProcessor(bridge: ReadingViewHostBridge) {
  let cachedDocId = '';
  let cachedText = '';
  let cachedBlocks: ParsedDirectiveBlock[] = [];

  const getParsedBlocks = (docId: string, text: string): ParsedDirectiveBlock[] => {
    if (docId && docId === cachedDocId && text === cachedText) {
      return cachedBlocks;
    }
    cachedDocId = docId;
    cachedText = text;
    cachedBlocks = includeMediaParagraphs(parseDocumentDirectives(text), text);
    return cachedBlocks;
  };

  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    if (el.classList.contains('pm-directive-hidden-continuation')) {
      el.removeClass('pm-directive-hidden-continuation');
    }
    if (!bridge.isEnabled()) return;

    const sectionInfo = ctx?.getSectionInfo?.(el);
    if (sectionInfo && sectionInfo.text && sectionInfo.text.includes('::')) {
      const blocks = getParsedBlocks(ctx.docId || '', sectionInfo.text);
      if (blocks.length > 0) {
        const overlapping = blocks.filter(
          (b) => b.endLine >= sectionInfo.lineStart && b.startLine <= sectionInfo.lineEnd
        );

        if (overlapping.length > 0) {
          // Case 1: Pure interior/closing continuation of a multi-section container rendered earlier
          if (
            overlapping.length === 1 &&
            sectionInfo.lineStart > overlapping[0].startLine &&
            sectionInfo.lineEnd <= overlapping[0].endLine
          ) {
            el.empty();
            el.addClass('pm-directive-hidden-continuation');
            return;
          }

          // Case 2: Reconstruct exact sequence of prose slices + directive blocks in this section
          const docLines = sectionInfo.text.split('\n').map((l) => l.replace(/\r$/, ''));
          const childComp = createManagedRenderChild(el, ctx);
          el.empty();

          let cursorLine = sectionInfo.lineStart;
          for (const block of overlapping) {
            if (block.startLine > cursorLine) {
              const proseMd = docLines.slice(cursorLine, block.startLine).join('\n').trim();
              if (proseMd) {
                const proseDiv = el.createDiv({ cls: 'pm-section-prose-slice' });
                if (typeof MarkdownRenderer?.render === 'function') {
                  void MarkdownRenderer.render(
                    bridge.app,
                    proseMd,
                    proseDiv,
                    ctx.sourcePath || '',
                    childComp
                  );
                } else {
                  proseDiv.createEl('p', { text: proseMd });
                }
              }
            }

            // Only render the directive here if its opening line belongs to this section;
            // if `block.startLine < sectionInfo.lineStart`, it was already rendered by its start section!
            if (block.startLine >= sectionInfo.lineStart) {
              renderDirectiveBlock(block, el, {
                app: bridge.app,
                t: bridge.t,
                sourcePath: ctx.sourcePath || '',
                component: childComp,
                isLivePreview: false,
                siteUrl: bridge.getSiteUrl?.(),
                bookmarkCache: bridge.getBookmarkCache(),
                onSaveBookmarkCache: bridge.saveBookmarkCache,
              });
            }

            cursorLine = Math.max(cursorLine, block.endLine + 1);
          }

          if (cursorLine <= sectionInfo.lineEnd) {
            const tailMd = docLines.slice(cursorLine, sectionInfo.lineEnd + 1).join('\n').trim();
            if (tailMd) {
              const tailDiv = el.createDiv({ cls: 'pm-section-prose-slice' });
              if (typeof MarkdownRenderer?.render === 'function') {
                void MarkdownRenderer.render(
                  bridge.app,
                  tailMd,
                  tailDiv,
                  ctx.sourcePath || '',
                  childComp
                );
              } else {
                tailDiv.createEl('p', { text: tailMd });
              }
            }
          }

          return;
        }
      }
    }

    // Fallback when `getSectionInfo` is null (e.g. embedded preview or standalone unit tests):
    // Never hijack inline code/pre elements (such as `` `::video` `` inside a Markdown table cell).
    const findCodeOrPre = (root: HTMLElement): Element | null => {
      const stack: Element[] = Array.from(root.children || []);
      while (stack.length > 0) {
        const node = stack.shift();
        if (!node) continue;
        const tag = node.tagName?.toUpperCase();
        if (tag === 'CODE' || tag === 'PRE') return node;
        if (node.children?.length) stack.push(...Array.from(node.children));
      }
      return null;
    };
    const codeOnly = findCodeOrPre(el);
    const rawText = (el.textContent || '').trim();
    if (!rawText.includes('::')) return;
    if (codeOnly && (codeOnly.textContent || '').trim() === rawText) return;

    const directBlocks = includeMediaParagraphs(parseDocumentDirectives(rawText, { skipFrontmatter: false }), rawText);
    if (directBlocks.length > 0 && rawText.startsWith('::')) {
      const childComp = createManagedRenderChild(el, ctx);
      el.empty();
      for (const block of directBlocks) {
        renderDirectiveBlock(block, el, {
          app: bridge.app,
          t: bridge.t,
          sourcePath: ctx.sourcePath || '',
          component: childComp,
          isLivePreview: false,
          siteUrl: bridge.getSiteUrl?.(),
          bookmarkCache: bridge.getBookmarkCache(),
          onSaveBookmarkCache: bridge.saveBookmarkCache,
        });
      }
    }
  };
}
