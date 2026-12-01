import { Component, editorInfoField, editorLivePreviewField, type App } from 'obsidian';
import type { BookmarkMetaEntry } from '../types';
import { includeMediaParagraphs, parseDocumentDirectives, type ParsedDirectiveBlock } from './parser';
import { renderDirectiveBlock, type DirectiveRenderContext } from './renderer';

export interface LivePreviewHostBridge {
  app: App;
  t?: DirectiveRenderContext['t'];
  isEnabled: () => boolean;
  getSiteUrl?: () => string;
  getBookmarkCache: () => Record<string, BookmarkMetaEntry>;
  saveBookmarkCache: () => Promise<void> | void;
}

interface CMSelectionRange {
  from: number;
  to: number;
}

interface CMEditorState {
  doc: { length: number; toString(): string };
  selection?: { ranges?: CMSelectionRange[] };
  field?: (field: unknown, required?: boolean) => unknown;
}

interface CMEditorView {
  state: CMEditorState;
  posAtDOM?: (node: Node) => number;
  dispatch: (tr: { selection: { anchor: number }; scrollIntoView: boolean }) => void;
  focus: () => void;
}

interface CMTransaction {
  startState: CMEditorState;
  state: CMEditorState;
  docChanged?: boolean;
  selection?: unknown;
  reconfigured?: boolean;
}

interface CMDecorationSet {
  readonly _opaque?: never;
}

interface CMRangeSetBuilder {
  add(from: number, to: number, value: unknown): void;
  finish(): CMDecorationSet;
}

interface CMWidgetType {
  eq(other: CMWidgetType): boolean;
  toDOM(view: CMEditorView): HTMLElement;
  destroy(): void;
  ignoreEvent(event: Event): boolean;
}

interface CMStateModule {
  StateField: {
    define(spec: {
      create(state: CMEditorState): CMDecorationSet;
      update(decos: CMDecorationSet, tr: CMTransaction): CMDecorationSet;
      provide: (field: unknown) => unknown;
    }): unknown;
  };
  RangeSetBuilder: new () => CMRangeSetBuilder;
}

interface CMViewModule {
  Decoration: {
    replace(spec: { widget: CMWidgetType; block: boolean }): unknown;
  };
  EditorView: {
    decorations: {
      from(field: unknown): unknown;
    };
  };
  WidgetType: new () => CMWidgetType;
}

/**
 * Check whether an Obsidian CodeMirror EditorState is currently in Live Preview mode.
 * Returns `false` when the user switches the editor into raw Source Mode!
 */
export function isEditorStateInLivePreview(state: CMEditorState | null | undefined): boolean {
  if (!editorLivePreviewField || typeof state?.field !== 'function') {
    return true;
  }
  try {
    const val = state.field(editorLivePreviewField, false);
    if (typeof val === 'boolean') {
      return val;
    }
  } catch {
    // Field not registered in standalone CM6 test state -> default true
  }
  return true;
}

function resolveEditorSourcePath(state: CMEditorState, fallbackApp: App): string {
  if (editorInfoField && typeof state?.field === 'function') {
    try {
      const info = state.field(editorInfoField, false) as { file?: { path?: string } } | null | undefined;
      if (info?.file?.path) {
        return String(info.file.path);
      }
    } catch {
      // ignore
    }
  }
  return fallbackApp.workspace?.getActiveFile?.()?.path || '';
}

function loadOptionalModule<T>(id: string): T | null {
  try {
    const winReq = (typeof window !== 'undefined'
      ? (window as unknown as { require?: (mod: string) => unknown }).require
      : undefined);
    const loader = typeof winReq === 'function' ? winReq : typeof require === 'function' ? require : null;
    if (!loader) return null;
    return loader(id) as T;
  } catch {
    return null;
  }
}

/**
 * Build a CodeMirror 6 StateField extension that renders Post Master shortcodes
 * as block widgets in Live Preview (and yields raw Markdown in Source Mode or when cursor overlaps).
 */
export function createDirectiveLivePreviewExtension(bridge: LivePreviewHostBridge): unknown[] {
  const cmState = loadOptionalModule<CMStateModule>('@codemirror/state');
  const cmView = loadOptionalModule<CMViewModule>('@codemirror/view');

  if (!cmState || !cmView) {
    // Graceful no-op in non-CM6 unit test environments
    return [];
  }

  const { StateField, RangeSetBuilder } = cmState;
  const { Decoration, EditorView, WidgetType } = cmView;

  class ShortcodeBlockWidget extends WidgetType {
    private block: ParsedDirectiveBlock;
    private sourcePath: string;
    private component: Component | null = null;

    constructor(block: ParsedDirectiveBlock, sourcePath: string) {
      super();
      this.block = block;
      this.sourcePath = sourcePath;
    }

    eq(other: CMWidgetType): boolean {
      if (!(other instanceof ShortcodeBlockWidget)) return false;
      // Compare content + sourcePath only (NOT from/to offsets) so typing above a shortcode
      // never destroys active video iframes or collapses open <details> blocks!
      return (
        this.block.rawText === other.block.rawText &&
        this.sourcePath === other.sourcePath
      );
    }

    toDOM(view: CMEditorView): HTMLElement {
      if (this.component) {
        this.component.unload();
        this.component = null;
      }

      const hostEl = createDiv({ cls: 'pm-cm-shortcode-widget' });

      this.component = new Component();
      this.component.load();

      renderDirectiveBlock(this.block, hostEl, {
        app: bridge.app,
        t: bridge.t,
        sourcePath: this.sourcePath,
        component: this.component,
        isLivePreview: true,
        siteUrl: bridge.getSiteUrl?.(),
        bookmarkCache: bridge.getBookmarkCache(),
        onSaveBookmarkCache: () => bridge.saveBookmarkCache(),
        onEditSource: () => {
          try {
            let targetPos = this.block.from;
            if (typeof view.posAtDOM === 'function') {
              const domPos = view.posAtDOM(hostEl);
              if (typeof domPos === 'number' && domPos >= 0) {
                targetPos = domPos;
              }
            }
            const safePos = Math.max(0, Math.min(targetPos, view.state.doc.length));
            view.dispatch({
              selection: { anchor: safePos },
              scrollIntoView: true,
            });
            view.focus();
          } catch {
            // ignore
          }
        },
      });

      return hostEl;
    }

    destroy(): void {
      if (this.component) {
        this.component.unload();
        this.component = null;
      }
    }

    ignoreEvent(event: Event): boolean {
      if (event.type === 'wheel' || event.type === 'scroll') {
        return false;
      }
      return true;
    }
  }

  function buildDecorations(state: CMEditorState): CMDecorationSet {
    const builder = new RangeSetBuilder();
    if (!bridge.isEnabled()) {
      return builder.finish();
    }

    // Respect Obsidian Source Mode: render raw Markdown when Live Preview is turned off!
    if (!isEditorStateInLivePreview(state)) {
      return builder.finish();
    }

    const docText = state.doc.toString();
    if (!docText.includes('::')) {
      return builder.finish();
    }

    const blocks = includeMediaParagraphs(parseDocumentDirectives(docText), docText);
    if (blocks.length === 0) {
      return builder.finish();
    }

    const sourcePath = resolveEditorSourcePath(state, bridge.app);
    const selectionRanges = state.selection?.ranges ?? [];

    for (const block of blocks) {
      if (block.from < 0 || block.to > docText.length || block.from > block.to) {
        continue;
      }

      const overlapsSelection = selectionRanges.some(
        (r) => r.from <= block.to && r.to >= block.from
      );
      if (overlapsSelection) {
        continue;
      }

      const deco = Decoration.replace({
        widget: new ShortcodeBlockWidget(block, sourcePath),
        block: true,
      });
      builder.add(block.from, block.to, deco);
    }

    return builder.finish();
  }

  const field = StateField.define({
    create(state: CMEditorState) {
      return buildDecorations(state);
    },
    update(decos: CMDecorationSet, tr: CMTransaction) {
      const prevLP = isEditorStateInLivePreview(tr.startState);
      const nextLP = isEditorStateInLivePreview(tr.state);
      if (tr.docChanged || tr.selection || tr.reconfigured || prevLP !== nextLP) {
        return buildDecorations(tr.state);
      }
      return decos;
    },
    provide: (f: unknown) => EditorView.decorations.from(f),
  });

  return [field];
}
