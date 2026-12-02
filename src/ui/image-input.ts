import type { App, TFile } from 'obsidian';
import { IMAGE_EXTENSIONS } from '../constants';

export interface VaultImageInputOptions {
  /** Format a selected vault TFile into the input value (defaults to `file.name`). */
  formatValue?: (file: TFile) => string;
  /** Called whenever a suggestion is selected or the input changes. */
  onChange?: (value: string) => void;
  /** Optional custom list of vault files (primarily for unit tests). */
  getFiles?: () => TFile[];
}

function getVaultImageFiles(app: App, getFiles?: () => TFile[]): TFile[] {
  const files = getFiles ? getFiles() : app.vault?.getFiles?.() || [];
  return files.filter((f) => IMAGE_EXTENSIONS.has((f.extension || '').toLowerCase()));
}

function filterVaultImages(files: TFile[], query: string, limit = 16): TFile[] {
  const clean = query
    .trim()
    .replace(/^!?\[\[/, '')
    .replace(/\]\]$/, '')
    .toLowerCase();

  if (!clean) {
    return [];
  }

  const nameMatches: TFile[] = [];
  const pathMatches: TFile[] = [];
  for (const file of files) {
    const nameLower = (file.name || '').toLowerCase();
    const pathLower = (file.path || '').toLowerCase();
    if (nameLower.includes(clean)) {
      nameMatches.push(file);
    } else if (pathLower.includes(clean)) {
      pathMatches.push(file);
    }
  }
  return [...nameMatches, ...pathMatches].slice(0, limit);
}

function positionFloatingList(anchorEl: HTMLElement, listEl: HTMLElement): void {
  if (typeof anchorEl.getBoundingClientRect !== 'function' || typeof window === 'undefined') {
    return;
  }
  const rect = anchorEl.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;
  const viewH = window.innerHeight || 800;
  const spaceBelow = viewH - rect.bottom;
  const openAbove = spaceBelow < 180 && rect.top > spaceBelow;

  listEl.style.position = 'fixed';
  listEl.style.left = `${Math.max(8, rect.left)}px`;
  listEl.style.width = `${Math.max(220, rect.width)}px`;
  if (openAbove) {
    listEl.style.top = '';
    listEl.style.bottom = `${Math.max(8, viewH - rect.top + 4)}px`;
  } else {
    listEl.style.bottom = '';
    listEl.style.top = `${rect.bottom + 4}px`;
  }
}

/**
 * Attach inline vault image autocomplete directly to an `<input>` without extra wrapper buttons.
 * Typing any local filename fragment pops a floating suggestion list on `document.body`;
 * typing an `http://` or `https://` URL stays silent.
 */
export function attachVaultImageAutocomplete(
  app: App,
  inputEl: HTMLInputElement,
  options: VaultImageInputOptions = {}
): { close: () => void } {
  const formatValue = options.formatValue || ((file: TFile) => file.name);

  let listEl: HTMLElement | null = null;
  let currentMatches: TFile[] = [];
  let activeIndex = -1;
  let isOpen = false;
  let cleanupDocClick: (() => void) | null = null;

  const close = () => {
    isOpen = false;
    activeIndex = -1;
    if (cleanupDocClick) {
      cleanupDocClick();
      cleanupDocClick = null;
    }
    if (listEl) {
      listEl.remove();
      listEl = null;
    }
  };

  const ensureListEl = (): HTMLElement | null => {
    if (listEl) return listEl;
    const doc = inputEl.ownerDocument;
    if (!doc?.body) return null;
    if (typeof doc.body.createDiv === 'function') {
      listEl = doc.body.createDiv({ cls: 'pm-img-suggest-list pm-img-suggest-portal' });
    } else if (typeof doc.createElement === 'function') {
      const el = doc.createElement('div');
      el.className = 'pm-img-suggest-list pm-img-suggest-portal';
      doc.body.appendChild(el);
      listEl = el;
    }
    return listEl;
  };

  const selectFile = (file: TFile) => {
    const nextVal = formatValue(file);
    inputEl.value = nextVal;
    options.onChange?.(nextVal);
    close();
    inputEl.focus?.();
  };

  const updateHighlight = () => {
    if (!listEl) return;
    const children = Array.from(listEl.children);
    children.forEach((el, idx) => {
      if (idx === activeIndex) {
        el.classList.add('is-selected');
      } else {
        el.classList.remove('is-selected');
      }
    });
  };

  const renderMatches = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) {
      close();
      return;
    }

    const allImages = getVaultImageFiles(app, options.getFiles);
    currentMatches = filterVaultImages(allImages, trimmed);

    if (currentMatches.length === 0) {
      close();
      return;
    }

    const el = ensureListEl();
    if (!el) return;
    el.empty?.();
    if (el.children.length > 0) el.textContent = '';

    isOpen = true;
    activeIndex = 0;
    positionFloatingList(inputEl, el);

    currentMatches.forEach((file, idx) => {
      const item = el.ownerDocument.createElement('div');
      item.className = `pm-img-suggest-item${idx === activeIndex ? ' is-selected' : ''}`;

      const nameSpan = el.ownerDocument.createElement('span');
      nameSpan.className = 'pm-img-suggest-name';
      nameSpan.textContent = file.name;
      item.appendChild(nameSpan);

      if (file.path && file.path !== file.name) {
        const pathSpan = el.ownerDocument.createElement('span');
        pathSpan.className = 'pm-img-suggest-path';
        pathSpan.textContent = file.path;
        item.appendChild(pathSpan);
      }

      item.onmousedown = (e) => {
        e.preventDefault();
        selectFile(file);
      };
      item.onmouseenter = () => {
        activeIndex = idx;
        updateHighlight();
      };
      el.appendChild(item);
    });

    if (!cleanupDocClick && inputEl.ownerDocument) {
      const onDocMouseDown = (ev: MouseEvent) => {
        const target = ev.target as Node | null;
        if (!target) return;
        if (target === inputEl || listEl?.contains(target)) return;
        close();
      };
      inputEl.ownerDocument.addEventListener('mousedown', onDocMouseDown, true);
      cleanupDocClick = () => {
        inputEl.ownerDocument?.removeEventListener('mousedown', onDocMouseDown, true);
      };
    }
  };

  inputEl.addEventListener('input', () => {
    options.onChange?.(inputEl.value);
    renderMatches(inputEl.value);
  });

  inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!isOpen || currentMatches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % currentMatches.length;
      updateHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + currentMatches.length) % currentMatches.length;
      updateHighlight();
    } else if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < currentMatches.length) {
      e.preventDefault();
      selectFile(currentMatches[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  inputEl.addEventListener('blur', () => {
    setTimeout(() => close(), 150);
  });

  return { close };
}
