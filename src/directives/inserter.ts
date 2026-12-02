import { setIcon, type App, type Editor, type Menu } from 'obsidian';
import { translate, type TranslationKey } from '../i18n';
import { attachVaultImageAutocomplete } from '../ui/image-input';
import { PostMasterModal, returnOrClose } from '../ui/modal';
import { moduleHeading, openModalSafely } from '../ui/navigation';
import { extractGalleryImages, parseDocumentDirectives, type ParsedDirectiveBlock } from './parser';

export type ShortcodeInsertType =
  | 'columns'
  | 'columns2'
  | 'columns3'
  | 'collapse'
  | 'video'
  | 'media'
  | 'gallery'
  | 'bookmark'
  | 'cards'
  | 'button';

export type CanonicalDirectiveType =
  | 'columns'
  | 'collapse'
  | 'video'
  | 'media'
  | 'gallery'
  | 'bookmark'
  | 'cards'
  | 'button';

export type EditableDirectiveKind = CanonicalDirectiveType | 'card';

export interface CardDraftItem {
  title: string;
  desc: string;
  img: string;
  url: string;
}

export interface GalleryDraftItem {
  src: string;
  span: number;
}

const SELECTION_WRAPPING_TYPES = new Set<ShortcodeInsertType>([
  'columns',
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

function formatImageAttr(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('[[') ||
    trimmed.startsWith('[')
  ) {
    return trimmed;
  }
  return `[[${trimmed}]]`;
}

function formatGalleryItem(item: GalleryDraftItem, allowSpan: boolean): string {
  const src = item.src.trim();
  if (!src) return '';
  const span = allowSpan && item.span > 1 ? Math.min(3, Math.floor(item.span)) : 1;
  if (src.startsWith('![[') || src.startsWith('![') || src.startsWith('[')) {
    return src;
  }
  if (/^https?:\/\//i.test(src)) {
    return span > 1 ? `![{span=${span}}](${src})` : `![](${src})`;
  }
  return span > 1 ? `![[${src}|{span=${span}}]]` : `![[${src}]]`;
}

function formatGalleryLine(raw: string): string {
  return formatGalleryItem({ src: raw, span: 1 }, false);
}

function parseGalleryDraftItems(innerContent: string): GalleryDraftItem[] {
  const parsed = extractGalleryImages(innerContent);
  if (parsed.length > 0) {
    return parsed.map((p) => ({ src: p.rawSrc, span: p.span || 1 }));
  }
  return innerContent
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((src) => ({ src, span: 1 }));
}

function serializeCardItem(item: CardDraftItem): string {
  const parts: string[] = [];
  const title = item.title.trim();
  const desc = item.desc.trim();
  const img = formatImageAttr(item.img);
  const url = item.url.trim();
  if (title) parts.push(`title="${escapeAttrValue(title)}"`);
  if (desc) parts.push(`desc="${escapeAttrValue(desc)}"`);
  if (img) parts.push(`img="${escapeAttrValue(img)}"`);
  if (url) parts.push(`url="${escapeAttrValue(url)}"`);
  return `::card{${parts.join(' ')}}`;
}

function parseCardsFromBlock(block: ParsedDirectiveBlock): CardDraftItem[] {
  const cardBlocks =
    block.children.length > 0
      ? block.children.filter((c) => c.name === 'card')
      : parseDocumentDirectives(block.innerContent, { skipFrontmatter: false }).filter((c) => c.name === 'card');

  return cardBlocks.map((c) => ({
    title: c.attributes.title || '',
    desc: c.attributes.desc || c.attributes.description || '',
    img: c.attributes.img || c.attributes.image || c.attributes.src || '',
    url: c.attributes.url || c.attributes.href || '',
  }));
}

function makeDefaultCards(count: number, t: InserterPluginHost['t']): CardDraftItem[] {
  const result: CardDraftItem[] = [];
  for (let i = 0; i < count; i++) {
    result.push({
      title: t('insExampleCardTitle', { number: i + 1 }),
      desc: t('insExampleCardDesc'),
      img: '',
      url: i === 0 ? '/posts' : '/about',
    });
  }
  return result;
}

export function doesShortcodeWrapSelection(type: ShortcodeInsertType): boolean {
  return SELECTION_WRAPPING_TYPES.has(type);
}

export function generateShortcodeSnippet(
  type: ShortcodeInsertType,
  selectedText = '',
  params: Record<string, unknown> = {},
  t: InserterPluginHost['t'] = (key, values) => translate('auto', key, values)
): string {
  const sel = selectedText.trim();

  switch (type) {
    case 'columns':
    case 'columns2':
    case 'columns3': {
      const defaultCols = type === 'columns3' ? 3 : 2;
      const colsNum = Math.max(2, Math.min(4, parseInt(String(params.cols || defaultCols), 10) || defaultCols));
      const rawCols = Array.isArray(params.columns) ? (params.columns as string[]) : null;
      const colBodies: string[] = [];
      for (let i = 0; i < colsNum; i++) {
        if (rawCols && rawCols[i] !== undefined) {
          colBodies.push(String(rawCols[i]).trim() || t('insColumnText', { number: i + 1 }));
        } else if (i === 0) {
          colBodies.push(sel || String(params.colLeft || params.col1 || t('insColumnText', { number: 1 })));
        } else if (i === 1) {
          colBodies.push(String(params.colRight || params.col2 || t('insColumnText', { number: 2 })));
        } else {
          colBodies.push(String(params[`col${i + 1}`] || t('insColumnText', { number: i + 1 })));
        }
      }
      const lines = [`::::columns{cols=${colsNum}}`];
      for (const body of colBodies) {
        lines.push('', ':::col', body, ':::');
      }
      lines.push('', '::::');
      return lines.join('\n');
    }

    case 'collapse': {
      const title = String(params.title || t('insCollapseText')).replace(/\]/g, '').trim();
      const openAttr = params.open ? '{open}' : '';
      const body = String(params.body || sel || params.bodyPlaceholder || t('insCollapseBody')).trim();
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
      const formattedSrc = formatImageAttr(String(params.src || 'image.png'));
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
      const layout = String(params.layout || 'grid').trim();
      const cols = String(params.cols || '').trim();
      const wide = Boolean(params.wide);
      const attrs: string[] = [];
      if (layout && layout !== 'grid') attrs.push(`layout="${escapeAttrValue(layout)}"`);
      if (cols) attrs.push(`cols=${escapeAttrValue(cols)}`);
      if (wide) attrs.push('width="wide"');
      const header = attrs.length > 0 ? `:::gallery{${attrs.join(' ')}}` : ':::gallery';
      const allowSpan = layout === 'bento';
      let lines: string[] = [];
      if (Array.isArray(params.galleryItems)) {
        lines = (params.galleryItems as GalleryDraftItem[])
          .map((item) => formatGalleryItem(item, allowSpan))
          .filter(Boolean);
      } else {
        lines = String(params.images || '')
          .split(/\r?\n/)
          .map(formatGalleryLine)
          .filter(Boolean);
      }
      const imgBody = lines.length > 0 ? lines.join('\n') : '![[image-1.jpg]]\n![[image-2.jpg]]';
      return [header, imgBody, ':::'].join('\n');
    }

    case 'bookmark': {
      const parts = [`url="${escapeAttrValue(String(params.url || 'https://obsidian.md'))}"`];
      if (params.title) parts.push(`title="${escapeAttrValue(String(params.title))}"`);
      if (params.desc) parts.push(`description="${escapeAttrValue(String(params.desc))}"`);
      if (params.image) {
        const formatted = formatImageAttr(String(params.image));
        if (formatted) parts.push(`image="${escapeAttrValue(formatted)}"`);
      }
      return `::bookmark{${parts.join(' ')}}`;
    }

    case 'cards': {
      const cols = String(params.cols || '2').trim();
      const layout = String(params.layout || 'horizontal').trim();
      const cardItems = Array.isArray(params.cards)
        ? (params.cards as CardDraftItem[])
        : null;

      if (cardItems && cardItems.length > 0) {
        const body = cardItems.map(serializeCardItem).join('\n\n');
        return [`:::cards{cols=${escapeAttrValue(cols)} layout="${escapeAttrValue(layout)}"}`, body, ':::'].join('\n');
      }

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

export function serializeEditedDirective(
  block: ParsedDirectiveBlock,
  params: Record<string, unknown>,
  t: InserterPluginHost['t'] = (key, values) => translate('auto', key, values)
): string {
  const name = block.name;

  if (name === 'collapse' || name === 'details') {
    const title = String(params.title || t('insCollapseText')).replace(/\]/g, '').trim();
    const openAttr = params.open ? '{open}' : '';
    const body = String(params.body ?? block.innerContent).trim() || t('insCollapseBody');
    return [`:::collapse[${title}]${openAttr}`, body, ':::'].join('\n');
  }

  if (name === 'columns' || name === 'cols') {
    const colsNum = Math.max(2, Math.min(4, parseInt(String(params.cols || '2'), 10) || 2));
    const draftCols = Array.isArray(params.columns) ? (params.columns as string[]) : null;
    const existingCols = block.children.filter((c) => c.name === 'col').map((c) => c.innerContent.trim());
    const colBodies: string[] = [];
    for (let i = 0; i < colsNum; i++) {
      const val = draftCols?.[i] ?? existingCols[i] ?? t('insColumnText', { number: i + 1 });
      colBodies.push(String(val).trim() || t('insColumnText', { number: i + 1 }));
    }
    const parts = [`::::columns{cols=${colsNum}}`];
    for (const body of colBodies) {
      parts.push('', ':::col', body, ':::');
    }
    parts.push('', '::::');
    return parts.join('\n');
  }

  if (name === 'video') {
    return generateShortcodeSnippet('video', '', params, t);
  }

  if (name === 'media') {
    const formattedSrc = formatImageAttr(String(params.src || block.attributes.src || 'image.png'));
    const parts = [`src="${escapeAttrValue(formattedSrc)}"`];
    const alt = String(params.alt ?? block.attributes.alt ?? '').trim();
    const align = String(params.align || 'center').trim();
    const width = String(params.width || '').trim();
    const shape = String(params.shape || 'rect').trim();
    const effect = String(block.attributes.effect || '').trim();
    const caption = String(params.caption || '').trim();
    if (alt) parts.push(`alt="${escapeAttrValue(alt)}"`);
    if (align && align !== 'center') parts.push(`align="${escapeAttrValue(align)}"`);
    if (width) parts.push(`width="${escapeAttrValue(width)}"`);
    if (shape === 'circle') parts.push('shape="circle"');
    if (effect) parts.push(`effect="${escapeAttrValue(effect)}"`);
    if (caption) parts.push(`caption="${escapeAttrValue(caption)}"`);
    const directiveLine = `::media{${parts.join(' ')}}`;
    const attachedProse = block.innerContent.trim();
    return attachedProse ? `${directiveLine}\n\n${attachedProse}` : directiveLine;
  }

  if (name === 'gallery') {
    return generateShortcodeSnippet('gallery', '', params, t);
  }

  if (name === 'bookmark') {
    const url = String(params.url || block.attributes.url || '').trim();
    const title = String(params.title || '').trim();
    const desc = String(params.desc || '').trim();
    const image = formatImageAttr(String(params.image || ''));
    const siteName = String(params.siteName ?? block.attributes.siteName ?? block.attributes.site ?? '').trim();
    const favicon = String(block.attributes.favicon || '').trim();
    const parts = [`url="${escapeAttrValue(url)}"`];
    if (title) parts.push(`title="${escapeAttrValue(title)}"`);
    if (desc) parts.push(`description="${escapeAttrValue(desc)}"`);
    if (image) parts.push(`image="${escapeAttrValue(image)}"`);
    if (siteName) parts.push(`siteName="${escapeAttrValue(siteName)}"`);
    if (favicon) parts.push(`favicon="${escapeAttrValue(favicon)}"`);
    return `::bookmark{${parts.join(' ')}}`;
  }

  if (name === 'cards') {
    const cols = String(params.cols || '2').trim();
    const layout = String(params.layout || 'horizontal').trim();
    const cardItems = Array.isArray(params.cards) ? (params.cards as CardDraftItem[]) : [];
    const body =
      cardItems.length > 0
        ? cardItems.map(serializeCardItem).join('\n\n')
        : block.innerContent.trim();
    return [`:::cards{cols=${escapeAttrValue(cols)} layout="${escapeAttrValue(layout)}"}`, body, ':::'].join('\n');
  }

  if (name === 'card') {
    return serializeCardItem({
      title: String(params.title || ''),
      desc: String(params.desc || ''),
      img: String(params.img || ''),
      url: String(params.url || ''),
    });
  }

  if (name === 'button' || name === 'btn') {
    return generateShortcodeSnippet('button', '', params, t);
  }

  return block.rawText;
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

  const cursor = selection ? editor.getCursor('to') : editor.getCursor();
  const currentLine = editor.getLine(cursor.line) || '';
  const prefix = currentLine.trim().length > 0 ? '\n\n' : '';
  editor.replaceRange(`${prefix}${snippet}\n`, cursor);
  editor.focus?.();
}

const COMPONENT_GROUPS: Array<{
  groupKey: TranslationKey;
  items: Array<{ type: CanonicalDirectiveType; labelKey: TranslationKey; icon: string }>;
}> = [
  {
    groupKey: 'insGroupText',
    items: [
      { type: 'columns', labelKey: 'insTypeColumns', icon: 'columns-2' },
      { type: 'collapse', labelKey: 'insTypeCollapse', icon: 'chevrons-up-down' },
    ],
  },
  {
    groupKey: 'insGroupMedia',
    items: [
      { type: 'media', labelKey: 'insTypeMedia', icon: 'image' },
      { type: 'gallery', labelKey: 'insTypeGallery', icon: 'layout-grid' },
      { type: 'video', labelKey: 'insTypeVideo', icon: 'video' },
    ],
  },
  {
    groupKey: 'insGroupCard',
    items: [
      { type: 'bookmark', labelKey: 'insTypeBookmark', icon: 'bookmark' },
      { type: 'cards', labelKey: 'insTypeCards', icon: 'credit-card' },
      { type: 'button', labelKey: 'insTypeButton', icon: 'mouse-pointer-click' },
    ],
  },
];

const DESC_KEYS: Record<CanonicalDirectiveType, TranslationKey> = {
  columns: 'insDescColumns',
  collapse: 'insDescCollapse',
  video: 'insDescVideo',
  media: 'insDescMedia',
  gallery: 'insDescGallery',
  bookmark: 'insDescBookmark',
  cards: 'insDescCards',
  button: 'insDescButton',
};

function columnLabel(index: number, total: number, t: InserterPluginHost['t']): string {
  if (total === 2) return index === 0 ? t('insFieldColLeft') : t('insFieldColRight');
  if (total === 3) {
    if (index === 0) return t('insFieldColLeft');
    if (index === 1) return t('insFieldColMiddle');
    return t('insFieldColRight');
  }
  return t('insFieldColNth', { number: index + 1 });
}

interface FormRendererHost {
  app: App;
  t: InserterPluginHost['t'];
  rerender: () => void;
}

function renderDirectiveFields(
  kind: EditableDirectiveKind,
  fieldsContainer: HTMLElement,
  state: Record<string, unknown>,
  host: FormRendererHost
): void {
  const { app, t } = host;

  const createRow = (parent: HTMLElement, labelKey: TranslationKey | null, rawLabel?: string): HTMLElement => {
    const row = parent.createDiv({ cls: 'pm-form-row' });
    const text = rawLabel ?? (labelKey ? t(labelKey) : '');
    if (text) row.createEl('label', { cls: 'pm-form-label', text });
    return row;
  };

  const addTextField = (
    parent: HTMLElement,
    key: string,
    labelKey: TranslationKey | null,
    placeholder = '',
    rawLabel?: string
  ): HTMLInputElement => {
    const row = createRow(parent, labelKey, rawLabel);
    const currentVal = String(state[key] ?? '');
    const input = row.createEl('input', {
      type: 'text',
      cls: 'pm-form-input',
      placeholder,
      value: currentVal,
    });
    input.value = currentVal;
    input.oninput = () => {
      state[key] = input.value;
    };
    return input;
  };

  const addSelectField = (
    parent: HTMLElement,
    key: string,
    labelKey: TranslationKey,
    choices: Array<[string, string]>,
    onChange?: (val: string) => void
  ): HTMLSelectElement => {
    const row = createRow(parent, labelKey);
    const sel = row.createEl('select', { cls: 'dropdown pm-form-input' });
    const active = String(state[key] ?? choices[0]?.[0] ?? '');
    for (const [val, label] of choices) {
      const opt = sel.createEl('option', { value: val, text: label });
      if (val === active) opt.selected = true;
    }
    sel.onchange = () => {
      state[key] = sel.value;
      onChange?.(sel.value);
    };
    return sel;
  };

  const addImageField = (
    parent: HTMLElement,
    key: string,
    labelKey: TranslationKey,
    onValueChange?: (val: string) => void
  ): HTMLInputElement => {
    const row = createRow(parent, labelKey);
    const currentVal = String(state[key] ?? '');
    const input = row.createEl('input', {
      type: 'text',
      cls: 'pm-form-input',
      placeholder: t('insImagePlaceholder'),
      value: currentVal,
    });
    input.value = currentVal;
    attachVaultImageAutocomplete(app, input, {
      formatValue: (file) => `[[${file.name}]]`,
      onChange: (val) => {
        state[key] = val;
        onValueChange?.(val);
      },
    });
    return input;
  };

  if (kind === 'columns') {
    const colsNum = Math.max(2, Math.min(4, parseInt(String(state.cols || '2'), 10) || 2));
    state.cols = String(colsNum);
    const columns = Array.isArray(state.columns) ? [...(state.columns as string[])] : [];
    while (columns.length < colsNum) columns.push('');
    state.columns = columns;

    const colChoices: Array<[string, string]> = [
      ['2', t('insTypeColumns2')],
      ['3', t('insTypeColumns3')],
    ];
    if (colsNum === 4) {
      colChoices.push(['4', '4']);
    }

    addSelectField(fieldsContainer, 'cols', 'insCardsCols', colChoices, (val) => {
      state.cols = val;
      host.rerender();
    });

    const grid = fieldsContainer.createDiv({
      cls: `pm-cols-editor-grid pm-cols-editor-grid--${Math.min(colsNum, 3)}`,
    });
    for (let i = 0; i < colsNum; i++) {
      const colRow = createRow(grid, null, columnLabel(i, colsNum, t));
      const ta = colRow.createEl('textarea', {
        cls: 'pm-form-textarea pm-col-textarea',
        placeholder: t('insColumnText', { number: i + 1 }),
      });
      ta.value = String(columns[i] ?? '');
      ta.oninput = () => {
        columns[i] = ta.value;
        state.columns = columns;
      };
    }
    return;
  }

  if (kind === 'collapse') {
    const topRow = fieldsContainer.createDiv({ cls: 'pm-form-grid-2 pm-form-grid-align-end' });
    addTextField(topRow, 'title', 'insFieldTitle', t('insCollapseText'));
    const chkWrap = topRow.createDiv({ cls: 'pm-form-row' });
    const chkRow = chkWrap.createEl('label', { cls: 'pm-check-row pm-check-row-boxed' });
    const chk = chkRow.createEl('input', { type: 'checkbox' });
    chk.checked = Boolean(state.open);
    chk.onchange = () => {
      state.open = chk.checked;
    };
    chkRow.createSpan({ text: t('insFieldDefaultOpen') });

    const bodyRow = createRow(fieldsContainer, 'insFieldCollapseBody');
    const ta = bodyRow.createEl('textarea', {
      cls: 'pm-form-textarea',
      placeholder: t('insCollapseBody'),
    });
    ta.value = String(state.body ?? '');
    ta.oninput = () => {
      state.body = ta.value;
    };
    return;
  }

  if (kind === 'video') {
    addTextField(fieldsContainer, 'youtube', 'insFieldYoutube', 'https://www.youtube.com/watch?v=...');
    addTextField(fieldsContainer, 'bilibili', 'insFieldBilibili', 'https://www.bilibili.com/video/BV...');
    addTextField(fieldsContainer, 'title', 'insFieldTitle', '');
    fieldsContainer.createDiv({ cls: 'pm-form-hint', text: t('insVideoHint') });
    return;
  }

  if (kind === 'media') {
    addImageField(fieldsContainer, 'src', 'insFieldImageSrc');
    const pair1 = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addSelectField(pair1, 'align', 'insFieldAlign', [
      ['center', t('insAlignCenter')],
      ['right', t('insAlignRight')],
      ['left', t('insAlignLeft')],
    ]);
    addSelectField(pair1, 'shape', 'insFieldShape', [
      ['rect', t('insShapeRect')],
      ['circle', t('insShapeCircle')],
    ]);
    const pair2 = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addTextField(pair2, 'width', 'insFieldWidth', '320');
    addTextField(pair2, 'caption', 'insFieldCaption', '');
    return;
  }

  if (kind === 'gallery') {
    const topRow = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addSelectField(
      topRow,
      'layout',
      'insFieldGalleryLayout',
      [
        ['grid', t('insGalleryGrid')],
        ['fluid', t('insGalleryFluid')],
        ['bento', t('insGalleryBento')],
      ],
      () => host.rerender()
    );
    const subPair = topRow.createDiv({ cls: 'pm-form-grid-2 pm-form-grid-align-end' });
    addTextField(subPair, 'cols', 'insFieldGalleryCols', '3');
    const wideWrap = subPair.createDiv({ cls: 'pm-form-row' });
    const wideLabel = wideWrap.createEl('label', { cls: 'pm-check-row pm-check-row-boxed' });
    const wideChk = wideLabel.createEl('input', { type: 'checkbox' });
    wideChk.checked = Boolean(state.wide);
    wideChk.onchange = () => {
      state.wide = wideChk.checked;
    };
    wideLabel.createSpan({ text: t('insFieldGalleryWide') });

    const items = Array.isArray(state.galleryItems)
      ? (state.galleryItems as GalleryDraftItem[])
      : [{ src: '', span: 1 }, { src: '', span: 1 }];
    state.galleryItems = items;
    const isBento = String(state.layout || 'grid') === 'bento';

    const listHeader = createRow(fieldsContainer, 'insFieldGalleryImages');
    const listEl = listHeader.createDiv({ cls: 'pm-gallery-editor-list' });
    items.forEach((item, idx) => {
      const rowEl = listEl.createDiv({ cls: 'pm-gallery-editor-row' });
      const input = rowEl.createEl('input', {
        type: 'text',
        cls: 'pm-form-input pm-gallery-editor-input',
        placeholder: t('insImagePlaceholder'),
        value: item.src,
      });
      input.value = item.src;
      attachVaultImageAutocomplete(app, input, {
        formatValue: (file) => file.name,
        onChange: (val) => {
          item.src = val;
        },
      });

      if (isBento) {
        const spanSel = rowEl.createEl('select', { cls: 'dropdown pm-gallery-span-select' });
        for (const [val, label] of [
          ['1', t('insGallerySpan1')],
          ['2', t('insGallerySpan2')],
        ] as Array<[string, string]>) {
          const opt = spanSel.createEl('option', { value: val, text: label });
          if (String(item.span || 1) === val) opt.selected = true;
        }
        spanSel.onchange = () => {
          item.span = parseInt(spanSel.value, 10) || 1;
        };
      }

      const actions = rowEl.createDiv({ cls: 'pm-card-editor-actions' });
      if (idx > 0) {
        const upBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn',
          attr: { type: 'button', title: t('insMoveUpTip'), 'aria-label': t('insMoveUpTip') },
        });
        setIcon(upBtn, 'arrow-up');
        upBtn.onclick = () => {
          [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
          host.rerender();
        };
      }
      if (idx < items.length - 1) {
        const downBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn',
          attr: { type: 'button', title: t('insMoveDownTip'), 'aria-label': t('insMoveDownTip') },
        });
        setIcon(downBtn, 'arrow-down');
        downBtn.onclick = () => {
          [items[idx + 1], items[idx]] = [items[idx], items[idx + 1]];
          host.rerender();
        };
      }
      if (items.length > 1) {
        const delBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn pm-icon-mini-btn--danger',
          attr: { type: 'button', title: t('insRemoveImageTip'), 'aria-label': t('insRemoveImageTip') },
        });
        setIcon(delBtn, 'x');
        delBtn.onclick = () => {
          items.splice(idx, 1);
          host.rerender();
        };
      }
    });

    const addBtn = fieldsContainer.createEl('button', {
      cls: 'pm-add-card-btn',
      attr: { type: 'button' },
    });
    setIcon(addBtn.createSpan({ cls: 'pm-btn-icon-left' }), 'plus');
    addBtn.createSpan({ text: t('insAddImageBtn') });
    addBtn.onclick = () => {
      items.push({ src: '', span: 1 });
      host.rerender();
    };
    return;
  }

  if (kind === 'bookmark') {
    addTextField(fieldsContainer, 'url', 'insFieldUrl', 'https://obsidian.md');
    fieldsContainer.createDiv({ cls: 'pm-form-divider-hint', text: t('insBookmarkOverrideHint') });
    const pair = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addTextField(pair, 'title', 'insFieldTitle', '');
    addTextField(pair, 'desc', 'insFieldDesc', '');
    addImageField(fieldsContainer, 'image', 'insFieldImageSrc');
    return;
  }

  if (kind === 'cards') {
    const topRow = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addSelectField(
      topRow,
      'cols',
      'insCardsCols',
      [
        ['2', '2'],
        ['3', '3'],
        ['4', '4'],
      ],
      (val) => {
        const nextCols = parseInt(val, 10) || 2;
        state.cols = val;
        if (!state._cardsTouched && Array.isArray(state.cards)) {
          const cards = state.cards as CardDraftItem[];
          while (cards.length < nextCols) {
            cards.push({
              title: t('insExampleCardTitle', { number: cards.length + 1 }),
              desc: t('insExampleCardDesc'),
              img: '',
              url: '/about',
            });
          }
          if (cards.length > nextCols) {
            cards.length = nextCols;
          }
        }
        host.rerender();
      }
    );
    addSelectField(topRow, 'layout', 'insCardsLayout', [
      ['horizontal', t('insCardsHorizontal')],
      ['vertical', t('insCardsVertical')],
    ]);

    const cards = Array.isArray(state.cards) ? (state.cards as CardDraftItem[]) : makeDefaultCards(2, t);
    state.cards = cards;

    const listEl = fieldsContainer.createDiv({ cls: 'pm-card-editor-list' });
    cards.forEach((card, idx) => {
      const cardBox = listEl.createDiv({ cls: 'pm-card-editor-item' });
      const head = cardBox.createDiv({ cls: 'pm-card-editor-head' });
      head.createSpan({ cls: 'pm-card-editor-title', text: t('insCardItemLabel', { number: idx + 1 }) });
      const actions = head.createDiv({ cls: 'pm-card-editor-actions' });

      if (idx > 0) {
        const upBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn',
          attr: { type: 'button', title: t('insMoveUpTip'), 'aria-label': t('insMoveUpTip') },
        });
        setIcon(upBtn, 'arrow-up');
        upBtn.onclick = () => {
          state._cardsTouched = true;
          [cards[idx - 1], cards[idx]] = [cards[idx], cards[idx - 1]];
          host.rerender();
        };
      }
      if (idx < cards.length - 1) {
        const downBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn',
          attr: { type: 'button', title: t('insMoveDownTip'), 'aria-label': t('insMoveDownTip') },
        });
        setIcon(downBtn, 'arrow-down');
        downBtn.onclick = () => {
          state._cardsTouched = true;
          [cards[idx + 1], cards[idx]] = [cards[idx], cards[idx + 1]];
          host.rerender();
        };
      }
      if (cards.length > 1) {
        const delBtn = actions.createEl('button', {
          cls: 'pm-icon-mini-btn pm-icon-mini-btn--danger',
          attr: { type: 'button', title: t('insRemoveCardTip'), 'aria-label': t('insRemoveCardTip') },
        });
        setIcon(delBtn, 'x');
        delBtn.onclick = () => {
          state._cardsTouched = true;
          cards.splice(idx, 1);
          host.rerender();
        };
      }

      const row1 = cardBox.createDiv({ cls: 'pm-form-grid-2' });
      const titleRow = createRow(row1, 'insFieldTitle');
      const titleInput = titleRow.createEl('input', {
        type: 'text',
        cls: 'pm-form-input',
        value: card.title,
      });
      titleInput.value = card.title;
      titleInput.oninput = () => {
        state._cardsTouched = true;
        card.title = titleInput.value;
      };

      const urlRow = createRow(row1, 'insFieldUrl');
      const urlInput = urlRow.createEl('input', {
        type: 'text',
        cls: 'pm-form-input',
        placeholder: t('insLinkPlaceholder'),
        value: card.url,
      });
      urlInput.value = card.url;
      urlInput.oninput = () => {
        state._cardsTouched = true;
        card.url = urlInput.value;
      };

      const descRow = createRow(cardBox, 'insFieldDesc');
      const descInput = descRow.createEl('input', {
        type: 'text',
        cls: 'pm-form-input',
        value: card.desc,
      });
      descInput.value = card.desc;
      descInput.oninput = () => {
        state._cardsTouched = true;
        card.desc = descInput.value;
      };

      const imgRow = createRow(cardBox, 'insFieldImageSrc');
      const imgInput = imgRow.createEl('input', {
        type: 'text',
        cls: 'pm-form-input',
        placeholder: t('insImagePlaceholder'),
        value: card.img,
      });
      imgInput.value = card.img;
      attachVaultImageAutocomplete(app, imgInput, {
        formatValue: (file) => `[[${file.name}]]`,
        onChange: (val) => {
          state._cardsTouched = true;
          card.img = val;
        },
      });
    });

    const addBtn = fieldsContainer.createEl('button', {
      cls: 'pm-add-card-btn',
      attr: { type: 'button' },
    });
    setIcon(addBtn.createSpan({ cls: 'pm-btn-icon-left' }), 'plus');
    addBtn.createSpan({ text: t('insAddCardBtn') });
    addBtn.onclick = () => {
      state._cardsTouched = true;
      cards.push({
        title: t('insExampleCardTitle', { number: cards.length + 1 }),
        desc: '',
        img: '',
        url: '',
      });
      host.rerender();
    };
    return;
  }

  if (kind === 'card') {
    const pair = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addTextField(pair, 'title', 'insFieldTitle', '');
    addTextField(pair, 'url', 'insFieldUrl', t('insLinkPlaceholder'));
    addTextField(fieldsContainer, 'desc', 'insFieldDesc', '');
    addImageField(fieldsContainer, 'img', 'insFieldImageSrc');
    return;
  }

  if (kind === 'button') {
    const pair = fieldsContainer.createDiv({ cls: 'pm-form-grid-2' });
    addTextField(pair, 'text', 'insFieldBtnText', t('insButtonText'));
    addTextField(pair, 'href', 'insFieldUrl', t('insLinkPlaceholder'));

    const presets: Array<{ value: string; labelKey: TranslationKey; hex: string }> = [
      { value: 'green', labelKey: 'insColorGreen', hex: '#10b981' },
      { value: 'blue', labelKey: 'insColorBlue', hex: '#3b82f6' },
      { value: 'orange', labelKey: 'insColorOrange', hex: '#f59e0b' },
      { value: 'purple', labelKey: 'insColorPurple', hex: '#8b5cf6' },
      { value: 'gray', labelKey: 'insColorGray', hex: '#64748b' },
    ];
    const presetHex = (val: string) => presets.find((p) => p.value === val)?.hex || (val.startsWith('#') ? val : '#10b981');

    const colorRow = createRow(fieldsContainer, 'insFieldBtnStyle');
    const pickerBar = colorRow.createDiv({ cls: 'pm-color-picker-bar' });
    const dotsWrap = pickerBar.createDiv({ cls: 'pm-color-dots' });
    const currentStyle = String(state.style || 'green');

    const hexInput = pickerBar.createEl('input', {
      type: 'text',
      cls: 'pm-form-input pm-color-hex-input',
      placeholder: '#10b981',
      value: presetHex(currentStyle),
    });
    hexInput.value = presetHex(currentStyle);

    const paletteLabel = pickerBar.createEl('label', {
      cls: 'pm-color-palette-btn',
      attr: { title: t('insColorCustomTip'), 'aria-label': t('insColorCustomTip') },
    });
    setIcon(paletteLabel.createSpan({ cls: 'pm-color-palette-icon' }), 'palette');
    const nativeColor = paletteLabel.createEl('input', {
      type: 'color',
      cls: 'pm-color-native-input',
      value: /^#[0-9a-f]{6}$/i.test(presetHex(currentStyle)) ? presetHex(currentStyle) : '#10b981',
    });
    nativeColor.value = /^#[0-9a-f]{6}$/i.test(presetHex(currentStyle)) ? presetHex(currentStyle) : '#10b981';

    // Put palette icon right before hex input
    pickerBar.insertBefore(paletteLabel, hexInput);

    const syncDots = (val: string) => {
      Array.from(dotsWrap.children).forEach((el) => {
        const dotVal = el.getAttribute('data-color-val');
        if (dotVal === val) {
          el.classList.add('is-active');
        } else {
          el.classList.remove('is-active');
        }
      });
    };

    for (const p of presets) {
      const dot = dotsWrap.createEl('button', {
        cls: `pm-color-dot${p.value === currentStyle ? ' is-active' : ''}`,
        attr: {
          type: 'button',
          title: t(p.labelKey),
          'aria-label': t(p.labelKey),
          'data-color-val': p.value,
        },
      });
      dot.style.backgroundColor = p.hex;
      dot.onclick = () => {
        state.style = p.value;
        hexInput.value = p.hex;
        nativeColor.value = p.hex;
        syncDots(p.value);
      };
    }

    nativeColor.oninput = () => {
      const hex = nativeColor.value.toLowerCase();
      state.style = hex;
      hexInput.value = hex;
      syncDots('');
    };

    hexInput.oninput = () => {
      const val = hexInput.value.trim();
      if (/^#[0-9a-f]{6}$/i.test(val)) {
        state.style = val.toLowerCase();
        nativeColor.value = val.toLowerCase();
        syncDots('');
      } else if (/^#[0-9a-f]{3}$/i.test(val)) {
        state.style = val.toLowerCase();
        syncDots('');
      }
    };
  }
}

function normalizeInitialInsertType(type: ShortcodeInsertType): {
  canonical: CanonicalDirectiveType;
  initialCols?: string;
} {
  if (type === 'columns3') return { canonical: 'columns', initialCols: '3' };
  if (type === 'columns2' || type === 'columns') return { canonical: 'columns', initialCols: '2' };
  return { canonical: type };
}

export class InsertDirectiveModal extends PostMasterModal {
  plugin: InserterPluginHost;
  private editor: Editor;
  private selectedType: CanonicalDirectiveType;
  private initialCols?: string;
  private draftStates = new Map<CanonicalDirectiveType, Record<string, unknown>>();

  constructor(
    app: App,
    plugin: InserterPluginHost,
    editor: Editor,
    initialType: ShortcodeInsertType = 'columns'
  ) {
    super(app);
    this.plugin = plugin;
    this.editor = editor;
    const normalized = normalizeInitialInsertType(initialType);
    this.selectedType = normalized.canonical;
    this.initialCols = normalized.initialCols;
  }

  onOpen(): void {
    this.modalEl?.addClass?.('pm-insert-dialog');
    this.renderForm();
  }

  onClose(): void {
    this.modalEl?.removeClass?.('pm-insert-dialog');
    this.contentEl.empty();
  }

  private getStateFor(type: CanonicalDirectiveType): Record<string, unknown> {
    const existing = this.draftStates.get(type);
    if (existing) return existing;
    const t = this.plugin.t.bind(this.plugin);
    const sel = this.editor.getSelection().trim();
    let initial: Record<string, unknown> = {};
    if (type === 'columns') {
      const cols = this.initialCols || '2';
      initial = { cols, columns: cols === '3' ? [sel, '', ''] : [sel, ''] };
    } else if (type === 'collapse') {
      initial = { title: t('insCollapseText'), open: false, body: sel };
    } else if (type === 'video') {
      initial = { youtube: '', bilibili: '', title: '' };
    } else if (type === 'media') {
      initial = { src: '', align: 'center', shape: 'rect', width: '', caption: '' };
    } else if (type === 'gallery') {
      initial = {
        layout: 'grid',
        cols: '',
        wide: false,
        galleryItems: [{ src: '', span: 1 }, { src: '', span: 1 }],
      };
    } else if (type === 'bookmark') {
      initial = { url: 'https://', title: '', desc: '', image: '' };
    } else if (type === 'cards') {
      initial = { cols: '2', layout: 'horizontal', cards: makeDefaultCards(2, t), _cardsTouched: false };
    } else if (type === 'button') {
      initial = { text: sel || t('insButtonText'), href: '/posts', style: 'green' };
    }
    this.draftStates.set(type, initial);
    return initial;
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

    const scrollBody = contentEl.createDiv({ cls: 'pm-insert-body' });

    // Card 1: Clean Type Selector Dropdown + 1-line Description
    const typeBox = scrollBody.createDiv({ cls: 'pm-section-box pm-type-select-box' });
    const typeRow = typeBox.createDiv({ cls: 'pm-form-row' });
    typeRow.createEl('label', { cls: 'pm-form-label', text: t('insChooseType') });
    const typeSelect = typeRow.createEl('select', { cls: 'dropdown pm-form-input' });

    for (const group of COMPONENT_GROUPS) {
      const optgroup = typeSelect.createEl('optgroup', { attr: { label: t(group.groupKey) } });
      for (const item of group.items) {
        const opt = optgroup.createEl('option', { value: item.type, text: t(item.labelKey) });
        if (item.type === this.selectedType) opt.selected = true;
      }
    }

    typeSelect.onchange = () => {
      this.selectedType = typeSelect.value as CanonicalDirectiveType;
      this.renderForm();
    };

    typeBox.createDiv({ cls: 'pm-form-hint pm-type-desc-plain', text: t(DESC_KEYS[this.selectedType]) });

    // Card 2: Component Configuration Fields
    const configBox = scrollBody.createDiv({ cls: 'pm-section-box' });
    const fieldsContainer = configBox.createDiv({ cls: 'pm-form-fields' });
    const state = this.getStateFor(this.selectedType);
    renderDirectiveFields(this.selectedType, fieldsContainer, state, {
      app: this.app,
      t,
      rerender: () => this.renderForm(),
    });

    // Sticky Footer
    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row pm-insert-footer' });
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

function resolveEditKind(block: ParsedDirectiveBlock): {
  kind: EditableDirectiveKind;
  labelKey: TranslationKey;
  descKey?: TranslationKey;
} {
  switch (block.name) {
    case 'columns':
    case 'cols':
      return { kind: 'columns', labelKey: 'insTypeColumns', descKey: 'insDescColumns' };
    case 'collapse':
    case 'details':
      return { kind: 'collapse', labelKey: 'insTypeCollapse', descKey: 'insDescCollapse' };
    case 'video':
      return { kind: 'video', labelKey: 'insTypeVideo', descKey: 'insDescVideo' };
    case 'media':
      return { kind: 'media', labelKey: 'insTypeMedia', descKey: 'insDescMedia' };
    case 'gallery':
      return { kind: 'gallery', labelKey: 'insTypeGallery', descKey: 'insDescGallery' };
    case 'bookmark':
      return { kind: 'bookmark', labelKey: 'insTypeBookmark', descKey: 'insDescBookmark' };
    case 'cards':
      return { kind: 'cards', labelKey: 'insTypeCards', descKey: 'insDescCards' };
    case 'card':
      return { kind: 'card', labelKey: 'insTypeCards', descKey: 'insDescCards' };
    default:
      return { kind: 'button', labelKey: 'insTypeButton', descKey: 'insDescButton' };
  }
}

export class EditDirectiveModal extends PostMasterModal {
  plugin: InserterPluginHost;
  private block: ParsedDirectiveBlock;
  private onSave: (newSnippet: string) => void;
  private onEditSource?: () => void;
  private state: Record<string, unknown>;
  private kindInfo: { kind: EditableDirectiveKind; labelKey: TranslationKey; descKey?: TranslationKey };

  constructor(
    app: App,
    plugin: InserterPluginHost,
    block: ParsedDirectiveBlock,
    onSave: (newSnippet: string) => void,
    onEditSource?: () => void
  ) {
    super(app);
    this.plugin = plugin;
    this.block = block;
    this.onSave = onSave;
    this.onEditSource = onEditSource;
    this.kindInfo = resolveEditKind(block);
    this.state = this.buildInitialState(block);
  }

  private buildInitialState(block: ParsedDirectiveBlock): Record<string, unknown> {
    const attrs = block.attributes;
    const name = block.name;
    if (name === 'collapse' || name === 'details') {
      return {
        title: block.label || attrs.title || '',
        open: attrs.open !== undefined && attrs.open !== 'false',
        body: block.innerContent.trim(),
      };
    }
    if (name === 'columns' || name === 'cols') {
      const existingCols = block.children.filter((c) => c.name === 'col').map((c) => c.innerContent.trim());
      const colsNum = Math.max(2, Math.min(4, parseInt(attrs.cols || String(existingCols.length || 2), 10) || 2));
      return {
        cols: String(colsNum),
        columns: existingCols,
      };
    }
    if (name === 'video') {
      return {
        youtube: attrs.youtube || attrs.url || '',
        bilibili: attrs.bilibili || '',
        title: attrs.title || '',
      };
    }
    if (name === 'media') {
      return {
        src: attrs.src || attrs.img || attrs.image || '',
        align: attrs.align || 'center',
        shape: attrs.shape === 'circle' ? 'circle' : 'rect',
        width: attrs.width || '',
        caption: attrs.caption || '',
      };
    }
    if (name === 'gallery') {
      const currentLayout = ['grid', 'fluid', 'masonry', 'bento'].includes(attrs.layout || '')
        ? attrs.layout === 'masonry'
          ? 'fluid'
          : attrs.layout
        : 'grid';
      const parsedGallery = parseGalleryDraftItems(block.innerContent);
      return {
        layout: currentLayout,
        cols: attrs.cols || '',
        wide: attrs.width === 'wide',
        galleryItems: parsedGallery.length > 0 ? parsedGallery : [{ src: '', span: 1 }],
      };
    }
    if (name === 'bookmark') {
      return {
        url: attrs.url || '',
        title: attrs.title || '',
        desc: attrs.description || attrs.desc || '',
        image: attrs.image || '',
      };
    }
    if (name === 'cards') {
      const parsedCards = parseCardsFromBlock(block);
      const cols = ['2', '3', '4'].includes(attrs.cols || '') ? attrs.cols : '2';
      return {
        cols,
        layout: attrs.layout === 'vertical' ? 'vertical' : 'horizontal',
        cards:
          parsedCards.length > 0
            ? parsedCards
            : makeDefaultCards(parseInt(cols, 10) || 2, this.plugin.t.bind(this.plugin)),
        _cardsTouched: true,
      };
    }
    if (name === 'card') {
      return {
        title: attrs.title || '',
        desc: attrs.desc || attrs.description || '',
        img: attrs.img || attrs.image || attrs.src || '',
        url: attrs.url || attrs.href || '',
      };
    }
    const rawStyle = (attrs.style || 'green').trim();
    const lowerStyle = rawStyle.toLowerCase();
    const mappedStyle =
      lowerStyle === 'primary'
        ? 'green'
        : lowerStyle === 'secondary'
          ? 'gray'
          : ['green', 'blue', 'orange', 'purple', 'gray'].includes(lowerStyle)
            ? lowerStyle
            : /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(rawStyle)
              ? rawStyle.toLowerCase()
              : 'green';
    return {
      text: attrs.text || block.label || '',
      href: attrs.href || '',
      style: mappedStyle,
    };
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
      rawTitle: t('insEditModalTitleWithType', { name: t(this.kindInfo.labelKey) }),
      icon: 'sliders-horizontal',
    });

    const scrollBody = contentEl.createDiv({ cls: 'pm-insert-body' });

    // Component Configuration Fields
    const box = scrollBody.createDiv({ cls: 'pm-section-box' });
    const fieldsContainer = box.createDiv({ cls: 'pm-form-fields' });
    renderDirectiveFields(this.kindInfo.kind, fieldsContainer, this.state, {
      app: this.app,
      t,
      rerender: () => this.renderForm(),
    });

    // Sticky Footer
    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row pm-insert-footer' });
    if (this.onEditSource) {
      const sourceBtn = btnRow.createEl('button', {
        cls: 'pm-footer-left-btn',
        text: t('insMenuEditSource'),
        attr: { type: 'button' },
      });
      sourceBtn.onclick = () => {
        this.close();
        this.onEditSource?.();
      };
    }

    const cancelBtn = btnRow.createEl('button', {
      text: t('cancelBtn'),
      attr: { type: 'button' },
    });
    cancelBtn.onclick = () => returnOrClose(this);

    const saveBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      attr: { type: 'button' },
    });
    setIcon(saveBtn.createSpan({ cls: 'pm-btn-icon-left' }), 'check');
    saveBtn.createSpan({ text: t('insSaveBtn') });
    saveBtn.onclick = () => {
      const updated = serializeEditedDirective(this.block, this.state, t);
      this.onSave(updated);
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
    item
      .setTitle(t('menuInsertLayout'))
      .setIcon('sparkles')
      .onClick(() => {
        void openModalSafely(new InsertDirectiveModal(plugin.app, plugin, editor, 'columns'));
      });
  });
}
