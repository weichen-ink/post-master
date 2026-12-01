import { MarkdownView, Notice, Platform, setIcon, type App, type Editor, type TFile } from 'obsidian';
import { InsertDirectiveModal } from '../directives/inserter';
import type { TranslationKey } from '../i18n';
import type PostMasterPlugin from '../main';
import { BatchSyncModal } from './batch-sync-modal';
import { PostMasterModal, returnOrClose } from './modal';
import { HubNavigator, moduleHeading } from './navigation';
import { SiteStatsModal } from './stats-modal';
import { renderHubTemplateUpdate } from './template-update-setting';

export class ConfirmEnableShareModal extends PostMasterModal {
  plugin: PostMasterPlugin;
  private file: TFile;
  private onConfirm: () => Promise<void>;

  constructor(app: App, plugin: PostMasterPlugin, file: TFile, onConfirm: () => Promise<void>) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);

    moduleHeading(this, contentEl, {
      titleKey: 'promptEnableShareTitle',
      icon: 'send',
    });

    const box = contentEl.createDiv({ cls: 'pm-section-box' });
    box.createEl('p', {
      text: t('promptEnableShareDesc', { name: this.file.name }),
      attr: { style: 'margin: 0; line-height: 1.6;' },
    });

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    btnRow.createEl('button', { text: t('cancelBtn'), attr: { type: 'button' } }).onclick = () =>
      returnOrClose(this);

    const okBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      text: t('promptEnableShareConfirm'),
      attr: { type: 'button' },
    });
    okBtn.onclick = async () => {
      okBtn.disabled = true;
      this.close();
      await this.onConfirm();
    };
  }
}

export class PostMasterHubModal extends PostMasterModal {
  plugin: PostMasterPlugin;
  navigator: HubNavigator | null = null;
  currentAction: { title: string; icon: string } | null = null;

  constructor(app: App, plugin: PostMasterPlugin) {
    super(app);
    this.plugin = plugin;
  }

  private resolveActiveMarkdownEditor(): { editor: Editor | null; isReadingMode: boolean } {
    if (typeof this.app.workspace.getActiveViewOfType === 'function' && typeof MarkdownView === 'function') {
      const mdView = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (mdView) {
        const isReadingMode = typeof mdView.getMode === 'function' && mdView.getMode() === 'preview';
        return {
          editor: isReadingMode ? null : mdView.editor || null,
          isReadingMode,
        };
      }
    }
    const fallbackEditor = this.app.workspace.activeEditor?.editor || null;
    return { editor: fallbackEditor, isReadingMode: false };
  }

  onOpen(options: { skipVerify?: boolean } = {}): void {
    this.navigator?.dispose();
    this.contentEl.empty();
    this.modalEl.addClass('pm-ui', 'pm-hub-dialog');
    const home = this.contentEl.createDiv({ cls: 'pm-hub-content' });
    const nav = new HubNavigator(this, home);
    this.navigator = nav;
    const t = this.plugin.t.bind(this.plugin);

    nav.chrome.title.empty();
    const header = nav.chrome.title.createDiv({ cls: 'pm-hub-header' });
    this.homeHeading = header;

    const brandGroup = header.createDiv({ cls: 'pm-hub-brand-group' });
    const brandSpan = brandGroup.createSpan({ cls: 'pm-hub-brand-mark', attr: { 'aria-hidden': 'true' } });
    setIcon(brandSpan, 'send');
    brandGroup.createEl('h2', { text: t('hubTitle') });
    const displayVer = String(this.plugin.manifest.version || '1.0.0').replace(/^(\d+\.\d+)\.0$/, '$1');
    brandGroup.createSpan({ cls: 'pm-hub-version', text: `v${displayVer}` });

    const hasGithub = this.plugin.syncEngine.hasGitHubConfig();
    const hasLocal = this.plugin.syncEngine.hasLocalConfig();
    const localToggleWithoutPath = Boolean(
      __POST_MASTER_LOCAL_EXPORT__ &&
        !Platform?.isMobile &&
        this.plugin.settings.enableLocalExport &&
        !this.plugin.settings.localTemplatePath.trim()
    );
    const isRemoteReady = Boolean(hasGithub && this.plugin.settings.repoVerified);
    const isTargetReady = hasLocal || isRemoteReady;
    const canCopyLiveUrl = hasLocal
      ? Boolean(this.plugin.settings.siteUrlOverride.trim())
      : isRemoteReady;

    const openSettings = () =>
      nav.leave(async () => {
        if (this.app.setting) {
          await this.app.setting.open();
          await this.app.setting.openTabById(this.plugin.manifest.id);
        }
      });

    const statusGroup = header.createDiv({ cls: 'pm-hub-status-group' });
    const statusSlot = statusGroup.createSpan({ cls: 'pm-hub-status-slot' });
    const onlineDetail = hasLocal
      ? `${this.plugin.settings.localTemplatePath.trim()} · ${t('hubStatusClickSettings')}`
      : `${this.plugin.settings.githubOwner}/${this.plugin.settings.githubRepo} (${this.plugin.settings.githubBranch || 'main'}) · ${t('hubStatusClickSettings')}`;

    const renderOnlinePill = (labelText: string) => {
      statusSlot.empty();
      const pillBtn = statusSlot.createEl('button', {
        cls: 'pm-hub-status is-online',
        attr: {
          type: 'button',
          title: onlineDetail,
        },
      });
      pillBtn.createSpan({ cls: 'pm-hub-status-dot', attr: { 'aria-hidden': 'true' } });
      pillBtn.createSpan({ text: labelText });
      pillBtn.onclick = () => void openSettings();
    };

    const renderOfflineRetryPill = (initialError = '') => {
      statusSlot.empty();
      const pillBtn = statusSlot.createEl('button', {
        cls: 'pm-hub-status is-offline',
        attr: {
          type: 'button',
          ...(initialError ? { title: initialError } : {}),
        },
      });
      pillBtn.createSpan({ cls: 'pm-hub-status-dot', attr: { 'aria-hidden': 'true' } });
      const statusText = pillBtn.createSpan({ text: t('statusOffline') });
      let retryFailed = false;

      pillBtn.onclick = async (e) => {
        e.preventDefault();
        if (retryFailed) {
          await openSettings();
          return;
        }
        if (pillBtn.disabled) return;
        pillBtn.disabled = true;
        statusText.setText(t('statusConnecting'));
        try {
          const res = await this.plugin.syncEngine.verifyGitHubConnection();
          if (!nav.active) return;
          const repoFull = `${this.plugin.settings.githubOwner}/${this.plugin.settings.githubRepo}`;
          if (res.ok && res.canPush) {
            this.plugin.settings.repoVerified = true;
            await this.plugin.saveSettings();
            new Notice(
              t('setTestConnOk', {
                repo: repoFull,
                branch: this.plugin.settings.githubBranch || 'main',
                remaining: res.rateLimitRemaining,
              })
            );
            if (!nav.child && this.contentEl.isConnected) {
              this.onOpen({ skipVerify: true });
            } else {
              renderOnlinePill(t('statusOnline'));
            }
            return;
          }
          retryFailed = true;
          const failMsg =
            res.ok && !res.canPush
              ? t('setTestConnReadOnly', { repo: repoFull })
              : t('setTestConnFail', { err: res.error || t('unknownError') });
          new Notice(failMsg);
          if (pillBtn.isConnected) {
            pillBtn.disabled = false;
            pillBtn.removeClass('is-offline');
            pillBtn.addClass('is-failed');
            statusText.setText(t('statusFailedSettings'));
            pillBtn.title = failMsg;
          }
        } catch (err: unknown) {
          retryFailed = true;
          const errMsg = t('setTestConnFail', {
            err: err instanceof Error ? err.message : String(err),
          });
          new Notice(errMsg);
          if (pillBtn.isConnected) {
            pillBtn.disabled = false;
            pillBtn.removeClass('is-offline');
            pillBtn.addClass('is-failed');
            statusText.setText(t('statusFailedSettings'));
            pillBtn.title = errMsg;
          }
        }
      };

      return pillBtn;
    };

    if (hasLocal) {
      renderOnlinePill(t('statusLocalOnly'));
    } else if (hasGithub) {
      let offlinePillBtn: HTMLButtonElement | null = null;
      if (isRemoteReady) {
        renderOnlinePill(t('statusOnline'));
      } else {
        offlinePillBtn = renderOfflineRetryPill();
      }

      if (!options.skipVerify) {
        void this.plugin.syncEngine.verifyGitHubConnection().then(async (res) => {
          if (!nav.active) return;
          const okNow = Boolean(res.ok && res.canPush);
          if (okNow) {
            const changed = !this.plugin.settings.repoVerified;
            if (changed) {
              this.plugin.settings.repoVerified = true;
              await this.plugin.saveSettings();
            }
            if (nav.active) {
              if (changed && !nav.child && this.contentEl.isConnected) {
                this.onOpen({ skipVerify: true });
              } else {
                renderOnlinePill(t('statusOnline'));
              }
            }
          } else {
            const repoFull = `${this.plugin.settings.githubOwner}/${this.plugin.settings.githubRepo}`;
            const failMsg =
              res.ok && !res.canPush
                ? t('setTestConnReadOnly', { repo: repoFull })
                : t('setTestConnFail', { err: res.error || t('unknownError') });
            const changed = Boolean(this.plugin.settings.repoVerified);
            if (changed) {
              this.plugin.settings.repoVerified = false;
              await this.plugin.saveSettings();
            }
            if (nav.active) {
              if (changed && !nav.child && this.contentEl.isConnected) {
                this.onOpen({ skipVerify: true });
              } else if (!offlinePillBtn || !offlinePillBtn.isConnected) {
                offlinePillBtn = renderOfflineRetryPill(failMsg);
              } else {
                offlinePillBtn.title = failMsg;
              }
            }
          }
        }).catch(() => {});
      }
    } else {
      const setupBtn = statusSlot.createEl('button', {
        cls: 'pm-hub-status is-offline',
        attr: {
          type: 'button',
          title: localToggleWithoutPath ? t('setLocalPathDesc') : t('hubConnectHint'),
        },
      });
      setupBtn.createSpan({ cls: 'pm-hub-status-dot', attr: { 'aria-hidden': 'true' } });
      setupBtn.createSpan({
        text: localToggleWithoutPath ? t('statusLocalPathMissing') : t('statusNotConfigured'),
      });
      setupBtn.onclick = () => void openSettings();
    }
    renderHubTemplateUpdate(statusGroup, this.plugin, nav, openSettings);

    const activeFile = this.app.workspace.getActiveFile();
    const isMdOpen = Boolean(activeFile && activeFile.extension === 'md');
    const { editor: activeEditor, isReadingMode } = this.resolveActiveMarkdownEditor();

    interface HubCardDef {
      icon: string;
      titleKey: TranslationKey;
      disabled?: boolean;
      disabledReason?: string;
      run: () => Promise<void> | void;
    }

    interface HubSectionDef {
      titleKey: TranslationKey;
      contextText?: string;
      contextActive?: boolean;
      cards: HubCardDef[];
    }

    const sections: HubSectionDef[] = [
      {
        titleKey: 'catActiveNote',
        contextText: isMdOpen && activeFile ? activeFile.name : t('hubNoOpenNote'),
        contextActive: isMdOpen,
        cards: [
          {
            icon: 'send',
            titleKey: 'actPublishActive',
            disabled: !isMdOpen || !isTargetReady,
            disabledReason: !isTargetReady ? t('hubConnectHint') : !isMdOpen ? t('hubOpenNoteHint') : '',
            run: async () => {
              if (!activeFile) return;
              this.close();
              await this.plugin.publishNoteWithSharePrompt(activeFile);
            },
          },
          {
            icon: 'link',
            titleKey: 'actCopyLiveUrl',
            disabled: !isMdOpen || !canCopyLiveUrl,
            disabledReason: !canCopyLiveUrl
              ? hasLocal
                ? t('hubCopyLocalHint')
                : t('hubConnectHint')
              : !isMdOpen
                ? t('hubOpenNoteHint')
                : '',
            run: async () => {
              if (!activeFile) return;
              await this.plugin.copyLiveUrlForNote(activeFile);
            },
          },
          {
            icon: 'sparkles',
            titleKey: 'actInsertBlock',
            disabled: !isMdOpen || !activeEditor,
            disabledReason: !isMdOpen
              ? t('hubOpenNoteHint')
              : isReadingMode
                ? t('hubSourceModeHint')
                : '',
            run: async () => {
              if (!activeEditor) return;
              await nav.show(
                new InsertDirectiveModal(this.app, this.plugin, activeEditor, 'columns2')
              );
            },
          },
        ],
      },
      {
        titleKey: 'catSyncGovernance',
        cards: [
          {
            icon: 'cloud-upload',
            titleKey: 'actBatchSync',
            disabled: !isTargetReady,
            disabledReason: !isTargetReady ? t('hubConnectHint') : '',
            run: () => nav.show(new BatchSyncModal(this.app, this.plugin)),
          },
          {
            icon: 'bar-chart-3',
            titleKey: 'actSiteStats',
            disabled: !isTargetReady,
            disabledReason: !isTargetReady ? t('hubConnectHint') : '',
            run: () => nav.show(new SiteStatsModal(this.app, this.plugin)),
          },
        ],
      },
      {
        titleKey: 'catOther',
        cards: [
          {
            icon: 'settings',
            titleKey: 'actOpenSettings',
            run: openSettings,
          },
        ],
      },
    ];

    for (const sec of sections) {
      const group = home.createDiv({ cls: 'pm-hub-section' });
      const titleRow = group.createDiv({ cls: 'pm-hub-section-heading' });
      titleRow.createEl('h3', { text: t(sec.titleKey) });

      if (sec.contextText) {
        const ctxEl = titleRow.createSpan({
          cls: `pm-hub-context${sec.contextActive ? ' is-active' : ''}`,
        });
        if (sec.contextActive) {
          setIcon(ctxEl.createSpan({ cls: 'pm-hub-context-icon', attr: { 'aria-hidden': 'true' } }), 'file-text');
        }
        ctxEl.createSpan({ cls: 'pm-hub-context-text', text: sec.contextText });
      }

      const grid = group.createDiv({ cls: 'pm-hub-list' });
      for (const card of sec.cards) {
        const btn = grid.createEl('button', {
          cls: 'pm-hub-card',
          attr: { type: 'button', ...(card.disabledReason ? { title: card.disabledReason } : {}) },
        });
        setIcon(btn.createSpan({ cls: 'pm-hub-card-icon' }), card.icon);

        btn.createSpan({ cls: 'pm-hub-card-title', text: t(card.titleKey) });

        setIcon(btn.createSpan({ cls: 'pm-hub-chevron' }), 'chevron-right');
        btn.disabled = Boolean(card.disabled);

        btn.onclick = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (nav.busy || btn.disabled) return;
          this.lastAction = btn;
          this.currentAction = { title: t(card.titleKey), icon: card.icon };
          btn.disabled = true;
          try {
            await card.run();
          } catch (err: unknown) {
            new Notice(err instanceof Error ? err.message : String(err));
          } finally {
            if (btn.isConnected && !card.disabled) {
              btn.disabled = false;
            }
          }
        };
      }
    }
  }

  onClose(): void {
    this.navigator?.dispose();
    this.navigator = null;
    this.contentEl.empty();
  }
}
