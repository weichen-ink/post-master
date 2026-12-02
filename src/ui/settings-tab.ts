import {
  Notice, Platform, PluginSettingTab, Setting, SettingPage, setIcon,
  type App, type SettingDefinition, type SettingDefinitionGroup, type SettingDefinitionPage,
} from 'obsidian';
import type { TranslationKey } from '../i18n';
import type PostMasterPlugin from '../main';
import type { LanguageSetting } from '../types';
import { BatchSyncModal } from './batch-sync-modal';
import { PostMasterHubModal } from './hub-modal';
import { openModalSafely } from './navigation';
import { prependEmoji, settingsHeading, settingsLink, settingsSection } from './settings-layout';
import { SiteConfigPage } from './site-config-page';
import { renderTemplateUpdateSetting } from './template-update-setting';

const WEBSITE_PAGE_ID = 'website';
const GITHUB_PAGE_ID = 'github';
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
    this.containerEl.addClass('pm-settings');
  }

  hide(): void {
    this.websitePage?.dispose();
    this.websitePage = undefined;
  }

  showWebsiteSettings(): void {
    if (this.app.setting?.openPagePath) {
      this.app.setting.openPagePath(this.plugin.manifest.id, [WEBSITE_PAGE_ID]);
      return;
    }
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
    this.openWebsitePage(content);
    back.focus();
  }

  showGitHubSettings(): void {
    if (this.app.setting?.openPagePath) {
      this.app.setting.openPagePath(this.plugin.manifest.id, [GITHUB_PAGE_ID]);
      return;
    }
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
      containerEl.querySelector<HTMLButtonElement>('.pm-settings-gh-entry')?.focus();
    };
    settingsHeading(header, plugin.t('setSecGithub'), '🛰️');
    const content = page.createDiv({ cls: 'pm-settings-site-content' });
    this.renderGitHubPageContent(content);
    back.focus();
  }

  display(): void {
    if (typeof super.update === 'function') {
      super.display();
      return;
    }

    this.hide();
    const { containerEl } = this;
    containerEl.empty();
    for (const group of this.getSettingDefinitions()) {
      if (group.id === 'about') {
        this.renderAbout(containerEl, true);
        continue;
      }

      const [emoji, ...title] = (group.heading ?? '').split(' ');
      const section = settingsSection(containerEl, title.join(' '), emoji);
      group.items.forEach((item) => {
        const setting = new Setting(section).setName(item.name).setDesc(item.desc ?? '');
        if ('type' in item) {
          if (item.id === GITHUB_PAGE_ID) this.renderLegacyGitHubEntry(setting);
          else this.renderLegacyWebsiteEntry(setting);
        } else {
          item.render(setting);
        }
      });
    }

    this.refreshLocalSettings();
  }

  private renderLegacyGitHubEntry(setting: Setting): void {
    prependEmoji(setting.nameEl, '🛰️');
    const open = () => this.showGitHubSettings();
    this.bindLegacyNavigation(setting, open);
    setting.addButton((button) => {
      button.buttonEl.addClass('pm-settings-site-entry', 'pm-settings-gh-entry');
      button.buttonEl.setAttribute('aria-label', this.plugin.t('setSecGithub'));
      button.setIcon('chevron-right').onClick((event) => {
        event.stopPropagation();
        open();
      });
    });
  }

  private bindLegacyNavigation(setting: Setting, open: () => void): void {
    setting.settingEl.addClass('pm-settings-nav-item');
    setting.settingEl.setAttribute('role', 'button');
    setting.settingEl.setAttribute('tabindex', '0');
    setting.settingEl.onclick = open;
    setting.settingEl.onkeydown = (event) => {
      if (event.target !== setting.settingEl || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      open();
    };
  }

  private renderLegacyWebsiteEntry(setting: Setting): void {
    prependEmoji(setting.nameEl, '⚙️');
    const open = () => this.showWebsiteSettings();
    this.bindLegacyNavigation(setting, open);
    setting.addButton((button) => {
      button.buttonEl.addClass('pm-settings-site-entry');
      button.buttonEl.setAttribute('aria-label', this.plugin.t('siteCfgTitle'));
      button.setIcon('chevron-right').onClick((event) => {
        event.stopPropagation();
        open();
      });
    });
  }

  getSettingDefinitions(): SettingDefinitionGroup[] {
    const { plugin } = this;
    const t = plugin.t.bind(plugin);
    const group = (
      id: string, emoji: string, title: TranslationKey, items: SettingDefinitionGroup['items'],
    ): SettingDefinitionGroup => ({ type: 'group', id, heading: `${emoji} ${t(title)}`, items });
    const row = (
      emoji: string, title: TranslationKey, description: TranslationKey | undefined,
      render: SettingDefinition['render'],
    ): SettingDefinition => ({
      id: title,
      name: t(title),
      desc: description ? t(description).replace('{template}', TEMPLATE_NAME) : undefined,
      render: (setting) => {
        prependEmoji(setting.nameEl, emoji);
        render(setting);
      },
    });

    const website: SettingDefinitionPage = {
      type: 'page',
      id: WEBSITE_PAGE_ID,
      name: t('siteCfgTitle'),
      desc: t('setOpenSiteCfgRowDesc'),
      page: () => {
        const openPage = (containerEl: HTMLElement) => this.openWebsitePage(containerEl);
        const onHide = () => this.hide();
        return new class extends SettingPage {
          display(): void {
            this.containerEl.empty();
            openPage(this.containerEl.createDiv({ cls: 'pm-settings pm-settings-site-content' }));
          }

          hide(): void {
            onHide();
          }
        }();
      },
    };

    const hasGitHub = plugin.syncEngine.hasGitHubConfig();
    const ghDesc = hasGitHub
      ? `${plugin.settings.githubOwner.trim()}/${plugin.settings.githubRepo.trim()} · ${plugin.settings.githubBranch.trim() || 'main'}（${t(plugin.settings.repoVerified ? 'setGithubConnected' : 'setGithubNotVerified')}）`
      : t('setGithubUnconfigured');

    const githubPage: SettingDefinitionPage = {
      type: 'page',
      id: GITHUB_PAGE_ID,
      name: t('setSecGithub'),
      desc: ghDesc,
      page: () => {
        const renderGh = (containerEl: HTMLElement) => this.renderGitHubPageContent(containerEl);
        return new class extends SettingPage {
          display(): void {
            this.containerEl.empty();
            renderGh(this.containerEl.createDiv({ cls: 'pm-settings pm-settings-site-content' }));
          }
        }();
      },
    };

    const groups = [
      group('website', '🌐', 'setSecWebsite', [
        website,
        githubPage,
        row('🔄', 'templateUpdateTitle', undefined, (setting) => renderTemplateUpdateSetting(setting, plugin)),
      ]),
    ];

    if (__POST_MASTER_LOCAL_EXPORT__ && !Platform?.isMobile) {
      groups.push(group('local', '📤', 'setSecLocal', [
        row('📤', 'setEnableLocalName', 'setEnableLocalDesc', (setting) => {
          setting.addToggle((toggle) => toggle.setValue(plugin.settings.enableLocalExport).onChange(async (value) => {
            plugin.settings.enableLocalExport = value;
            this.refreshLocalSettings();
            await plugin.saveSettings();
          }));
        }),
        ...[
          row('📁', 'setLocalPathName', 'setLocalPathDesc', (setting) => {
            setting.addText((text) => text.setPlaceholder('/path/to/post-master-template')
              .setValue(plugin.settings.localTemplatePath).onChange(async (value) => {
                plugin.settings.localTemplatePath = value.trim();
                await plugin.saveSettings();
              }));
          }),
          row('🔄', 'setLocalSyncNowName', 'setLocalSyncNowDesc', (setting) => {
            setting.addButton((button) => button.setButtonText(t('setLocalSyncNowBtn')).onClick(() => {
              if (!plugin.settings.localTemplatePath.trim()) {
                new Notice(t('hubConnectHint'));
                return;
              }
              this.app.setting?.close?.();
              void openModalSafely(new BatchSyncModal(this.app, plugin, 'local'));
            }));
          }),
        ].map((item) => ({
          ...item,
          visible: () => plugin.settings.enableLocalExport,
          render: (setting: Setting) => {
            setting.settingEl.addClass('pm-settings-local-detail');
            item.render(setting);
          },
        })),
      ]));
    }

    groups.push(
      group('publishing', '📮', 'setSecPublishing', [
        row('📁', 'setExcludedName', 'setExcludedDesc', (setting) => {
          setting.addText((text) => text.setPlaceholder('Templates, Archive')
            .setValue(plugin.settings.excludedFolders).onChange(async (value) => {
              plugin.settings.excludedFolders = value;
              await plugin.saveSettings();
            }));
        }),
        row('📋', 'setAutoCopyName', 'setAutoCopyDesc', (setting) => {
          setting.addToggle((toggle) => toggle.setValue(plugin.settings.autoCopyUrlOnPublish).onChange(async (value) => {
            plugin.settings.autoCopyUrlOnPublish = value;
            await plugin.saveSettings();
          }));
        }),
        row('🧰', 'setOpenHubRow', 'setOpenHubRowDesc', (setting) => {
          setting.addButton((button) => button.setButtonText(t('setOpenBtn')).onClick(() => {
            this.app.setting?.close?.();
            void openModalSafely(new PostMasterHubModal(this.app, plugin));
          }));
        }),
      ]),
      group('editor', '📝', 'setSecEditor', [
        row('🎨', 'setRenderShortcodeName', 'setRenderShortcodeDesc', (setting) => {
          setting.addToggle((toggle) => toggle.setValue(plugin.settings.enableShortcodeRender).onChange(async (value) => {
            plugin.settings.enableShortcodeRender = value;
            await plugin.saveSettings();
            this.app.workspace.updateOptions?.();
          }));
        }),
        row('🖱️', 'setContextMenuName', 'setContextMenuDesc', (setting) => {
          setting.addToggle((toggle) => toggle.setValue(plugin.settings.enableEditorContextMenu).onChange(async (value) => {
            plugin.settings.enableEditorContextMenu = value;
            await plugin.saveSettings();
          }));
        }),
      ]),
      group('general', '🎨', 'setSecGeneral', [
        row('🌍', 'setLangName', 'setLangDesc', (setting) => {
          setting.addDropdown((dropdown) => dropdown
            .addOption('auto', t('setLangAuto'))
            .addOption('zh', '简体中文')
            .addOption('en', 'English')
            .setValue(plugin.settings.language || 'auto')
            .onChange(async (value) => {
              plugin.settings.language = value as LanguageSetting;
              await plugin.saveSettings();
              plugin.onLanguageChanged();
              if (this.update) this.update();
              else this.display();
            }));
        }),
        row('📌', 'setRibbonName', 'setRibbonDesc', (setting) => {
          setting.addToggle((toggle) => toggle.setValue(plugin.settings.enableSidebarRibbon !== false).onChange(async (value) => {
            plugin.settings.enableSidebarRibbon = value;
            await plugin.saveSettings();
            plugin.refreshRibbonButton();
          }));
        }),
      ]),
      group('about', '🏷️', 'setSecAbout', [{
        name: '',
        searchable: false,
        render: (setting) => {
          setting.settingEl.addClass('pm-settings-about-row');
          setting.infoEl.remove();
          this.renderAbout(setting.controlEl, false);
        },
      }]),
    );
    return groups;
  }

  private refreshLocalSettings(): void {
    if (this.refreshDomState) {
      this.refreshDomState();
      return;
    }
    for (const row of this.containerEl.querySelectorAll('.pm-settings-local-detail')) {
      row.classList.toggle('pm-hidden', !this.plugin.settings.enableLocalExport);
    }
  }

  private githubSettings(
    row: (emoji: string, title: TranslationKey, description: TranslationKey | undefined,
      render: SettingDefinition['render']) => SettingDefinition,
  ): SettingDefinition[] {
    const { plugin } = this;
    const { settings, syncEngine } = plugin;
    const t = plugin.t.bind(plugin);
    const refreshSummary = () => {
      if (!summary) return;
      const hasConfig = syncEngine.hasGitHubConfig();
      const { githubOwner, githubRepo, githubBranch, repoVerified } = settings;
      summary.descEl.setText(hasConfig
        ? `${githubOwner.trim()}/${githubRepo.trim()} · ${githubBranch.trim() || 'main'}`
        : t('setGithubUnconfigured'));
      badge?.setText(t(repoVerified ? 'setGithubConnected' : 'setGithubNotVerified'));
      if (badge) {
        badge.className = `pm-settings-gh-badge ${repoVerified ? 'is-ok' : 'is-warn'}${hasConfig ? '' : ' pm-hidden'}`;
      }
    };
    let summary: Setting | undefined;
    let badge: HTMLElement | undefined;

    const saveConnection = async () => {
      settings.repoVerified = false;
      await plugin.saveSettings();
      refreshSummary();
    };

    const items = [
      {
        ...row('🛰️', 'setSecGithub', undefined, (setting) => {
          summary = setting;
          badge = setting.controlEl.createSpan();
          refreshSummary();
        }),
        searchable: false,
      },
      row('👤', 'setOwnerName', 'setOwnerDesc', (setting) => {
        setting.addText((text) => text.setPlaceholder('your-username').setValue(settings.githubOwner).onChange(async (value) => {
          settings.githubOwner = value.trim();
          await saveConnection();
        }));
      }),
      row('📦', 'setRepoName', 'setRepoDesc', (setting) => {
        const [beforeTemplate, afterTemplate] = t('setRepoDesc').split('{template}');
        setting.descEl.empty();
        setting.descEl.createSpan({ text: beforeTemplate });
        settingsLink(setting.descEl, TEMPLATE_NAME, AUTHOR_GITHUB);
        setting.descEl.createSpan({ text: afterTemplate });
        setting.addText((text) => text.setPlaceholder('my-digital-garden').setValue(settings.githubRepo).onChange(async (value) => {
          settings.githubRepo = value.trim();
          await saveConnection();
        }));
      }),
      row('🌿', 'setBranchName', 'setBranchDesc', (setting) => {
        setting.addText((text) => text.setPlaceholder('main').setValue(settings.githubBranch).onChange(async (value) => {
          settings.githubBranch = value.trim() || 'main';
          await saveConnection();
        }));
      }),
      row('🔑', 'setTokenName', 'setTokenDesc', (setting) => {
        setting.descEl.createSpan({ text: ' ' });
        settingsLink(setting.descEl, t('setTokenLink'), GITHUB_TOKEN_SETTINGS);
        if (!syncEngine.tokenManager.supportsSecretStorage()) {
          setting.descEl.createDiv({ cls: 'pm-settings-hint is-warn', text: t('setTokenLegacyWarn') });
        }
        setting.addText((text) => {
          text.inputEl.type = 'password';
          text.inputEl.autocomplete = 'off';
          text.setPlaceholder('github_pat_...').setValue(syncEngine.tokenManager.getToken()).onChange(async (value) => {
            if (!syncEngine.tokenManager.setToken(value)) {
              text.setValue(syncEngine.tokenManager.getToken());
              new Notice(t('tokenSaveFailed'));
              return;
            }
            await saveConnection();
          });
        });
      }),
      row('🔌', 'setTestConnName', 'setTestConnDesc', (setting) => {
        const feedback = setting.descEl.createDiv({ cls: 'pm-settings-conn-status pm-hidden', attr: { role: 'status' } });
        setting.addButton((button) => button.setButtonText(t('setTestConnBtn')).setCta().onClick(async () => {
          button.setDisabled(true);
          feedback.className = 'pm-settings-conn-status';
          feedback.setText(t('statusConnecting'));

          try {
            const result = await syncEngine.verifyGitHubConnection();
            const repo = `${settings.githubOwner}/${settings.githubRepo}`;
            settings.repoVerified = Boolean(result.ok && result.canPush);
            await plugin.saveSettings();
            refreshSummary();
            if (settings.repoVerified) {
              feedback.addClass('is-ok');
              const message = t('setTestConnOk', { repo, branch: settings.githubBranch || 'main' });
              feedback.setText(message);
              new Notice(message);
            } else if (result.ok) {
              feedback.addClass('is-warn');
              feedback.setText(t('setTestConnReadOnly', { repo }));
            } else {
              feedback.addClass('is-err');
              feedback.setText(t('setTestConnFail', { err: result.error || t('unknownError') }));
            }
          } finally {
            button.setDisabled(false);
          }
        }));
      }),
    ];
    return items;
  }

  private renderGitHubPageContent(containerEl: HTMLElement): void {
    const { plugin } = this;
    const t = plugin.t.bind(plugin);
    const row = (
      emoji: string,
      title: TranslationKey,
      description: TranslationKey | undefined,
      render: SettingDefinition['render']
    ): SettingDefinition => ({
      id: title,
      name: t(title),
      desc: description ? t(description).replace('{template}', TEMPLATE_NAME) : undefined,
      render: (setting) => {
        prependEmoji(setting.nameEl, emoji);
        render(setting);
      },
    });
    const section = containerEl.createDiv({ cls: 'pm-settings-section' });
    for (const item of this.githubSettings(row)) {
      const setting = new Setting(section).setName(item.name).setDesc(item.desc ?? '');
      item.render(setting);
    }
  }

  private openWebsitePage(containerEl: HTMLElement): void {
    this.hide();
    this.websitePage = new SiteConfigPage(containerEl, this.plugin);
    this.websitePage.open();
  }

  private renderAbout(containerEl: HTMLElement, showHeading: boolean): void {
    const { manifest } = this.plugin;
    const t = this.plugin.t.bind(this.plugin);
    const displayVer = manifest.version || '1.0.0';
    const section = containerEl.createDiv({ cls: 'pm-settings-nav-section' });
    if (showHeading) settingsHeading(section, t('setSecAbout'), '🏷️');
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
