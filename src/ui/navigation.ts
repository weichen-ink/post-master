import { Modal, Notice, setIcon } from 'obsidian';

import type { TranslationKey } from '../i18n';

export interface ModalChromeRefs {
  bar: HTMLDivElement;
  title: HTMLDivElement;
  close: HTMLButtonElement;
}

export interface NavigableModal extends Modal {
  plugin?: { t: (key: TranslationKey, params?: Record<string, string | number>) => string };
  fromHub?: boolean;
  detachedFromHub?: boolean;
  headingEl?: HTMLElement | null;
  hubAction?: { title: string; icon: string } | null;
  currentAction?: { title: string; icon: string } | null;
  homeHeading?: HTMLElement | null;
  lastAction?: HTMLButtonElement | null;
  hostNavigator?: HubNavigator | null;
  returnToHub?: () => void;
}

const modalHeaders = new WeakMap<HTMLElement, ModalChromeRefs>();
let modalOpeningInFrame = false;

export const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      window.setTimeout(resolve, 0);
    }
  });

export function modalChrome(modal: NavigableModal): ModalChromeRefs | null {
  const root = modal.modalEl;
  if (!root) return null;
  let chrome = modalHeaders.get(root);
  if (!chrome) {
    root.addClass('pm-ui', 'pm-has-chrome');
    const nativeClose = root.querySelector<HTMLElement>(
      '.modal-header-button, .modal-close-button, .modal-close'
    );
    if (nativeClose) {
      nativeClose.hidden = true;
      nativeClose.addClass('pm-hidden');
    }
    const nativeHeader = root.querySelector<HTMLElement>('.modal-header');
    if (nativeHeader && !nativeHeader.textContent?.trim()) {
      nativeHeader.addClass('pm-hidden');
    }
    const nativeTitle = root.querySelector<HTMLElement>('.modal-title');
    if (nativeTitle && !nativeTitle.textContent?.trim()) {
      nativeTitle.addClass('pm-hidden');
    }

    const bar = root.createDiv({ cls: 'pm-modal-nav' });
    const title = bar.createDiv({ cls: 'pm-modal-title', attr: { tabindex: '-1' } });
    const close = bar.createEl('button', { cls: 'pm-modal-close', attr: { type: 'button' } });
    close.setAttribute('aria-label', modal.plugin?.t('closeBtn') || 'Close');
    close.onclick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      modal.close();
    };
    setIcon(close, 'x');
    if (typeof root.prepend === 'function') {
      root.prepend(bar);
    }
    chrome = { bar, title, close };
    modalHeaders.set(root, chrome);
  }
  return chrome;
}

export async function openModalSafely<T extends NavigableModal>(modal: T): Promise<T> {
  if (modalOpeningInFrame) {
    return modal;
  }
  modalOpeningInFrame = true;
  try {
    await nextFrame();
    modalChrome(modal);
    modal.open();
    return modal;
  } finally {
    modalOpeningInFrame = false;
  }
}

export class HubNavigator {
  host: NavigableModal;
  home: HTMLElement;
  chrome: ModalChromeRefs;
  baseClass: string;
  active = true;
  busy = false;
  child: NavigableModal | null = null;

  constructor(host: NavigableModal, home: HTMLElement) {
    this.host = host;
    this.home = home;
    this.chrome = modalChrome(host)!;
    this.baseClass = host.modalEl.className || '';
  }

  async show(child: NavigableModal): Promise<void> {
    if (!this.active || this.busy || this.child) return;
    this.busy = true;
    this.home.hidden = true;
    this.home.addClass('pm-hidden');

    const panel = this.host.contentEl.createDiv({ cls: 'pm-hub-page' });
    child.modalEl = this.host.modalEl;
    child.fromHub = true;
    child.hostNavigator = this;
    child.hubAction = this.host.currentAction || null;
    child.returnToHub = () => this.back();
    child.close = () => this.host.close();
    this.child = child;

    this.host.modalEl.removeClass('pm-hub-dialog');
    this.host.modalEl.addClass('pm-hub-child');
    this.chrome.title.empty();
    child.headingEl = this.chrome.title;
    child.detachedFromHub = false;
    child.contentEl = panel.createDiv({ cls: 'pm-module-body' });

    try {
      await child.onOpen();
      if (this.active && this.child === child) {
        this.chrome.title.focus?.();
      }
    } catch (error: unknown) {
      if (this.active && this.child === child) {
        this.back();
        new Notice(error instanceof Error ? error.message : String(error));
      }
    } finally {
      this.busy = false;
    }
  }

  async replace(nextChild: NavigableModal, nextAction?: { title: string; icon: string }): Promise<void> {
    if (!this.active || this.busy) return;
    this.cleanupChild();
    if (nextAction) {
      this.host.currentAction = nextAction;
    }
    await this.show(nextChild);
  }

  cleanupChild(): void {
    const child = this.child;
    this.child = null;
    if (!child) return;
    child.detachedFromHub = true;
    child.headingEl = null;
    child.hostNavigator = null;
    try {
      child.onClose?.();
    } finally {
      child.contentEl.parentElement?.remove?.();
      this.host.modalEl.className = this.baseClass;
      this.chrome.title.empty();
      if (this.host.homeHeading) {
        this.chrome.title.appendChild(this.host.homeHeading);
      }
    }
  }

  back(): void {
    if (!this.active) return;
    this.cleanupChild();
    this.busy = false;
    this.home.hidden = false;
    this.home.removeClass('pm-hidden');
    this.host.lastAction?.focus?.();
  }

  async leave(action: () => Promise<void> | void): Promise<void> {
    if (!this.active || this.busy) return;
    this.busy = true;
    try {
      this.host.close();
      await nextFrame();
      await action();
    } catch (error: unknown) {
      new Notice(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }

  dispose(): void {
    this.active = false;
    this.cleanupChild();
  }
}

export function moduleHeading(
  modal: NavigableModal,
  target: HTMLElement,
  opts: { titleKey?: TranslationKey; rawTitle?: string; icon?: string }
): HTMLElement {
  const heading = modal.detachedFromHub
    ? target
    : modal.headingEl || modalChrome(modal)?.title || target;
  if (heading !== target) heading.empty();

  const row = heading.createDiv({ cls: 'pm-module-heading' });
  const iconSpan = row.createSpan({ cls: 'pm-module-heading-icon' });
  setIcon(iconSpan, modal.hubAction?.icon || opts.icon || 'sparkles');

  const label =
    modal.hubAction?.title ||
    opts.rawTitle ||
    (opts.titleKey && modal.plugin ? modal.plugin.t(opts.titleKey) : '');
  row.createEl('h3', { text: label, cls: 'pm-module-heading-title' });
  return row;
}
