import { setIcon, type App, type Editor, type Menu } from 'obsidian';
import { IMAGE_EXTENSIONS } from '../constants';
import { translate, type TranslationKey } from '../i18n';
import { PostMasterModal, returnOrClose } from '../ui/modal';
import { moduleHeading, openModalSafely } from '../ui/navigation';

export type ShortcodeInsertType =
  | 'columns2'
  | 'columns3'
  | 'collapse'
  | 'video'
  | 'media'
  | 'gallery'
  | 'bookmark'
  | 'cards'
  | 'button';

const SELECTION_WRAPPING_TYPES = new Set<ShortcodeInsertType>([
  'columns2',
  'columns3',
  'collapse',
  'button',
]);

export interface InserterPluginHost {
  app: App;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

function escapeAttrValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

export function doesShortcodeWrapSelection(type: ShortcodeInsertType): boolean {
  return SELECTION_WRAPPING_TYPES.has(type);
}

export function generateShortcodeSnippet(
  type: ShortcodeInsertType,
  selectedText = '',
  params: Record<string, string | boolean> = {},
  t: InserterPluginHost['t'] = (key, values) => translate('auto', key, values)
): string {
  const sel = selectedText.trim();

  switch (type) {
    case 'columns2': {
      const leftContent = sel || String(params.colLeft || t('insColumnText', { number: 1 }));
      const rightContent = String(params.colRight || t('insColumnText', { number: 2 }));
      return [
        '::::columns{cols=2}',
        '',
        ':::col',
        leftContent,
        ':::',
        '',
        ':::col',
        rightContent,
        ':::',
        '',
        '::::',
      ].join('\n');
    }

    case 'columns3': {
      const firstCol = sel || String(params.col1 || t('insColumnText', { number: 1 }));
      const secondCol = String(params.col2 || t('insColumnText', { number: 2 }));
      const thirdCol = String(params.col3 || t('insColumnText', { number: 3 }));
      return [
        '::::columns{cols=3}',
        '',
        ':::col',
        firstCol,
        ':::',
        '',
        ':::col',
        secondCol,
        ':::',
        '',
        ':::col',
        thirdCol,
        ':::',
        '',
        '::::',
      ].join('\n');
    }

    case 'collapse': {
      const title = String(params.title || t('insCollapseText')).replace(/\]/g, '');
      const openAttr = params.open ? '{open}' : '';
      const body = sel || String(params.bodyPlaceholder || t('insCollapseBody'));
      return [`:::collapse[${title}]${openAttr}`, body, ':::'].join('\n');
    }

    case 'video': {
      const parts: string[] = [];
      if (params.youtube) parts.push(`youtube="${escapeAttrValue(String(params.youtube))}"`);
      if (params.bilibili) parts.push(`bilibili="${escapeAttrValue(String(params.bilibili))}"`);
      if (params.title) parts.push(`title="${escapeAttrValue(String(params.title))}"`);
      if (parts.length === 0) parts.push('youtube="https://youtu.be/VIDEO_ID"');
      return `::video{${parts.join(' ')}}`;
    }

    case 'media': {
      const rawSrc = String(params.src || 'image.png').trim();
      const formattedSrc =
        rawSrc.startsWith('http') || rawSrc.startsWith('[[') || rawSrc.startsWith('[')
          ? rawSrc
          : `[[${rawSrc}]]`;
      const parts = [`src="${escapeAttrValue(formattedSrc)}"`];
      if (params.alt) parts.push(`alt="${escapeAttrValue(String(params.alt))}"`);
      if (params.align && params.align !== 'center') {
        parts.push(`align="${escapeAttrValue(String(params.align))}"`);
      }
      if (params.width) parts.push(`width="${escapeAttrValue(String(params.width))}"`);
      if (params.shape === 'circle') parts.push('shape="circle"');
      if (params.caption) parts.push(`caption="${escapeAttrValue(String(params.caption))}"`);
      return `::media{${parts.join(' ')}}`;
    }

    case 'gallery': {
      const layout = String(params.layout || 'grid');
      const header = layout !== 'grid' ? `:::gallery{layout="${escapeAttrValue(layout)}"}` : ':::gallery';
      const lines = String(params.images || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const imgBody = lines.length > 0 ? lines.join('\n') : '![[image-1.jpg]]\n![[image-2.jpg]]';
      return [header, imgBody, ':::'].join('\n');
    }

    case 'bookmark': {
      const parts = [`url="${escapeAttrValue(String(params.url || 'https://obsidian.md'))}"`];
      if (params.title) parts.push(`title="${escapeAttrValue(String(params.title))}"`);
      if (params.desc) parts.push(`description="${escapeAttrValue(String(params.desc))}"`);
      return `::bookmark{${parts.join(' ')}}`;
    }

    case 'cards': {
      const cols = String(params.cols || '2');
      const layout = String(params.layout || 'horizontal');
      const c1 = escapeAttrValue(String(params.cardTitle1 || t('insExampleCardTitle', { number: 1 })));
      const c2 = escapeAttrValue(String(params.cardTitle2 || t('insExampleCardTitle', { number: 2 })));
      const d1 = escapeAttrValue(String(params.cardDesc || t('insExampleCardDesc')));
      return [
        `:::cards{cols=${cols} layout="${escapeAttrValue(layout)}"}`,
        `::card{title="${c1}" desc="${d1}" img="[[cover-1.jpg]]" url="/posts"}`,
        '',
        `::card{title="${c2}" desc="${d1}" img="[[cover-2.jpg]]" url="/about"}`,
        ':::',
      ].join('\n');
    }

    case 'button': {
      const text = escapeAttrValue(String(params.text || sel || t('insButtonText')));
      const href = escapeAttrValue(String(params.href || 'https://example.com'));
      const style = escapeAttrValue(String(params.style || 'green'));
      return `::button{text="${text}" href="${href}" style="${style}"}`;
    }
  }
}

export function insertSnippetIntoEditor(
  editor: Editor,
  snippet: string,
  wrapsSelection = true
): void {
  const selection = editor.getSelection();
  if (selection && wrapsSelection) {
    editor.replaceSelection(`\n${snippet}\n`);
    editor.focus?.();
    return;
  }

  // For non-wrapping blocks (video, media, gallery, bookmark, cards), never overwrite active selection!
  const cursor = selection ? editor.getCursor('to') : editor.getCursor();
  const currentLine = editor.getLine(cursor.line) || '';
  const prefix = currentLine.trim().length > 0 ? '\n\n' : '';
  editor.replaceRange(`${prefix}${snippet}\n`, cursor);
  editor.focus?.();
}

export class InsertDirectiveModal extends PostMasterModal {
  plugin: InserterPluginHost;
  private editor: Editor;
  private selectedType: ShortcodeInsertType;

  constructor(
    app: App,
    plugin: InserterPluginHost,
    editor: Editor,
    initialType: ShortcodeInsertType = 'columns2'
  ) {
    super(app);
    this.plugin = plugin;
    this.editor = editor;
    this.selectedType = initialType;
  }

  onOpen(): void {
    this.modalEl?.addClass?.('pm-insert-dialog');
    this.renderForm();
  }

  onClose(): void {
    this.modalEl?.removeClass?.('pm-insert-dialog');
    this.contentEl.empty();
  }

  private renderForm(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);

    moduleHeading(this, contentEl, {
      titleKey: 'insModalTitle',
      icon: 'sparkles',
    });

    const box = contentEl.createDiv({ cls: 'pm-section-box' });

    const typeRow = box.createDiv({ cls: 'pm-form-row' });
    typeRow.createEl('label', { cls: 'pm-form-label', text: t('insChooseType') });
    const typeSelect = typeRow.createEl('select', { cls: 'dropdown pm-form-input' });

    const groups: Array<{
      labelKey: TranslationKey;
      items: Array<[ShortcodeInsertType, TranslationKey]>;
    }> = [
      {
        labelKey: 'insGroupText',
        items: [
          ['columns2', 'insTypeColumns2'],
          ['columns3', 'insTypeColumns3'],
          ['collapse', 'insTypeCollapse'],
        ],
      },
      {
        labelKey: 'insGroupMedia',
        items: [
          ['media', 'insTypeMedia'],
          ['gallery', 'insTypeGallery'],
          ['video', 'insTypeVideo'],
        ],
      },
      {
        labelKey: 'insGroupCard',
        items: [
          ['bookmark', 'insTypeBookmark'],
          ['cards', 'insTypeCards'],
          ['button', 'insTypeButton'],
        ],
      },
    ];

    for (const group of groups) {
      const optgroup = typeSelect.createEl('optgroup', { attr: { label: t(group.labelKey) } });
      for (const [val, labelKey] of group.items) {
        const opt = optgroup.createEl('option', { value: val, text: t(labelKey) });
        if (val === this.selectedType) opt.selected = true;
      }
    }

    typeSelect.onchange = () => {
      this.selectedType = typeSelect.value as ShortcodeInsertType;
      this.renderForm();
    };

    const descKeys: Record<ShortcodeInsertType, TranslationKey> = {
      columns2: 'insDescColumns2',
      columns3: 'insDescColumns3',
      collapse: 'insDescCollapse',
      video: 'insDescVideo',
      media: 'insDescMedia',
      gallery: 'insDescGallery',
      bookmark: 'insDescBookmark',
      cards: 'insDescCards',
      button: 'insDescButton',
    };
    box.createDiv({ cls: 'pm-form-hint', text: t(descKeys[this.selectedType]) });

    const state: Record<string, string | boolean> = {};
    const fieldsContainer = box.createDiv({ cls: 'pm-form-fields' });

    const addTextField = (
      key: string,
      labelKey: TranslationKey,
      placeholder = '',
      defaultVal = ''
    ): HTMLInputElement => {
      state[key] = defaultVal;
      const row = fieldsContainer.createDiv({ cls: 'pm-form-row' });
      row.createEl('label', { cls: 'pm-form-label', text: t(labelKey) });
      const input = row.createEl('input', {
        type: 'text',
        cls: 'pm-form-input',
        placeholder,
        value: defaultVal,
      });
      input.oninput = () => {
        state[key] = input.value;
      };
      return input;
    };

    const addSelectField = (
      key: string,
      labelKey: TranslationKey,
      choices: Array<[string, string]>,
      defaultVal: string
    ) => {
      state[key] = defaultVal;
      const row = fieldsContainer.createDiv({ cls: 'pm-form-row' });
      row.createEl('label', { cls: 'pm-form-label', text: t(labelKey) });
      const sel = row.createEl('select', { cls: 'dropdown pm-form-input' });
      for (const [val, label] of choices) {
        const o = sel.createEl('option', { value: val, text: label });
        if (val === defaultVal) o.selected = true;
      }
      sel.onchange = () => {
        state[key] = sel.value;
      };
    };

    const vaultImages = (this.app.vault?.getFiles?.() || [])
      .filter((f) => IMAGE_EXTENSIONS.has((f.extension || '').toLowerCase()))
      .slice(0, 80);

    if (this.selectedType === 'collapse') {
      addTextField('title', 'insFieldTitle', t('insCollapseText'), t('insCollapseText'));
      const chkRow = fieldsContainer.createEl('label', { cls: 'pm-check-row' });
      const chk = chkRow.createEl('input', { type: 'checkbox' });
      chk.onchange = () => {
        state.open = chk.checked;
      };
      chkRow.createSpan({ text: t('insFieldDefaultOpen') });
    } else if (this.selectedType === 'video') {
      addTextField('youtube', 'insFieldYoutube', 'https://www.youtube.com/watch?v=...');
      addTextField('bilibili', 'insFieldBilibili', 'https://www.bilibili.com/video/BV...');
      addTextField('title', 'insFieldTitle', '');
    } else if (this.selectedType === 'media') {
      const srcInput = addTextField('src', 'insFieldImageSrc', '[[avatar.jpg]] / https://...');
      if (vaultImages.length > 0) {
        const pickRow = fieldsContainer.createDiv({ cls: 'pm-form-row' });
        pickRow.createEl('label', { cls: 'pm-form-label', text: t('insFieldPickVaultImg') });
        const pickSel = pickRow.createEl('select', { cls: 'dropdown pm-form-input' });
        pickSel.createEl('option', { value: '', text: '—' });
        for (const imgFile of vaultImages) {
          pickSel.createEl('option', { value: imgFile.name, text: imgFile.path });
        }
        pickSel.onchange = () => {
          if (pickSel.value) {
            srcInput.value = `[[${pickSel.value}]]`;
            state.src = srcInput.value;
          }
        };
      }
      addSelectField(
        'align',
        'insFieldAlign',
        [
          ['center', t('insAlignCenter')],
          ['right', t('insAlignRight')],
          ['left', t('insAlignLeft')],
        ],
        'center'
      );
      addSelectField(
        'shape',
        'insFieldShape',
        [
          ['rect', t('insShapeRect')],
          ['circle', t('insShapeCircle')],
        ],
        'rect'
      );
      addTextField('width', 'insFieldWidth', '320');
      addTextField('caption', 'insFieldCaption', '');
    } else if (this.selectedType === 'gallery') {
      addSelectField(
        'layout',
        'insFieldGalleryLayout',
        [
          ['grid', t('insGalleryGrid')],
          ['fluid', t('insGalleryFluid')],
          ['bento', t('insGalleryBento')],
        ],
        'grid'
      );
      const areaRow = fieldsContainer.createDiv({ cls: 'pm-form-row' });
      areaRow.createEl('label', { cls: 'pm-form-label', text: t('insFieldGalleryImages') });
      const defaultImgs =
        vaultImages.length >= 2
          ? `![[${vaultImages[0].name}]]\n![[${vaultImages[1].name}]]`
          : '![[image-1.jpg]]\n![[image-2.jpg]]';
      state.images = defaultImgs;
      const ta = areaRow.createEl('textarea', {
        cls: 'pm-form-textarea',
        text: defaultImgs,
      });
      ta.value = defaultImgs;
      ta.oninput = () => {
        state.images = ta.value;
      };
    } else if (this.selectedType === 'bookmark') {
      addTextField('url', 'insFieldUrl', 'https://obsidian.md', 'https://');
      addTextField('title', 'insFieldTitle', '');
      addTextField('desc', 'insFieldDesc', '');
    } else if (this.selectedType === 'cards') {
      addSelectField(
        'cols',
        'insCardsCols',
        [
          ['2', '2'],
          ['3', '3'],
        ],
        '2'
      );
      addSelectField(
        'layout',
        'insCardsLayout',
        [
          ['horizontal', t('insCardsHorizontal')],
          ['vertical', t('insCardsVertical')],
        ],
        'horizontal'
      );
    } else if (this.selectedType === 'button') {
      addTextField('text', 'insFieldBtnText', t('insTypeButton'), this.editor.getSelection().trim() || t('insButtonText'));
      addTextField('href', 'insFieldUrl', 'https://...', '/posts');
      addSelectField(
        'style',
        'insFieldBtnStyle',
        [
          ['green', 'Green'],
          ['blue', 'Blue'],
          ['orange', 'Orange'],
          ['purple', 'Purple'],
          ['gray', 'Gray'],
        ],
        'green'
      );
    }

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    const cancelBtn = btnRow.createEl('button', {
      text: t('cancelBtn'),
      attr: { type: 'button' },
    });
    cancelBtn.onclick = () => returnOrClose(this);

    const submitBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      attr: { type: 'button' },
    });
    setIcon(submitBtn.createSpan({ cls: 'pm-btn-icon-left' }), 'plus');
    submitBtn.createSpan({ text: t('insInsertBtn') });
    submitBtn.onclick = () => {
      const wraps = doesShortcodeWrapSelection(this.selectedType);
      const sel = wraps ? this.editor.getSelection() : '';
      const snippet = generateShortcodeSnippet(this.selectedType, sel, state, t);
      insertSnippetIntoEditor(this.editor, snippet, wraps);
      this.close();
    };
  }
}

export function populateEditorInsertMenu(
  menu: Menu,
  editor: Editor,
  plugin: InserterPluginHost
): void {
  const t = plugin.t.bind(plugin);

  menu.addItem((item) => {
    item.setTitle(t('menuInsertLayout')).setIcon('sparkles');
    const sub = typeof item.setSubmenu === 'function' ? item.setSubmenu() : null;

    if (!sub) {
      // Fallback on hosts without submenu support: open unified InsertDirectiveModal
      item.onClick(() => {
        void openModalSafely(new InsertDirectiveModal(plugin.app, plugin, editor, 'columns2'));
      });
      return;
    }

    // Pure container layouts insert/wrap selection immediately with 1 click!
    const quickContainerItems: Array<[ShortcodeInsertType, TranslationKey, string]> = [
      ['columns2', 'insTypeColumns2', 'columns-2'],
      ['columns3', 'insTypeColumns3', 'columns-3'],
      ['collapse', 'insTypeCollapse', 'chevrons-up-down'],
    ];

    for (const [type, labelKey, icon] of quickContainerItems) {
      sub.addItem((subItem) => {
        subItem
          .setTitle(t(labelKey))
          .setIcon(icon)
          .onClick(() => {
            const snippet = generateShortcodeSnippet(type, editor.getSelection(), {}, t);
            insertSnippetIntoEditor(editor, snippet, true);
          });
      });
    }

    sub.addSeparator?.();

    const mediaItems: Array<[ShortcodeInsertType, TranslationKey, string]> = [
      ['media', 'insTypeMedia', 'image'],
      ['gallery', 'insTypeGallery', 'layout-grid'],
      ['video', 'insTypeVideo', 'video'],
    ];

    for (const [type, labelKey, icon] of mediaItems) {
      sub.addItem((subItem) => {
        subItem
          .setTitle(t(labelKey))
          .setIcon(icon)
          .onClick(() => {
            void openModalSafely(new InsertDirectiveModal(plugin.app, plugin, editor, type));
          });
      });
    }

    sub.addSeparator?.();

    const cardItems: Array<[ShortcodeInsertType, TranslationKey, string]> = [
      ['bookmark', 'insTypeBookmark', 'bookmark'],
      ['cards', 'insTypeCards', 'credit-card'],
      ['button', 'insTypeButton', 'mouse-pointer-click'],
    ];

    for (const [type, labelKey, icon] of cardItems) {
      sub.addItem((subItem) => {
        subItem
          .setTitle(t(labelKey))
          .setIcon(icon)
          .onClick(() => {
            void openModalSafely(new InsertDirectiveModal(plugin.app, plugin, editor, type));
          });
      });
    }
  });
}
