import { Notice, Platform, PluginSettingTab, setIcon, type App } from 'obsidian';
import type { TranslationKey } from '../i18n';
import type PostMasterPlugin from '../main';
import type { LanguageSetting } from '../types';
import { BatchSyncModal } from './batch-sync-modal';
import { PostMasterHubModal } from './hub-modal';
import { openModalSafely } from './navigation';
import { settingRow, settingsHeading, settingsLink, settingsSection } from './settings-layout';
import { SiteConfigPage } from './site-config-page';
import { renderTemplateUpdateSetting } from './template-update-setting';

const TEMPLATE_NAME = 'post-master-template';
const AUTHOR_GITHUB = 'https://github.com/weichen-ink';
const PLUGIN_REPO_URL = 'https://github.com/weichen-ink/post-master';
const TEMPLATE_REPO_URL = 'https://github.com/weichen-ink/post-master-template';
const GITHUB_TOKEN_SETTINGS = 'https://github.com/settings/personal-access-tokens';

export class PostMasterSettingTab extends PluginSettingTab {
  plugin: PostMasterPlugin;
  private websitePage?: SiteConfigPage;

  constructor(app: App, plugin: PostMasterPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  hide(): void {
    this.websitePage?.dispose();
    this.websitePage = undefined;
  }

  showWebsiteSettings(): void {
    this.hide();
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.addClass('pm-settings');
    const page = containerEl.createDiv({ cls: 'pm-settings-site-page' });
    const header = page.createDiv({ cls: 'pm-settings-page-header' });
    const back = header.createEl('button', {
      cls: 'pm-settings-back',
      attr: { type: 'button', 'aria-label': plugin.t('backBtn') },
    });
    setIcon(back, 'arrow-left');
    back.onclick = () => {
      this.display();
      containerEl.querySelector<HTMLButtonElement>('.pm-settings-site-entry')?.focus();
    };
    settingsHeading(header, plugin.t('siteCfgTitle'), '🌐');
    const content = page.createDiv({ cls: 'pm-settings-site-content' });
    this.websitePage = new SiteConfigPage(content, plugin);
    this.websitePage.open();
    back.focus();
  }

  display(): void {
    this.hide();
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass('pm-settings');
    const t = this.plugin.t.bind(this.plugin);

    const section = (title: TranslationKey, emoji: string) =>
      settingsSection(containerEl, t(title), emoji);

    const row = (parent: HTMLElement, emoji: string, name: TranslationKey, description?: TranslationKey) =>
      settingRow(parent, emoji, t(name), description ? t(description) : undefined);

    const website = section('setSecWebsite', '🌐');
    const siteCfgRow = row(website, '⚙️', 'siteCfgTitle', 'setOpenSiteCfgRowDesc').addButton((btn) => {
      btn.buttonEl.addClass('pm-settings-site-entry');
      btn.buttonEl.setAttribute('aria-label', t('siteCfgTitle'));
      btn.setIcon('chevron-right').onClick((evt) => {
        evt?.stopPropagation?.();
        this.showWebsiteSettings();
      });
    });
    siteCfgRow.settingEl.addClass('pm-settings-nav-item');
    siteCfgRow.settingEl.setAttribute('role', 'button');
    siteCfgRow.settingEl.setAttribute('tabindex', '0');
    siteCfgRow.settingEl.onclick = () => this.showWebsiteSettings();
    siteCfgRow.settingEl.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.showWebsiteSettings();
      }
    };

    renderTemplateUpdateSetting(website, this.plugin);

    const ghCard = section('setSecGithub', '🛰️');
    let ghExpanded = !this.plugin.syncEngine.hasGitHubConfig();
    let ghSummaryDescEl: HTMLElement | null = null;
    let ghBadgeEl: HTMLElement | null = null;
    let ghToggleIconBtn: { setIcon: (icon: string) => unknown } | null = null;

    const refreshGithubSummary = () => {
      const { githubOwner, githubRepo, githubBranch, repoVerified } = this.plugin.settings;
      const hasConfig = this.plugin.syncEngine.hasGitHubConfig();
      if (ghSummaryDescEl) {
        ghSummaryDescEl.setText(
          hasConfig
            ? `${githubOwner.trim()}/${githubRepo.trim()} · ${githubBranch.trim() || 'main'}`
            : t('setGithubUnconfigured')
        );
      }
      if (ghBadgeEl) {
        ghBadgeEl.className = `pm-settings-gh-badge ${
          hasConfig ? (repoVerified ? 'is-ok' : 'is-warn') : 'is-muted'
        }`;
        ghBadgeEl.setText(
          hasConfig ? (repoVerified ? t('setGithubConnected') : t('setGithubNotVerified')) : t('setGithubNotVerified')
        );
        if (!hasConfig) ghBadgeEl.addClass('pm-hidden');
        else ghBadgeEl.removeClass('pm-hidden');
      }
    };

    const ghToggleRow = row(ghCard, '🛰️', 'setSecGithub');
    ghSummaryDescEl = ghToggleRow.descEl;
    ghToggleRow.settingEl.addClass('pm-settings-nav-item', 'pm-settings-collapse-toggle');
    ghToggleRow.settingEl.setAttribute('role', 'button');
    ghToggleRow.settingEl.setAttribute('tabindex', '0');
    ghBadgeEl = ghToggleRow.controlEl.createSpan({ cls: 'pm-settings-gh-badge' });
    ghToggleRow.addButton((btn) => {
      ghToggleIconBtn = btn;
      btn.buttonEl.addClass('pm-settings-site-entry');
      btn.buttonEl.setAttribute('aria-label', t('setSecGithub'));
      btn.setIcon(ghExpanded ? 'chevron-up' : 'chevron-down').onClick((evt) => {
        evt?.stopPropagation?.();
        toggleGithubBody();
      });
    });

    const ghBody = ghCard.createDiv({
      cls: ghExpanded ? 'pm-settings-subrows' : 'pm-settings-subrows pm-hidden',
    });

    const toggleGithubBody = () => {
      ghExpanded = !ghExpanded;
      if (ghExpanded) ghBody.removeClass('pm-hidden');
      else ghBody.addClass('pm-hidden');
      ghToggleIconBtn?.setIcon(ghExpanded ? 'chevron-up' : 'chevron-down');
      ghToggleRow.settingEl.setAttribute('aria-expanded', String(ghExpanded));
    };
    ghToggleRow.settingEl.setAttribute('aria-expanded', String(ghExpanded));
    ghToggleRow.settingEl.onclick = () => toggleGithubBody();
    ghToggleRow.settingEl.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleGithubBody();
      }
    };
    refreshGithubSummary();

    row(ghBody, '👤', 'setOwnerName', 'setOwnerDesc')
      .addText((txt) =>
        txt
          .setPlaceholder('your-username')
          .setValue(this.plugin.settings.githubOwner)
          .onChange(async (val) => {
            this.plugin.settings.githubOwner = val.trim();
            this.plugin.settings.repoVerified = false;
            await this.plugin.saveSettings();
            refreshGithubSummary();
          })
      );

    const repo = row(ghBody, '📦', 'setRepoName')
      .addText((txt) =>
        txt
          .setPlaceholder('my-digital-garden')
          .setValue(this.plugin.settings.githubRepo)
          .onChange(async (val) => {
            this.plugin.settings.githubRepo = val.trim();
            this.plugin.settings.repoVerified = false;
            await this.plugin.saveSettings();
            refreshGithubSummary();
          })
      );

    const [beforeTemplate, afterTemplate] = t('setRepoDesc').split('{template}');
    repo.descEl.createSpan({ text: beforeTemplate });
    settingsLink(repo.descEl, TEMPLATE_NAME, AUTHOR_GITHUB);
    repo.descEl.createSpan({ text: afterTemplate });

    row(ghBody, '🌿', 'setBranchName', 'setBranchDesc')
      .addText((txt) =>
        txt
          .setPlaceholder('main')
          .setValue(this.plugin.settings.githubBranch)
          .onChange(async (val) => {
            this.plugin.settings.githubBranch = val.trim() || 'main';
            this.plugin.settings.repoVerified = false;
            await this.plugin.saveSettings();
            refreshGithubSummary();
          })
      );

    const token = row(ghBody, '🔑', 'setTokenName', 'setTokenDesc')
      .addText((txt) => {
        if (txt.inputEl) {
          txt.inputEl.type = 'password';
          txt.inputEl.autocomplete = 'off';
        }
        txt
          .setPlaceholder('github_pat_...')
          .setValue(this.plugin.syncEngine.tokenManager.getToken())
          .onChange(async (val) => {
            if (!this.plugin.syncEngine.tokenManager.setToken(val)) {
              txt.setValue(this.plugin.syncEngine.tokenManager.getToken());
              new Notice(t('tokenSaveFailed'));
              return;
            }
            this.plugin.settings.repoVerified = false;
            await this.plugin.saveSettings();
            refreshGithubSummary();
          });
      });

    token.descEl.createSpan({ text: ' ' });
    settingsLink(token.descEl, t('setTokenLink'), GITHUB_TOKEN_SETTINGS);

    row(ghBody, '🔌', 'setTestConnName', 'setTestConnDesc')
      .addButton((btn) =>
        btn
          .setButtonText(t('setTestConnBtn'))
          .setCta()
          .onClick(async () => {
            btn.setDisabled(true);
            statusFeedback.className = 'pm-settings-conn-status';
            statusFeedback.removeClass('pm-hidden');
            statusFeedback.setText(t('statusConnecting'));

            try {
              const res = await this.plugin.syncEngine.verifyGitHubConnection();
              const repoFull = `${this.plugin.settings.githubOwner}/${this.plugin.settings.githubRepo}`;
              if (res.ok && res.canPush) {
                this.plugin.settings.repoVerified = true;
                await this.plugin.saveSettings();
                refreshGithubSummary();
                statusFeedback.addClass('is-ok');
                const okMsg = t('setTestConnOk', {
                  repo: repoFull,
                  branch: this.plugin.settings.githubBranch || 'main',
                });
                statusFeedback.setText(okMsg);
                new Notice(okMsg);
              } else if (res.ok && !res.canPush) {
                this.plugin.settings.repoVerified = false;
                await this.plugin.saveSettings();
                refreshGithubSummary();
                statusFeedback.addClass('is-warn');
                statusFeedback.setText(t('setTestConnReadOnly', { repo: repoFull }));
              } else {
                this.plugin.settings.repoVerified = false;
                await this.plugin.saveSettings();
                refreshGithubSummary();
                statusFeedback.addClass('is-err');
                statusFeedback.setText(t('setTestConnFail', { err: res.error || t('unknownError') }));
              }
            } finally {
              btn.setDisabled(false);
            }
          })
      );

    if (!this.plugin.syncEngine.tokenManager.supportsSecretStorage()) {
      ghBody.createDiv({
        cls: 'pm-settings-hint is-warn',
        text: t('setTokenLegacyWarn'),
      });
    }

    const statusFeedback = ghBody.createDiv({ cls: 'pm-settings-conn-status pm-hidden', attr: { role: 'status' } });

    if (__POST_MASTER_LOCAL_EXPORT__ && !Platform?.isMobile) {
      const localCard = section('setSecLocal', '📤');
      let localDetailsEl: HTMLElement | null = null;
      row(localCard, '📤', 'setEnableLocalName', 'setEnableLocalDesc')
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.enableLocalExport).onChange(async (val) => {
            this.plugin.settings.enableLocalExport = val;
            await this.plugin.saveSettings();
            if (localDetailsEl) {
              if (val) localDetailsEl.removeClass('pm-hidden');
              else localDetailsEl.addClass('pm-hidden');
            }
          })
        );

      localDetailsEl = localCard.createDiv({
        cls: this.plugin.settings.enableLocalExport ? 'pm-settings-subrows' : 'pm-settings-subrows pm-hidden',
      });

      row(localDetailsEl, '📁', 'setLocalPathName', 'setLocalPathDesc')
        .addText((txt) =>
          txt
            .setPlaceholder('/path/to/post-master-template')
            .setValue(this.plugin.settings.localTemplatePath)
            .onChange(async (val) => {
              this.plugin.settings.localTemplatePath = val.trim();
              await this.plugin.saveSettings();
            })
        );

      row(localDetailsEl, '🔄', 'setLocalSyncNowName', 'setLocalSyncNowDesc')
        .addButton((btn) =>
          btn.setButtonText(t('setLocalSyncNowBtn')).onClick(() => {
            if (!this.plugin.settings.localTemplatePath.trim()) {
              new Notice(t('hubConnectHint'));
              return;
            }
            this.app.setting?.close?.();
            void openModalSafely(new BatchSyncModal(this.app, this.plugin, 'local'));
          })
        );
    }

    const pubCard = section('setSecPublishing', '📮');
    row(pubCard, '📁', 'setExcludedName', 'setExcludedDesc')
      .addText((txt) =>
        txt
          .setPlaceholder('Templates, Archive')
          .setValue(this.plugin.settings.excludedFolders)
          .onChange(async (val) => {
            this.plugin.settings.excludedFolders = val;
            await this.plugin.saveSettings();
          })
      );

    row(pubCard, '📋', 'setAutoCopyName', 'setAutoCopyDesc')
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.autoCopyUrlOnPublish).onChange(async (val) => {
          this.plugin.settings.autoCopyUrlOnPublish = val;
          await this.plugin.saveSettings();
        })
      );

    row(pubCard, '🧰', 'setOpenHubRow', 'setOpenHubRowDesc').addButton((btn) =>
      btn.setButtonText(t('setOpenBtn')).onClick(() => {
        this.app.setting?.close?.();
        void openModalSafely(new PostMasterHubModal(this.app, this.plugin));
      })
    );

    const edCard = section('setSecEditor', '📝');
    row(edCard, '🎨', 'setRenderShortcodeName', 'setRenderShortcodeDesc')
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.enableShortcodeRender).onChange(async (val) => {
          this.plugin.settings.enableShortcodeRender = val;
          await this.plugin.saveSettings();
          this.app.workspace.updateOptions?.();
        })
      );

    row(edCard, '🖱️', 'setContextMenuName', 'setContextMenuDesc')
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.enableEditorContextMenu).onChange(async (val) => {
          this.plugin.settings.enableEditorContextMenu = val;
          await this.plugin.saveSettings();
        })
      );

    const genCard = section('setSecGeneral', '🎨');
    row(genCard, '🌍', 'setLangName', 'setLangDesc')
      .addDropdown((drop) =>
        drop
          .addOption('auto', t('setLangAuto'))
          .addOption('zh', '简体中文')
          .addOption('en', 'English')
          .setValue(this.plugin.settings.language || 'auto')
          .onChange(async (val) => {
            this.plugin.settings.language = val as LanguageSetting;
            await this.plugin.saveSettings();
            this.plugin.onLanguageChanged();
            this.display();
          })
      );

    row(genCard, '📌', 'setRibbonName', 'setRibbonDesc')
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.enableSidebarRibbon !== false).onChange(async (val) => {
          this.plugin.settings.enableSidebarRibbon = val;
          await this.plugin.saveSettings();
          this.plugin.refreshRibbonButton();
        })
      );

    this.renderAbout(containerEl);
  }

  private renderAbout(containerEl: HTMLElement): void {
    const { manifest } = this.plugin;
    const t = this.plugin.t.bind(this.plugin);
    const displayVer = String(manifest.version || '1.0.0').replace(/^(\d+\.\d+)\.0$/, '$1');
    const section = containerEl.createDiv({ cls: 'pm-settings-nav-section' });
    settingsHeading(section, t('setSecAbout'), '🏷️');
    const footer = section.createDiv({ cls: 'pm-settings-about-footer' });
    const header = footer.createDiv({ cls: 'pm-settings-about-header' });
    const title = header.createDiv({ cls: 'pm-settings-about-title' });
    title.createSpan({ text: this.plugin.locale === 'zh' ? t('hubTitle') : manifest.name });
    title.createSpan({ cls: 'pm-settings-about-sparkle', text: '✨', attr: { 'aria-hidden': 'true' } });
    header.createDiv({ cls: 'pm-settings-about-desc', text: t('aboutDesc') });

    const grid = footer.createDiv({ cls: 'pm-settings-about-grid' });
    const colon = this.plugin.locale === 'zh' ? '：' : ':';
    const addMeta = (label: TranslationKey, buildValue: (valueEl: HTMLElement) => void) => {
      const item = grid.createDiv({ cls: 'pm-settings-about-item' });
      item.createSpan({ cls: 'pm-settings-about-label', text: `${t(label)}${colon}` });
      const value = item.createSpan({ cls: 'pm-settings-about-value' });
      buildValue(value);
    };

    addMeta('aboutVersion', (el) => {
      el.createSpan({ text: `v${displayVer}` });
    });
    addMeta('aboutTemplate', (el) => {
      settingsLink(el, TEMPLATE_NAME, TEMPLATE_REPO_URL);
    });
    addMeta('aboutAuthor', (el) => {
      settingsLink(el, t('aboutAuthorName'), manifest.authorUrl || AUTHOR_GITHUB);
    });
    addMeta('aboutRepo', (el) => {
      settingsLink(el, 'GitHub', PLUGIN_REPO_URL);
    });
    addMeta('aboutLicense', (el) => {
      el.createSpan({ text: 'MIT' });
    });
    addMeta('aboutFeedback', (el) => {
      settingsLink(el, t('aboutChangelog'), `${PLUGIN_REPO_URL}/blob/main/CHANGELOG.md`);
      el.createSpan({ cls: 'pm-settings-about-sep', text: '/' });
      settingsLink(el, 'Issues', `${PLUGIN_REPO_URL}/issues`);
    });
  }
}
