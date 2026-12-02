import { MarkdownView, Notice, Plugin, TFile, type Editor } from 'obsidian';
import { DEFAULT_SETTINGS, DEFAULT_SITE_CONFIG } from './constants';
import {
  isNoteMarkedShared,
  parseNoteFrontmatter,
  resolveNoteCollection,
  setFrontmatterScalar,
} from './core/frontmatter';
import { PostMasterSyncEngine } from './core/sync-engine';
import { buildLiveNoteUrl, resolveNoteSlug } from './core/url-helper';
import {
  generateShortcodeSnippet,
  InsertDirectiveModal,
  insertSnippetIntoEditor,
  populateEditorInsertMenu,
  type ShortcodeInsertType,
} from './directives/inserter';
import { createDirectiveLivePreviewExtension } from './directives/live-preview';
import { TemplateUpdater } from './core/template-updater';
import { createDirectivePostProcessor } from './directives/reading-view';
import { resolveActiveLocale, translate, type TranslationKey } from './i18n';
import type { OperationLogEntry, PostMasterSettings } from './types';
import { BatchSyncModal } from './ui/batch-sync-modal';
import { ConfirmEnableShareModal, PostMasterHubModal } from './ui/hub-modal';
import { openModalSafely } from './ui/navigation';
import { PostMasterSettingTab } from './ui/settings-tab';
import { SiteStatsModal } from './ui/stats-modal';

const SHORTCODE_COMMANDS: Array<{
  id: string;
  type: ShortcodeInsertType;
  labelKey: TranslationKey;
  icon: string;
  quickInsert?: boolean;
}> = [
  { id: 'insert-columns-2', type: 'columns2', labelKey: 'insTypeColumns2', icon: 'columns-2', quickInsert: true },
  { id: 'insert-columns-3', type: 'columns3', labelKey: 'insTypeColumns3', icon: 'columns-3', quickInsert: true },
  { id: 'insert-collapse', type: 'collapse', labelKey: 'insTypeCollapse', icon: 'chevrons-up-down', quickInsert: true },
  { id: 'insert-media', type: 'media', labelKey: 'insTypeMedia', icon: 'image' },
  { id: 'insert-gallery', type: 'gallery', labelKey: 'insTypeGallery', icon: 'layout-grid' },
  { id: 'insert-video', type: 'video', labelKey: 'insTypeVideo', icon: 'video' },
  { id: 'insert-bookmark', type: 'bookmark', labelKey: 'insTypeBookmark', icon: 'bookmark' },
  { id: 'insert-cards', type: 'cards', labelKey: 'insTypeCards', icon: 'credit-card' },
  { id: 'insert-button', type: 'button', labelKey: 'insTypeButton', icon: 'mouse-pointer-click' },
];

const COMMAND_TITLE_KEYS: Array<[string, TranslationKey]> = [
  ['open-hub', 'cmdOpenHub'],
  ['publish-active-note', 'cmdPublishCurrent'],
  ['batch-sync-notes', 'cmdBatchSync'],
  ['open-site-stats', 'cmdSiteStats'],
  ['open-site-config', 'cmdSiteConfig'],
  ['insert-shortcode-block', 'cmdInsertShortcode'],
];

const MAX_OPERATION_LOGS = 100;

export default class PostMasterPlugin extends Plugin {
  settings: PostMasterSettings = { ...DEFAULT_SETTINGS };
  syncEngine!: PostMasterSyncEngine;
  readonly templateUpdater = new TemplateUpdater();
  private settingsTab!: PostMasterSettingTab;
  private ribbonEl: HTMLElement | null = null;
  private bookmarkSaveTimer: number | null = null;
  private settingsWrite: Promise<void> = Promise.resolve();

  get locale(): 'zh' | 'en' {
    return resolveActiveLocale(this.settings.language || 'auto');
  }

  t(key: TranslationKey, params?: Record<string, string | number>): string {
    return translate(this.settings.language || 'auto', key, params);
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.syncEngine = new PostMasterSyncEngine(this.app, () => this.settings, async () => {
      try {
        await this.saveSettings();
      } catch {
        new Notice(this.t('ownershipSaveFailed'));
      }
    }, (operation, status) => this.recordOperation(operation, status));

    const legacyToken = this.settings.legacyTokenFallback;
    if (legacyToken) {
      const storage = this.syncEngine.tokenManager;
      const migrated = Boolean(storage.getToken()) || storage.setToken(legacyToken);
      await this.saveSettings();
      if (!migrated) new Notice(this.t('legacyTokenRemoved'));
    }

    this.refreshRibbonButton();
    this.settingsTab = new PostMasterSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.registerCommands();
    this.registerMenus();
    this.registerShortcodeEngines();
    this.registerHoverLinkSource?.('post-master', {
      display: 'Post Master',
      defaultMod: false,
    });
    if (this.syncEngine.hasGitHubConfig()) {
      void this.templateUpdater.check(this.syncEngine.createGitHubClient());
    }
  }

  onunload(): void {
    if (this.bookmarkSaveTimer !== null) {
      window.clearTimeout(this.bookmarkSaveTimer);
      this.bookmarkSaveTimer = null;
      void this.saveSettings();
    }
    this.ribbonEl?.remove?.();
    this.ribbonEl = null;
  }

  async loadSettings(): Promise<void> {
    const loaded = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded || {});
    if (!this.settings.bookmarkMetadataCache || typeof this.settings.bookmarkMetadataCache !== 'object') {
      this.settings.bookmarkMetadataCache = {};
    }
    const logs = this.settings.operationLogs;
    this.settings.operationLogs = Array.isArray(logs) ? logs.slice(0, MAX_OPERATION_LOGS) : [];
  }

  private async recordOperation(
    operation: OperationLogEntry['operation'],
    status: OperationLogEntry['status'],
  ): Promise<void> {
    this.settings.operationLogs = [
      { timestamp: Date.now(), operation, status },
      ...this.settings.operationLogs.slice(0, MAX_OPERATION_LOGS - 1),
    ];
    await this.saveSettings();
  }

  async saveSettings(): Promise<void> {
    this.settings.legacyTokenFallback = '';
    const data = JSON.parse(JSON.stringify(this.settings)) as PostMasterSettings;
    this.settingsWrite = this.settingsWrite.catch(() => {}).then(() => this.saveData(data));
    await this.settingsWrite;
  }

  onLanguageChanged(): void {
    this.refreshRibbonButton();
    const cmdRegistry = this.app.commands?.commands;
    if (cmdRegistry && this.manifest?.id) {
      for (const [id, titleKey] of COMMAND_TITLE_KEYS) {
        const fullId = `${this.manifest.id}:${id}`;
        if (cmdRegistry[fullId]) {
          cmdRegistry[fullId].name = this.t(titleKey);
        }
      }
      for (const item of SHORTCODE_COMMANDS) {
        const fullId = `${this.manifest.id}:${item.id}`;
        if (cmdRegistry[fullId]) {
          cmdRegistry[fullId].name = this.t('cmdInsertItem', { name: this.t(item.labelKey) });
        }
      }
    }
    this.app.workspace.updateOptions?.();
  }

  refreshRibbonButton(): void {
    const show = this.settings.enableSidebarRibbon !== false;

    if (this.ribbonEl) {
      if (show) this.ribbonEl.removeClass('pm-hidden');
      else this.ribbonEl.addClass('pm-hidden');
      this.ribbonEl.setAttribute?.('aria-label', this.t('cmdOpenHub'));
      return;
    }

    if (!show) return;

    // Clean up any stale ribbon elements left behind by hot-reload before creating one
    if (typeof document !== 'undefined' && typeof document.getElementsByClassName === 'function') {
      Array.from(document.getElementsByClassName('pm-ribbon-btn')).forEach((el) => el.remove());
    }

    const btn = this.addRibbonIcon('send', 'Post Master', () => {
      void openModalSafely(new PostMasterHubModal(this.app, this));
    });
    btn.addClass?.('pm-ribbon-btn');
    btn.setAttribute?.('aria-label', this.t('cmdOpenHub'));
    this.ribbonEl = btn;
  }

  async openPluginSettings(): Promise<void> {
    if (!this.app.setting) return;
    await this.app.setting.open();
    await this.app.setting.openTabById(this.manifest.id);
  }

  async openSiteConfigSettings(): Promise<void> {
    if (!this.app.setting) return;
    await this.app.setting.open();
    await this.app.setting.openTabById(this.manifest.id);
    this.settingsTab.showWebsiteSettings();
  }

  private registerCommands(): void {
    this.addCommand({
      id: 'open-hub',
      name: this.t('cmdOpenHub'),
      icon: 'send',
      callback: () => {
        void openModalSafely(new PostMasterHubModal(this.app, this));
      },
    });

    this.addCommand({
      id: 'publish-active-note',
      name: this.t('cmdPublishCurrent'),
      icon: 'upload-cloud',
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        if (!active || active.extension !== 'md') return false;
        if (!checking) {
          void this.publishNoteWithSharePrompt(active);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'batch-sync-notes',
      name: this.t('cmdBatchSync'),
      icon: 'cloud-upload',
      callback: () => {
        void openModalSafely(new BatchSyncModal(this.app, this));
      },
    });

    this.addCommand({
      id: 'open-site-stats',
      name: this.t('cmdSiteStats'),
      icon: 'bar-chart-3',
      callback: () => {
        void openModalSafely(new SiteStatsModal(this.app, this));
      },
    });

    this.addCommand({
      id: 'open-site-config',
      name: this.t('cmdSiteConfig'),
      icon: 'globe',
      callback: async () => {
        if (!this.app.setting) return;
        await this.app.setting.open();
        await this.app.setting.openTabById(this.manifest.id);
        this.settingsTab.showWebsiteSettings();
      },
    });

    this.addCommand({
      id: 'insert-shortcode-block',
      name: this.t('cmdInsertShortcode'),
      icon: 'sparkles',
      editorCallback: (editor: Editor) => {
        void openModalSafely(new InsertDirectiveModal(this.app, this, editor, 'columns2'));
      },
    });

    for (const item of SHORTCODE_COMMANDS) {
      this.addCommand({
        id: item.id,
        name: this.t('cmdInsertItem', { name: this.t(item.labelKey) }),
        icon: item.icon,
        editorCallback: (editor: Editor) => {
          if (item.quickInsert) {
            const snippet = generateShortcodeSnippet(
              item.type,
              editor.getSelection(),
              {},
              this.t.bind(this)
            );
            insertSnippetIntoEditor(editor, snippet, true);
            return;
          }
          void openModalSafely(new InsertDirectiveModal(this.app, this, editor, item.type));
        },
      });
    }
  }

  private registerMenus(): void {
    // 1. File Explorer & Note Header "..." More Options Menu
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, abstractFile) => {
        if (!(abstractFile instanceof TFile) || abstractFile.extension !== 'md') {
          return;
        }

        if (this.settings.enableEditorContextMenu !== false) {
          const mdView =
            typeof this.app.workspace.getActiveViewOfType === 'function'
              ? this.app.workspace.getActiveViewOfType(MarkdownView)
              : null;
          const activeEditor =
            mdView && mdView.file?.path === abstractFile.path && mdView.getMode?.() !== 'preview'
              ? mdView.editor
              : this.app.workspace.getActiveFile()?.path === abstractFile.path
                ? this.app.workspace.activeEditor?.editor || null
                : null;
          if (activeEditor) {
            populateEditorInsertMenu(menu, activeEditor, this);
          }
        }

        if (this.syncEngine.getActiveMode()) {
          menu.addItem((item) => {
            item
              .setTitle(this.t('menuPublishNote'))
              .setIcon('send')
              .onClick(() => {
                void this.publishNoteWithSharePrompt(abstractFile);
              });
          });
        }

        menu.addItem((item) => {
          item
            .setTitle(this.t('menuCopyLiveUrl'))
            .setIcon('link')
            .onClick(() => {
              void this.copyLiveUrlForNote(abstractFile);
            });
        });
      })
    );

    // 2. Markdown Editor Right-Click Menu
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        if (this.settings.enableEditorContextMenu !== false) {
          populateEditorInsertMenu(menu, editor, this);
        }

        const active = this.app.workspace.getActiveFile();
        if (active && active.extension === 'md' && this.syncEngine.getActiveMode()) {
          menu.addItem((item) => {
            item
              .setTitle(this.t('menuPublishNote'))
              .setIcon('send')
              .onClick(() => {
                void this.publishNoteWithSharePrompt(active);
              });
          });
        }
      })
    );
  }

  private scheduleBookmarkCacheSave(): void {
    if (this.bookmarkSaveTimer !== null) {
      window.clearTimeout(this.bookmarkSaveTimer);
    }
    this.bookmarkSaveTimer = window.setTimeout(() => {
      this.bookmarkSaveTimer = null;
      void this.saveSettings();
    }, 1000);
  }

  private registerShortcodeEngines(): void {
    const cmExtensions = createDirectiveLivePreviewExtension({
      app: this.app,
      isEnabled: () => this.settings.enableShortcodeRender !== false,
      getSiteUrl: () => this.syncEngine.resolveEffectiveSiteUrl(),
      getBookmarkCache: () => this.settings.bookmarkMetadataCache,
      saveBookmarkCache: () => this.scheduleBookmarkCacheSave(),
      t: this.t.bind(this),
    });

    if (cmExtensions.length > 0) {
      this.registerEditorExtension(cmExtensions);
    }

    this.registerMarkdownPostProcessor(
      createDirectivePostProcessor({
        app: this.app,
        t: this.t.bind(this),
        isEnabled: () => this.settings.enableShortcodeRender !== false,
        getSiteUrl: () => this.syncEngine.resolveEffectiveSiteUrl(),
        getBookmarkCache: () => this.settings.bookmarkMetadataCache,
        saveBookmarkCache: () => this.scheduleBookmarkCacheSave(),
      })
    );
  }

  private async flushActiveEditorIfMatching(file: TFile): Promise<void> {
    if (typeof this.app.workspace.getActiveViewOfType !== 'function' || typeof MarkdownView !== 'function') {
      return;
    }
    const mdView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (mdView && mdView.file?.path === file.path && typeof mdView.save === 'function') {
      await mdView.save();
    }
  }

  async publishNoteWithSharePrompt(file: TFile): Promise<void> {
    if (!this.syncEngine.getActiveMode()) {
      new Notice(this.t('hubConnectHint'));
      return;
    }

    await this.flushActiveEditorIfMatching(file);
    if (this.syncEngine.isExcluded(file)) {
      new Notice(this.t('noteExcluded'));
      return;
    }
    const content = await this.app.vault.read(file);
    const parsed = parseNoteFrontmatter(content);

    if (!isNoteMarkedShared(parsed.frontmatter)) {
      await openModalSafely(
        new ConfirmEnableShareModal(this.app, this, file, async () => {
          await this.flushActiveEditorIfMatching(file);
          if (typeof this.app.vault.process === 'function') {
            await this.app.vault.process(file, (cur) => setFrontmatterScalar(cur, 'share', true));
          } else {
            const latest = await this.app.vault.read(file);
            const updated = setFrontmatterScalar(latest, 'share', true);
            await this.app.vault.modify(file, updated);
          }
          await this.executeSingleNotePublish(file);
        })
      );
      return;
    }

    await this.executeSingleNotePublish(file);
  }

  async executeSingleNotePublish(file: TFile): Promise<void> {
    new Notice(this.t('singlePublishScanning', { name: file.name }), 2500);
    try {
      const res = await this.syncEngine.publishSingleNote(file);
      if (res.added === 0 && res.updated === 0 && res.deleted === 0) {
        new Notice(this.t('singlePublishNoChanges', { name: file.name }));
        if (this.settings.autoCopyUrlOnPublish && res.liveUrl) {
          await this.writeClipboardSafe(res.liveUrl);
        }
        return;
      }

      if (res.commitSha) new Notice(this.t('pushPendingDeploy', { sha: res.commitSha.slice(0, 7) }), 6500);
      if (this.settings.autoCopyUrlOnPublish && res.liveUrl) {
        const copied = await this.writeClipboardSafe(res.liveUrl);
        if (copied) {
          new Notice(this.t('singlePublishCopiedUrl', { url: res.liveUrl }), 5000);
          return;
        }
      }

      new Notice(
        this.t('singlePublishSuccess', {
          name: file.name,
          added: res.added,
          updated: res.updated,
          deleted: res.deleted,
        }),
        5000
      );
    } catch (err: unknown) {
      new Notice(err instanceof Error ? err.message : String(err), 6000);
    }
  }

  async copyLiveUrlForNote(file: TFile): Promise<string> {
    await this.flushActiveEditorIfMatching(file);
    const raw = await this.app.vault.cachedRead(file);
    const parsed = parseNoteFrontmatter(raw);
    const collection = resolveNoteCollection(parsed.frontmatter);
    const slug = resolveNoteSlug(file.name, parsed.frontmatter);
    await this.syncEngine.refreshPublishingSite();
    const siteUrl = this.syncEngine.resolveEffectiveSiteUrl();
    if (siteUrl === DEFAULT_SITE_CONFIG.siteUrl) {
      new Notice(this.t('siteUrlMissing'));
      return '';
    }
    const url = buildLiveNoteUrl(
      siteUrl,
      collection,
      slug,
      file.name,
      this.syncEngine.resolveEffectiveHeroPost()
    );
    await this.writeClipboardSafe(url);
    new Notice(this.t('noticeCopiedUrl', { url }));
    return url;
  }

  async writeClipboardSafe(text: string): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // ignore in headless/restricted contexts
    }
    return false;
  }
}
