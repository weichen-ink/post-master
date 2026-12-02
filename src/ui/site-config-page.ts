import { Notice, TFile, setIcon } from 'obsidian';
import {
  diffSiteConfigs,
  mergeSiteConfigDraft,
  normalizeSiteConfig,
  type SiteConfigDiffField,
} from '../core/site-config';
import type { SiteAsset } from '../core/publish-file';
import { isEmojiFavicon } from '../core/favicon';
import { attachVaultImageAutocomplete } from './image-input';
import type { TranslationKey } from '../i18n';
import type PostMasterPlugin from '../main';
import type { SiteConfigData, SiteConfigDraft } from '../types';
import { settingRow, settingsSection } from './settings-layout';
import { createSocialIconPicker } from './social-icon-picker';

const DIFF_FIELD_LABELS: Record<SiteConfigDiffField, TranslationKey> = {
  title: 'siteCfgSiteTitle',
  siteUrl: 'siteCfgSiteUrl',
  'branding.logo': 'siteCfgSiteLogo',
  'branding.favicon': 'siteCfgFavicon',
  'branding.ogImage': 'siteCfgOgImage',
  language: 'siteCfgLanguage',
  description: 'siteCfgDescription',
  author: 'siteCfgAuthor',
  'content.heroPost': 'siteCfgHeroPost',
  'content.homeDefaultView': 'siteCfgHomeView',
  'navigation.header': 'siteCfgSecNav',
  social: 'siteCfgSecSocial',
  entries: 'siteCfgSecEntries',
  'integrations.comments': 'siteCfgSecComments',
  'integrations.analytics': 'siteCfgSecAnalytics',
  watermark: 'siteCfgSecWatermark',
  urlReplacements: 'siteCfgSecUrlReplace',
  footer: 'siteCfgSecFooter',
};

type ToolbarTone = 'neutral' | 'synced' | 'dirty' | 'error';

export class SiteConfigPage {
  private draft!: SiteConfigDraft;
  private target: ReturnType<PostMasterPlugin['syncEngine']['getSiteConfigTarget']> = null;
  private isClosed = false;
  private busy = false;
  private syncing = false;
  private adoptedUnconfigured = false;
  private hadSavedDraft = false;

  private remoteConfig: SiteConfigData | null = null;
  private remoteSha: string | null | undefined = undefined;
  private remoteLoaded = false;
  private remoteMissing = false;
  private remoteInvalidRoot = false;
  private remoteRepaired = false;
  private customNotice: { tone: ToolbarTone; text: string } | null = null;
  private draftSaveTimer: number | null = null;

  private toolbarEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private chipsEl: HTMLElement | null = null;
  private recheckBtn: HTMLButtonElement | null = null;
  private secondaryBtn: HTMLButtonElement | null = null;
  private primaryBtn: HTMLButtonElement | null = null;
  private uploadBtn: HTMLButtonElement | null = null;
  private buildBtn: HTMLButtonElement | null = null;
  private fieldsEl: HTMLFieldSetElement | null = null;

  constructor(
    private readonly contentEl: HTMLElement,
    private readonly plugin: PostMasterPlugin
  ) {}

  open(): void {
    this.isClosed = false;
    this.target = this.plugin.syncEngine.getSiteConfigTarget();
    const drafts = this.plugin.settings.siteConfigDrafts;
    const targetDraft = drafts?.[this.target?.key ?? 'unconfigured'];
    const allSaved = drafts ? Object.values(drafts).filter((entry) => Boolean(entry?.config)) : [];
    const latestOtherDraft = allSaved.length > 0 ? allSaved[allSaved.length - 1] : undefined;
    const saved = targetDraft ?? drafts?.unconfigured ?? latestOtherDraft;
    this.hadSavedDraft = Boolean(saved);
    this.adoptedUnconfigured = Boolean(this.target && !targetDraft && drafts?.unconfigured);
    const baseline = normalizeSiteConfig(saved?.baseline).config;
    this.draft = {
      baseline,
      config: normalizeSiteConfig(saved?.config, baseline).config,
      hasBaseline: saved?.hasBaseline === true,
    };

    this.remoteConfig = null;
    this.remoteSha = undefined;
    this.remoteLoaded = false;
    this.remoteMissing = false;
    this.remoteInvalidRoot = false;
    this.remoteRepaired = false;
    this.customNotice = null;
    this.syncing = Boolean(this.target);

    this.renderEditor();
    if (this.target) void this.syncWithRemote(true);
  }

  dispose(): void {
    if (this.draftSaveTimer) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
      void this.saveDraft();
    }
    this.isClosed = true;
    this.contentEl.empty();
  }

  private async saveDraft(): Promise<void> {
    if (this.draftSaveTimer) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    const key = this.target?.key ?? 'unconfigured';
    const drafts = { ...this.plugin.settings.siteConfigDrafts };
    delete drafts[key];
    drafts[key] = JSON.parse(JSON.stringify(this.draft)) as SiteConfigDraft;
    if (this.adoptedUnconfigured) delete drafts.unconfigured;
    this.plugin.settings.siteConfigDrafts = drafts;
    await this.plugin.saveSettings();
  }

  private onLocalChange(): void {
    this.customNotice = null;
    if (this.draftSaveTimer) window.clearTimeout(this.draftSaveTimer);
    this.draftSaveTimer = window.setTimeout(() => {
      this.draftSaveTimer = null;
      void this.saveDraft().catch(() => {});
    }, 400);
    this.updateToolbar();
  }

  private getDiffFields(): SiteConfigDiffField[] {
    if (!this.remoteConfig) return [];
    return diffSiteConfigs(this.draft.config, this.remoteConfig);
  }

  private formatDiffLabels(fields: SiteConfigDiffField[]): string {
    const sep = this.plugin.locale === 'zh' ? '、' : ', ';
    return fields.map((f) => this.plugin.t(DIFF_FIELD_LABELS[f])).join(sep);
  }

  private updateToolbar(): void {
    if (!this.toolbarEl || !this.statusEl || !this.chipsEl) return;
    const t = this.plugin.t.bind(this.plugin);
    const diffs = this.getDiffFields();

    let tone: ToolbarTone = 'neutral';
    let statusText = '';
    let showChips = false;

    if (this.busy) {
      tone = 'neutral';
      statusText = this.customNotice?.text || t('siteCfgSaving');
    } else if (this.syncing) {
      tone = 'neutral';
      statusText = t('siteCfgSyncing');
    } else if (this.customNotice) {
      tone = this.customNotice.tone;
      statusText = this.customNotice.text;
    } else if (!this.target) {
      tone = 'neutral';
      statusText = t('siteCfgNoTarget');
    } else if (this.remoteInvalidRoot) {
      tone = 'error';
      statusText = t('siteCfgDamaged');
    } else if (this.remoteMissing) {
      tone = 'dirty';
      statusText = t('siteCfgMissing');
    } else if (this.remoteLoaded && this.remoteConfig) {
      if (diffs.length > 0) {
        tone = 'dirty';
        statusText = t('siteCfgDiffSummary', { count: String(diffs.length) });
        showChips = true;
      } else {
        tone = 'synced';
        statusText = this.remoteRepaired ? t('siteCfgDamaged') : t('siteCfgSynced');
      }
    } else {
      tone = 'neutral';
      statusText = t('siteCfgLocalDraft');
    }

    this.toolbarEl.removeClass('is-synced', 'is-dirty', 'is-error');
    if (tone !== 'neutral') this.toolbarEl.addClass(`is-${tone}`);
    this.statusEl.textContent = statusText;

    this.chipsEl.empty();
    if (showChips) {
      this.chipsEl.removeClass('pm-hidden');
      for (const field of diffs) {
        this.chipsEl.createSpan({
          cls: 'pm-site-cfg-diff-chip',
          text: t(DIFF_FIELD_LABELS[field]),
        });
      }
    } else {
      this.chipsEl.addClass('pm-hidden');
    }

    if (this.fieldsEl) this.fieldsEl.disabled = this.busy;

    if (this.recheckBtn) {
      this.recheckBtn.disabled = this.busy || this.syncing;
    }

    if (this.secondaryBtn) {
      this.secondaryBtn.textContent = t('siteCfgRevertRemote');
      this.secondaryBtn.classList.toggle('pm-hidden', diffs.length === 0);
      this.secondaryBtn.disabled = this.busy || this.syncing;
    }

    if (this.primaryBtn) {
      if (this.target) {
        const upToDate =
          this.remoteLoaded &&
          !this.remoteMissing &&
          !this.remoteInvalidRoot &&
          !this.remoteRepaired &&
          diffs.length === 0;
        this.primaryBtn.disabled = this.busy || this.syncing || upToDate;
      } else {
        this.primaryBtn.disabled = this.busy;
      }
    }
    if (this.uploadBtn) this.uploadBtn.disabled = this.primaryBtn?.disabled ?? true;
    if (this.buildBtn) this.buildBtn.disabled = this.busy || this.syncing;
  }

  private async syncWithRemote(autoOnOpen = false): Promise<void> {
    if (!this.target) return;
    const { mode, key } = this.target;

    this.syncing = true;
    this.customNotice = null;
    this.updateToolbar();

    try {
      const current = await this.plugin.syncEngine.readSiteConfig(mode, this.draft.baseline);
      if (this.isClosed || (autoOnOpen && this.busy)) return;
      if (this.plugin.syncEngine.getSiteConfigTarget()?.key !== key) {
        this.syncing = false;
        this.customNotice = { tone: 'error', text: this.plugin.t('siteCfgTargetChanged') };
        this.updateToolbar();
        return;
      }

      this.remoteSha = current.sha;
      this.remoteMissing = current.sha === null;
      this.remoteInvalidRoot = current.invalidRoot;
      this.remoteRepaired = current.repaired;
      this.remoteLoaded = true;

      if (current.invalidRoot || current.sha === null) {
        this.remoteConfig = null;
        this.syncing = false;
        this.updateToolbar();
        return;
      }

      this.remoteConfig = normalizeSiteConfig(current.config).config;
      const diffs = diffSiteConfigs(this.draft.config, this.remoteConfig);

      // Never auto-overwrite local settings (including initial defaults or settings
      // carried over from another repository). Only compare and display diffs; pulling
      // remote values requires an explicit user click + confirmation.
      if (autoOnOpen) {
        this.syncing = false;
        this.updateToolbar();
        return;
      }

      // Manual action: "还原为远程配置" or "重新校对"
      if (diffs.length > 0) {
        const fields = this.formatDiffLabels(diffs);
        const message = this.plugin.t('siteCfgConfirmRevert', {
          count: String(diffs.length),
          fields,
        });
        if (!this.confirmText(message)) {
          this.syncing = false;
          this.updateToolbar();
          return;
        }
      }

      this.draft = {
        config: normalizeSiteConfig(current.config).config,
        baseline: normalizeSiteConfig(current.config).config,
        hasBaseline: true,
      };
      this.hadSavedDraft = true;
      await this.saveDraft();
      if (this.isClosed) return;
      this.syncing = false;
      this.renderEditor();
    } catch (error) {
      if (this.isClosed || (autoOnOpen && this.busy)) return;
      this.syncing = false;
      const detail = error instanceof Error ? error.message : String(error);
      this.customNotice = {
        tone: 'error',
        text: [this.plugin.t('siteCfgReadError'), detail].filter(Boolean).join(' '),
      };
      this.updateToolbar();
    }
  }

  private confirm(key: TranslationKey, detail = ''): boolean {
    const message = [this.plugin.t(key), detail].filter(Boolean).join(' ');
    return this.confirmText(message);
  }

  private confirmText(message: string): boolean {
    return this.contentEl.ownerDocument.defaultView?.confirm(message) === true;
  }

  private async resolveLocalAssetValue(
    rawValue: string,
    kind: 'logo' | 'favicon' | 'og-image' | 'watermark-light' | 'watermark-dark',
    assets: SiteAsset[]
  ): Promise<string> {
    const trimmed = (rawValue || '').trim();
    if (
      !trimmed ||
      (kind === 'favicon' && isEmojiFavicon(trimmed)) ||
      /^https?:\/\//i.test(trimmed) ||
      /^\/?src\/assets\//i.test(trimmed) ||
      /^\/images\//i.test(trimmed)
    ) {
      return trimmed;
    }
    const clean = trimmed
      .replace(/^!?\[\[/, '')
      .replace(/\]\]$/, '')
      .split('|')[0]
      .trim();
    if (!clean) return trimmed;
    const vault = this.plugin.app.vault;
    const byPath = vault.getAbstractFileByPath(clean);
    let file: TFile | null = byPath instanceof TFile ? byPath : null;
    if (!file) {
      file = this.plugin.app.metadataCache.getFirstLinkpathDest(clean, '');
    }
    if (!file) {
      const lower = clean.toLowerCase();
      file =
        vault
          .getFiles()
          .find((f) => f.name.toLowerCase() === lower || f.path.toLowerCase() === lower) ?? null;
    }
    if (!file) throw new Error('Website image not found in this vault: ' + clean);
    const buf = await vault.readBinary(file);
    const asset = this.plugin.syncEngine.prepareSiteAsset(kind, new Uint8Array(buf), file.extension);
    assets.push(asset);
    return '/' + asset.path;
  }

  private async publish(deferBuild = false): Promise<void> {
    await this.saveDraft();
    if (!this.target || this.isClosed) return;
    const { mode, key } = this.target;
    const engine = this.plugin.syncEngine;
    if (engine.getSiteConfigTarget()?.key !== key) {
      this.customNotice = { tone: 'error', text: this.plugin.t('siteCfgTargetChanged') };
      this.updateToolbar();
      return;
    }

    const current = await engine.readSiteConfig(mode, this.draft.baseline);
    if (this.isClosed) return;

    const remoteUnchangedSinceLoad =
      this.remoteLoaded &&
      this.remoteSha !== undefined &&
      current.sha === this.remoteSha &&
      !current.invalidRoot &&
      current.sha !== null;

    const baseForMerge = this.remoteConfig ?? this.draft.baseline;
    const checkConflicts =
      !remoteUnchangedSinceLoad &&
      this.draft.hasBaseline &&
      !current.invalidRoot &&
      current.sha !== null;

    const { config, conflicts } = mergeSiteConfigDraft(
      baseForMerge,
      this.draft.config,
      current.config,
      checkConflicts
    );

    if (conflicts.length) {
      this.remoteConfig = normalizeSiteConfig(current.config).config;
      this.remoteSha = current.sha;
      this.remoteLoaded = true;
      this.customNotice = {
        tone: 'error',
        text: `${this.plugin.t('siteCfgConflict')} ${conflicts.join(', ')}`,
      };
      this.updateToolbar();
      return;
    }

    if (current.repaired && !this.confirm('siteCfgRepairConfirm')) {
      this.remoteRepaired = true;
      this.updateToolbar();
      return;
    }

    const assets: SiteAsset[] = [];
    const publishConfig: SiteConfigData = {
      ...config,
      branding: { ...config.branding },
      ...(config.watermark ? { watermark: { ...config.watermark } } : {}),
    };
    if (config.branding.logo !== current.config.branding.logo) {
      publishConfig.branding.logo = await this.resolveLocalAssetValue(config.branding.logo, 'logo', assets);
    }
    if (config.branding.favicon !== current.config.branding.favicon) {
      publishConfig.branding.favicon = await this.resolveLocalAssetValue(config.branding.favicon ?? '', 'favicon', assets);
    }
    if ((config.branding.ogImage ?? '') !== (current.config.branding.ogImage ?? '')) {
      publishConfig.branding.ogImage = await this.resolveLocalAssetValue(config.branding.ogImage ?? '', 'og-image', assets);
    }
    if (publishConfig.watermark && config.watermark) {
      if (config.watermark.image !== current.config.watermark?.image) {
        publishConfig.watermark.image = await this.resolveLocalAssetValue(config.watermark.image ?? '', 'watermark-light', assets);
      }
      if (config.watermark.imageDark !== current.config.watermark?.imageDark) {
        publishConfig.watermark.imageDark = await this.resolveLocalAssetValue(config.watermark.imageDark ?? '', 'watermark-dark', assets);
      }
    }
    if (this.isClosed) return;

    await engine.writeSiteConfig(publishConfig, mode, current.sha, key, assets, deferBuild);
    const syncedSnapshot = normalizeSiteConfig(publishConfig).config;
    this.draft = {
      config: syncedSnapshot,
      baseline: normalizeSiteConfig(publishConfig).config,
      hasBaseline: true,
    };
    this.hadSavedDraft = true;
    this.remoteConfig = normalizeSiteConfig(publishConfig).config;
    this.remoteSha = undefined;
    this.remoteLoaded = true;
    this.remoteMissing = false;
    this.remoteInvalidRoot = false;
    this.remoteRepaired = false;

    await this.saveDraft();
    if (this.isClosed) return;
    const statusKey: TranslationKey = mode === 'local'
      ? 'siteCfgSavedLocal'
      : deferBuild ? 'siteCfgUploaded' : 'siteCfgSaved';
    this.customNotice = { tone: 'synced', text: this.plugin.t(statusKey) };
    this.renderEditor();
    new Notice(this.plugin.t(statusKey));
  }

  private renderEditor(): void {
    const { contentEl } = this;
    contentEl.empty();
    const t = this.plugin.t.bind(this.plugin);
    const cfg = this.draft.config;

    const toolbar = contentEl.createDiv({ cls: 'pm-settings-site-toolbar' });
    this.toolbarEl = toolbar;
    const feedback = toolbar.createDiv({ cls: 'pm-settings-site-feedback' });
    if (this.target) {
      const targetKey: TranslationKey = this.target.mode === 'github' ? 'siteCfgTarget' : 'siteCfgTargetLocal';
      feedback.createDiv({
        cls: 'pm-settings-site-target',
        text: t(targetKey, { target: this.target.label }),
      });
    }
    this.statusEl = feedback.createDiv({
      cls: 'pm-site-cfg-status',
      attr: { role: 'status' },
    });
    this.chipsEl = feedback.createDiv({ cls: 'pm-site-cfg-diff-chips' });

    const btnRow = toolbar.createDiv({ cls: 'pm-site-cfg-actions' });
    const scrollWrap = contentEl.createEl('fieldset', { cls: 'pm-site-cfg-fields' });
    this.fieldsEl = scrollWrap;

    const section = (key: TranslationKey, emoji: string) => settingsSection(scrollWrap, t(key), emoji);
    const createListAddRow = (parent: HTMLElement, key: TranslationKey, onClick: () => void) => {
      const btn = parent.createEl('button', {
        cls: 'pm-settings-list-add-row',
        attr: { type: 'button' },
      });
      const iconEl = btn.createSpan({ cls: 'pm-settings-list-add-icon' });
      setIcon(iconEl, 'plus');
      btn.createSpan({ text: t(key) });
      btn.onclick = onClick;
      return btn;
    };
    const createDeleteIconBtn = (parent: HTMLElement, onClick: () => void) => {
      const btn = parent.createEl('button', {
        cls: 'pm-icon-del-btn',
        attr: {
          type: 'button',
          'aria-label': t('siteCfgRemoveItem'),
          title: t('siteCfgRemoveItem'),
        },
      });
      setIcon(btn, 'x');
      btn.onclick = onClick;
      return btn;
    };
    const createLinkRowActions = <T>(
      rowEl: HTMLElement,
      listEl: HTMLElement,
      items: T[],
      index: number,
      renderRows: () => void
    ) => {
      const actions = rowEl.createDiv({ cls: 'pm-link-row-actions' });
      for (const [offset, icon, key] of [
        [-1, 'arrow-up', 'insMoveUpTip'],
        [1, 'arrow-down', 'insMoveDownTip'],
      ] as const) {
        const label = t(key);
        const button = actions.createEl('button', {
          cls: 'pm-link-move-btn',
          attr: { type: 'button', 'aria-label': label, title: label },
        });
        setIcon(button, icon);
        const nextIndex = index + offset;
        button.disabled = nextIndex < 0 || nextIndex >= items.length;
        button.onclick = () => {
          if (button.disabled) return;
          [items[index], items[nextIndex]] = [items[nextIndex], items[index]];
          renderRows();
          this.onLocalChange();

          const moveButtons = listEl.children[nextIndex].querySelectorAll<HTMLButtonElement>('.pm-link-move-btn');
          const focused = moveButtons[offset === -1 ? 0 : 1];
          (focused.disabled ? moveButtons[offset === -1 ? 1 : 0] : focused).focus();
        };
      }
      createDeleteIconBtn(actions, () => {
        items.splice(index, 1);
        renderRows();
        this.onLocalChange();
      });
    };
    const row = (parent: HTMLElement, emoji: string, name: TranslationKey, description?: TranslationKey) =>
      settingRow(parent, emoji, t(name), description ? t(description) : undefined);

    const createField = (
      parent: HTMLElement,
      emoji: string,
      key: TranslationKey,
      value: string,
      onChange: (value: string) => void,
      placeholder = '',
      description?: TranslationKey
    ) =>
      row(parent, emoji, key, description).addText((input) => {
        input.inputEl.setAttribute('aria-label', t(key));
        input.setValue(value).setPlaceholder(placeholder).onChange(onChange);
      });

    const createAssetField = (
      parent: HTMLElement,
      emoji: string,
      key: TranslationKey,
      description: TranslationKey,
      value: string,
      placeholder: string,
      onChange: (next: string) => void
    ) => {
      const setting = row(parent, emoji, key, description).addText((input) => {
        input.inputEl.setAttribute('aria-label', t(key));
        input.setValue(value).setPlaceholder(placeholder).onChange(onChange);
        attachVaultImageAutocomplete(this.plugin.app, input.inputEl, {
          formatValue: (file) => file.path,
          onChange,
        });
      });
      return setting;
    };

    // 1. General / Basic Info
    const basicBox = section('siteCfgSecBasic', '🪪');
    createField(basicBox, '🏷️', 'siteCfgSiteTitle', cfg.title, (v) => {
      cfg.title = v.trim();
      this.onLocalChange();
    });
    createField(basicBox, '🔗', 'siteCfgSiteUrl', cfg.siteUrl, (v) => {
      cfg.siteUrl = v.trim();
      this.onLocalChange();
    }, 'https://blog.example.com');
    createAssetField(
      basicBox,
      '🖼️',
      'siteCfgSiteLogo',
      'siteCfgSiteLogoDesc',
      cfg.branding.logo ?? '',
      t('insImagePlaceholder'),
      (v) => {
        cfg.branding.logo = v.trim();
        this.onLocalChange();
      }
    );
    createAssetField(
      basicBox,
      '⭐',
      'siteCfgFavicon',
      'siteCfgFaviconDesc',
      cfg.branding.favicon ?? '',
      t('insFaviconPlaceholder'),
      (v) => {
        cfg.branding.favicon = v.trim();
        this.onLocalChange();
      }
    );
    createAssetField(
      basicBox,
      '🃏',
      'siteCfgOgImage',
      'siteCfgOgImageDesc',
      cfg.branding.ogImage ?? '',
      t('insImagePlaceholder'),
      (v) => {
        cfg.branding.ogImage = v.trim();
        this.onLocalChange();
      }
    );
    row(basicBox, '🌍', 'siteCfgLanguage', 'siteCfgLanguageHint').addDropdown((select) =>
      select
        .addOption('zh', '简体中文')
        .addOption('en', 'English')
        .setValue(cfg.language ?? 'zh')
        .onChange((value) => {
          cfg.language = value === 'en' ? 'en' : 'zh';
          this.onLocalChange();
        })
    );
    createField(basicBox, '📝', 'siteCfgDescription', cfg.description, (v) => {
      cfg.description = v;
      this.onLocalChange();
    });
    createField(basicBox, '✍️', 'siteCfgAuthor', cfg.author, (v) => {
      cfg.author = v.trim();
      this.onLocalChange();
    });

    // 2. Home Page
    const home = section('siteCfgSecHome', '🏠');
    createField(
      home,
      '📄',
      'siteCfgHeroPost',
      cfg.content.heroPost,
      (v) => {
        cfg.content.heroPost = v.trim();
        this.onLocalChange();
      },
      '首页.md'
    );
    row(home, '📑', 'siteCfgHomeView').addDropdown((select) =>
      select
        .addOption('latest', t('siteCfgViewLatest'))
        .addOption('recommended', t('siteCfgViewRecommended'))
        .addOption('hot', t('siteCfgViewHot'))
        .setValue(cfg.content.homeDefaultView)
        .onChange((value) => {
          cfg.content.homeDefaultView = value as SiteConfigData['content']['homeDefaultView'];
          this.onLocalChange();
        })
    );

    // 3. Header Navigation
    const navBox = section('siteCfgSecNav', '🧭');
    const navListEl = navBox.createDiv({ cls: 'pm-dynamic-list pm-settings-dynamic-list' });

    const renderNavRows = () => {
      navListEl.empty();
      cfg.navigation.header.forEach((item, idx) => {
        const itemRow = navListEl.createDiv({ cls: 'pm-inline-grid-row' });
        const labelInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: item.label,
          placeholder: t('siteCfgNavLabelPlaceholder'),
          attr: { 'aria-label': t('siteCfgNavLabelPlaceholder') },
        });
        labelInput.oninput = () => {
          item.label = labelInput.value;
          this.onLocalChange();
        };

        const hrefInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: item.href,
          placeholder: t('siteCfgNavHrefPlaceholder'),
          attr: { 'aria-label': t('siteCfgNavHrefPlaceholder') },
        });
        hrefInput.oninput = () => {
          item.href = hrefInput.value;
          this.onLocalChange();
        };

        createDeleteIconBtn(itemRow, () => {
          cfg.navigation.header.splice(idx, 1);
          renderNavRows();
          this.onLocalChange();
        });
      });
    };
    renderNavRows();
    createListAddRow(navBox, 'siteCfgNavAdd', () => {
      cfg.navigation.header.push({ label: '', href: '' });
      renderNavRows();
      this.onLocalChange();
    });

    // 4. Social Links
    const socialBox = section('siteCfgSecSocial', '🔗');
    socialBox.addClass('pm-social-links-section');
    const socialListEl = socialBox.createDiv({ cls: 'pm-dynamic-list pm-settings-dynamic-list' });

    const renderSocialRows = () => {
      socialListEl.empty();
      cfg.social.forEach((s, idx) => {
        const itemRow = socialListEl.createDiv({ cls: 'pm-inline-grid-row is-three' });
        createSocialIconPicker(itemRow, s.id, this.plugin.locale, t('siteCfgSocialIcon'), (id) => {
          s.id = id;
          this.onLocalChange();
        });

        const nameInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: s.name,
          placeholder: t('siteCfgSocialNamePlaceholder'),
          attr: { 'aria-label': t('siteCfgSocialNamePlaceholder') },
        });
        nameInput.oninput = () => {
          s.name = nameInput.value;
          this.onLocalChange();
        };

        const hrefInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: s.href,
          placeholder: t('siteCfgSocialHrefPlaceholder'),
          attr: { 'aria-label': t('siteCfgSocialHrefPlaceholder') },
        });
        hrefInput.oninput = () => {
          s.href = hrefInput.value.trim();
          this.onLocalChange();
        };

        createLinkRowActions(itemRow, socialListEl, cfg.social, idx, renderSocialRows);
      });
    };
    renderSocialRows();
    createListAddRow(socialBox, 'siteCfgSocialAdd', () => {
      cfg.social.push({ id: '', name: '', href: '' });
      renderSocialRows();
      this.onLocalChange();
    });

    // 5. Featured Entries
    const entryBox = section('siteCfgSecEntries', '✨');
    entryBox.addClass('pm-featured-card-section');
    const entryListEl = entryBox.createDiv({ cls: 'pm-settings-dynamic-list pm-featured-card-grid' });

    const renderEntryRows = () => {
      entryListEl.empty();
      cfg.entries.forEach((en, idx) => {
        const cardWrap = entryListEl.createDiv({ cls: 'pm-featured-card' });
        const top = cardWrap.createDiv({ cls: 'pm-featured-card-header' });
        const tagInput = top.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: en.label,
          placeholder: t('siteCfgEntryTagPlaceholder'),
          attr: { 'aria-label': t('siteCfgEntryTagPlaceholder') },
        });
        tagInput.oninput = () => {
          en.label = tagInput.value;
          this.onLocalChange();
        };

        createLinkRowActions(top, entryListEl, cfg.entries, idx, renderEntryRows);

        const titleInput = cardWrap.createEl('input', {
          type: 'text',
          cls: 'pm-form-input pm-featured-card-title',
          value: en.title,
          placeholder: t('siteCfgEntryTitlePlaceholder'),
          attr: { 'aria-label': t('siteCfgEntryTitlePlaceholder') },
        });
        titleInput.oninput = () => {
          en.title = titleInput.value;
          this.onLocalChange();
        };

        const descInput = cardWrap.createEl('textarea', {
          cls: 'pm-form-input pm-featured-card-description',
          value: en.description,
          placeholder: t('siteCfgEntryDescPlaceholder'),
          attr: { 'aria-label': t('siteCfgEntryDescPlaceholder'), rows: '3' },
        });
        descInput.oninput = () => {
          en.description = descInput.value;
          this.onLocalChange();
        };

        const hrefInput = cardWrap.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: en.href,
          placeholder: t('siteCfgEntryHrefPlaceholder'),
          attr: { 'aria-label': t('siteCfgEntryHrefPlaceholder') },
        });
        hrefInput.oninput = () => {
          en.href = hrefInput.value.trim();
          this.onLocalChange();
        };
      });
    };
    renderEntryRows();
    createListAddRow(entryBox, 'siteCfgEntryAdd', () => {
      cfg.entries.push({ label: '', title: '', description: '', href: '' });
      renderEntryRows();
      this.onLocalChange();
    });

    // 7. Comments
    const commentsBox = section('siteCfgSecComments', '💬');
    const comments = cfg.integrations.comments;
    let artalkDetailsEl: HTMLElement | null = null;
    const syncCommentsGroup = () => {
      const showArtalk = comments.enabled && (comments.provider || 'artalk') === 'artalk';
      if (artalkDetailsEl) {
        if (showArtalk) artalkDetailsEl.removeClass('pm-hidden');
        else artalkDetailsEl.addClass('pm-hidden');
      }
    };

    const currentProvider = comments.enabled ? (comments.provider || 'artalk') : 'off';
    row(commentsBox, '💬', 'siteCfgCommentsProvider').addDropdown((select) =>
      select
        .addOption('off', t('siteCfgCommentsOff'))
        .addOption('artalk', 'Artalk')
        .setValue(currentProvider === 'artalk' ? 'artalk' : 'off')
        .onChange((value) => {
          if (value === 'off') {
            comments.enabled = false;
          } else {
            comments.enabled = true;
            comments.provider = 'artalk';
          }
          syncCommentsGroup();
          this.onLocalChange();
        })
    );

    artalkDetailsEl = commentsBox.createDiv({ cls: 'pm-settings-subrows' });
    createField(
      artalkDetailsEl,
      '🔗',
      'siteCfgArtalkServer',
      comments.server,
      (v) => {
        comments.server = v.trim();
        this.onLocalChange();
      },
      'https://artalk.example.com'
    );
    createField(artalkDetailsEl, '🏷️', 'siteCfgArtalkSite', comments.site, (v) => {
      comments.site = v.trim();
      this.onLocalChange();
    });
    row(artalkDetailsEl, '👁️', 'siteCfgArtalkPageViews', 'siteCfgArtalkPageViewsDesc').addToggle((toggle) =>
      toggle.setValue(comments.showPageViews !== false).onChange((value) => {
        comments.showPageViews = value;
        this.onLocalChange();
      })
    );
    row(artalkDetailsEl, '📈', 'siteCfgArtalkSiteViews', 'siteCfgArtalkSiteViewsDesc').addToggle((toggle) =>
      toggle.setValue(comments.showSiteViews !== false).onChange((value) => {
        comments.showSiteViews = value;
        this.onLocalChange();
      })
    );
    syncCommentsGroup();

    // 8. Visitor Analytics
    const analyticsBox = section('siteCfgSecAnalytics', '📊');
    const analytics = (cfg.integrations.analytics ??= {
      provider: 'off',
      gaId: '',
      umamiWebsiteId: '',
      umamiScriptUrl: '',
      cloudflareToken: '',
    });
    const resolvedProvider: 'off' | 'ga' | 'umami' | 'cloudflare' =
      analytics.provider === 'ga' ||
      analytics.provider === 'umami' ||
      analytics.provider === 'cloudflare' ||
      analytics.provider === 'off'
        ? analytics.provider
        : analytics.gaId
          ? 'ga'
          : analytics.umamiWebsiteId
            ? 'umami'
            : analytics.cloudflareToken
              ? 'cloudflare'
              : 'off';
    analytics.provider = resolvedProvider;

    let gaGroupEl: HTMLElement | null = null;
    let umamiGroupEl: HTMLElement | null = null;
    let cfGroupEl: HTMLElement | null = null;
    const syncAnalyticsGroups = () => {
      const p = analytics.provider ?? 'off';
      if (gaGroupEl) {
        if (p === 'ga') gaGroupEl.removeClass('pm-hidden');
        else gaGroupEl.addClass('pm-hidden');
      }
      if (umamiGroupEl) {
        if (p === 'umami') umamiGroupEl.removeClass('pm-hidden');
        else umamiGroupEl.addClass('pm-hidden');
      }
      if (cfGroupEl) {
        if (p === 'cloudflare') cfGroupEl.removeClass('pm-hidden');
        else cfGroupEl.addClass('pm-hidden');
      }
    };

    row(analyticsBox, '📊', 'siteCfgAnalyticsProvider').addDropdown((select) =>
      select
        .addOption('off', t('siteCfgAnalyticsOff'))
        .addOption('ga', 'Google Analytics (GA4)')
        .addOption('umami', 'Umami')
        .addOption('cloudflare', 'Cloudflare Web Analytics')
        .setValue(resolvedProvider)
        .onChange((value) => {
          analytics.provider =
            value === 'ga' || value === 'umami' || value === 'cloudflare' ? value : 'off';
          syncAnalyticsGroups();
          this.onLocalChange();
        })
    );

    gaGroupEl = analyticsBox.createDiv({ cls: 'pm-settings-subrows' });
    createField(
      gaGroupEl,
      '📈',
      'siteCfgAnalyticsGaId',
      analytics.gaId ?? '',
      (v) => {
        analytics.gaId = v.trim();
        this.onLocalChange();
      },
      'G-XXXXXXXXXX',
      'siteCfgAnalyticsGaIdDesc'
    );

    umamiGroupEl = analyticsBox.createDiv({ cls: 'pm-settings-subrows' });
    createField(
      umamiGroupEl,
      '🆔',
      'siteCfgAnalyticsUmamiId',
      analytics.umamiWebsiteId ?? '',
      (v) => {
        analytics.umamiWebsiteId = v.trim();
        this.onLocalChange();
      },
      'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      'siteCfgAnalyticsUmamiIdDesc'
    );
    createField(
      umamiGroupEl,
      '🔗',
      'siteCfgAnalyticsUmamiUrl',
      analytics.umamiScriptUrl ?? '',
      (v) => {
        analytics.umamiScriptUrl = v.trim();
        this.onLocalChange();
      },
      'https://cloud.umami.is/script.js',
      'siteCfgAnalyticsUmamiUrlDesc'
    );

    cfGroupEl = analyticsBox.createDiv({ cls: 'pm-settings-subrows' });
    createField(
      cfGroupEl,
      '☁️',
      'siteCfgAnalyticsCfToken',
      analytics.cloudflareToken ?? '',
      (v) => {
        analytics.cloudflareToken = v.trim();
        this.onLocalChange();
      },
      '',
      'siteCfgAnalyticsCfTokenDesc'
    );
    syncAnalyticsGroups();

    // 9. Image Watermark
    const watermarkBox = section('siteCfgSecWatermark', '💧');
    const watermark = (cfg.watermark ??= {
      enabled: false,
      type: 'text',
      position: 'bottom-right',
      opacity: 0.65,
      scale: 0.16,
      margin: 24,
      minWidth: 1000,
      text: '',
      image: '',
      imageDark: '',
      autoContrast: true,
      color: '#ffffff',
      colorDark: '#111827',
    });
    watermark.type = watermark.type === 'image' || watermark.type === 'tile' ? watermark.type : 'text';
    watermark.position = watermark.position || 'bottom-right';
    watermark.opacity = watermark.opacity ?? 0.65;
    watermark.scale = watermark.scale ?? 0.16;
    watermark.margin = watermark.margin ?? 24;
    watermark.minWidth = watermark.minWidth ?? 1000;
    watermark.autoContrast = watermark.autoContrast !== false;
    watermark.color = watermark.color || '#ffffff';
    watermark.colorDark = watermark.colorDark || '#111827';
    watermark.image = watermark.image ?? '';
    watermark.imageDark = watermark.imageDark ?? '';

    let wmDetailsEl: HTMLElement | null = null;
    let wmTextGroupEl: HTMLElement | null = null;
    let wmImageGroupEl: HTMLElement | null = null;
    let wmPosGroupEl: HTMLElement | null = null;

    const syncWatermarkGroups = () => {
      const enabled = Boolean(watermark.enabled);
      const isImage = watermark.type === 'image';
      const isTile = watermark.type === 'tile';
      if (wmDetailsEl) {
        if (enabled) wmDetailsEl.removeClass('pm-hidden');
        else wmDetailsEl.addClass('pm-hidden');
      }
      if (wmTextGroupEl) {
        if (!isImage) wmTextGroupEl.removeClass('pm-hidden');
        else wmTextGroupEl.addClass('pm-hidden');
      }
      if (wmImageGroupEl) {
        if (isImage) wmImageGroupEl.removeClass('pm-hidden');
        else wmImageGroupEl.addClass('pm-hidden');
      }
      if (wmPosGroupEl) {
        if (!isTile) wmPosGroupEl.removeClass('pm-hidden');
        else wmPosGroupEl.addClass('pm-hidden');
      }
    };

    row(watermarkBox, '🖼️', 'siteCfgWatermarkEnable').addToggle((toggle) =>
      toggle.setValue(watermark.enabled).onChange((value) => {
        watermark.enabled = value;
        syncWatermarkGroups();
        this.onLocalChange();
      })
    );

    wmDetailsEl = watermarkBox.createDiv({ cls: 'pm-settings-subrows' });

    row(wmDetailsEl, '🧩', 'siteCfgWatermarkType').addDropdown((select) =>
      select
        .addOption('text', t('siteCfgWmTypeText'))
        .addOption('image', t('siteCfgWmTypeImage'))
        .addOption('tile', t('siteCfgWmTypeTile'))
        .setValue(watermark.type ?? 'text')
        .onChange((value) => {
          watermark.type = value === 'image' || value === 'tile' ? value : 'text';
          syncWatermarkGroups();
          this.onLocalChange();
        })
    );

    wmTextGroupEl = wmDetailsEl.createDiv({ cls: 'pm-settings-subrows' });
    createField(
      wmTextGroupEl,
      '✏️',
      'siteCfgWatermarkText',
      watermark.text,
      (v) => {
        watermark.text = v.trim();
        this.onLocalChange();
      },
      '',
      'siteCfgWatermarkTextDesc'
    );
    createField(wmTextGroupEl, '🎨', 'siteCfgWmColor', watermark.color, (v) => {
      watermark.color = v.trim() || '#ffffff';
      this.onLocalChange();
    }, '#ffffff');
    createField(wmTextGroupEl, '🎨', 'siteCfgWmColorDark', watermark.colorDark, (v) => {
      watermark.colorDark = v.trim() || '#111827';
      this.onLocalChange();
    }, '#111827');

    wmImageGroupEl = wmDetailsEl.createDiv({ cls: 'pm-settings-subrows' });
    createAssetField(
      wmImageGroupEl,
      '🖼️',
      'siteCfgWmImage',
      'siteCfgWmImageDesc',
      watermark.image,
      t('insImagePlaceholder'),
      (v) => {
        watermark.image = v.trim();
        this.onLocalChange();
      }
    );
    createAssetField(
      wmImageGroupEl,
      '🌑',
      'siteCfgWmImageDark',
      'siteCfgWmImageDarkDesc',
      watermark.imageDark,
      t('insImagePlaceholder'),
      (v) => {
        watermark.imageDark = v.trim();
        this.onLocalChange();
      }
    );

    wmPosGroupEl = wmDetailsEl.createDiv({ cls: 'pm-settings-subrows' });
    row(wmPosGroupEl, '📍', 'siteCfgWmPosition').addDropdown((select) =>
      select
        .addOption('bottom-right', t('siteCfgWmPosBR'))
        .addOption('bottom-left', t('siteCfgWmPosBL'))
        .addOption('top-right', t('siteCfgWmPosTR'))
        .addOption('top-left', t('siteCfgWmPosTL'))
        .addOption('center', t('siteCfgWmPosCenter'))
        .setValue(watermark.position ?? 'bottom-right')
        .onChange((value) => {
          watermark.position = value as NonNullable<SiteConfigData['watermark']>['position'];
          this.onLocalChange();
        })
    );
    createField(wmPosGroupEl, '📐', 'siteCfgWmScale', String(watermark.scale), (v) => {
      const n = parseFloat(v);
      if (Number.isFinite(n)) watermark.scale = Math.min(0.5, Math.max(0.05, n));
      this.onLocalChange();
    }, '0.16');
    createField(wmPosGroupEl, '📏', 'siteCfgWmMargin', String(watermark.margin), (v) => {
      const n = parseInt(v, 10);
      if (Number.isFinite(n) && n >= 0) watermark.margin = n;
      this.onLocalChange();
    }, '24');

    createField(wmDetailsEl, '💧', 'siteCfgWmOpacity', String(watermark.opacity), (v) => {
      const n = parseFloat(v);
      if (Number.isFinite(n)) watermark.opacity = Math.min(1, Math.max(0.05, n));
      this.onLocalChange();
    }, '0.65');
    createField(
      wmDetailsEl,
      '📏',
      'siteCfgWmMinWidth',
      String(watermark.minWidth),
      (v) => {
        const n = parseInt(v, 10);
        if (Number.isFinite(n) && n >= 0) watermark.minWidth = n;
        this.onLocalChange();
      },
      '1000',
      'siteCfgWmMinWidthDesc'
    );
    row(wmDetailsEl, '🌗', 'siteCfgWmAutoContrast', 'siteCfgWmAutoContrastDesc').addToggle((toggle) =>
      toggle.setValue(watermark.autoContrast !== false).onChange((value) => {
        watermark.autoContrast = value;
        this.onLocalChange();
      })
    );

    syncWatermarkGroups();

    // 9. URL Replacements
    const urlReplaceBox = section('siteCfgSecUrlReplace', '🔁');
    let urlReplaceEnabled = cfg.urlReplacements.length > 0;
    let urlReplaceDetailsEl: HTMLElement | null = null;
    let urlReplaceListEl: HTMLElement | null = null;

    const renderUrlReplaceRows = () => {
      if (!urlReplaceListEl) return;
      urlReplaceListEl.empty();
      cfg.urlReplacements.forEach((rule, idx) => {
        const itemRow = urlReplaceListEl!.createDiv({ cls: 'pm-inline-grid-row' });
        const fromInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: rule.from,
          placeholder: t('siteCfgUrlReplaceFromPlaceholder'),
          attr: { 'aria-label': t('siteCfgUrlReplaceFromPlaceholder') },
        });
        fromInput.oninput = () => {
          rule.from = fromInput.value;
          this.onLocalChange();
        };

        const toInput = itemRow.createEl('input', {
          type: 'text',
          cls: 'pm-form-input',
          value: rule.to,
          placeholder: t('siteCfgUrlReplaceToPlaceholder'),
          attr: { 'aria-label': t('siteCfgUrlReplaceToPlaceholder') },
        });
        toInput.oninput = () => {
          rule.to = toInput.value;
          this.onLocalChange();
        };

        createDeleteIconBtn(itemRow, () => {
          cfg.urlReplacements.splice(idx, 1);
          renderUrlReplaceRows();
          this.onLocalChange();
        });
      });
    };

    const syncUrlReplaceGroup = () => {
      if (!urlReplaceDetailsEl) return;
      if (urlReplaceEnabled) urlReplaceDetailsEl.removeClass('pm-hidden');
      else urlReplaceDetailsEl.addClass('pm-hidden');
    };

    row(urlReplaceBox, '🔁', 'siteCfgUrlReplaceEnable', 'siteCfgUrlReplaceDesc').addToggle((toggle) =>
      toggle.setValue(urlReplaceEnabled).onChange((value) => {
        urlReplaceEnabled = value;
        if (value) {
          cfg.urlReplacements = cfg.disabledUrlReplacements.length > 0
            ? cfg.disabledUrlReplacements
            : [{ from: '', to: '' }];
          cfg.disabledUrlReplacements = [];
        } else {
          // Keep the active list empty so existing site templates stop applying these rules.
          cfg.disabledUrlReplacements = cfg.urlReplacements.filter((r) => r.from || r.to);
          cfg.urlReplacements = [];
        }
        renderUrlReplaceRows();
        syncUrlReplaceGroup();
        this.onLocalChange();
      })
    );

    urlReplaceDetailsEl = urlReplaceBox.createDiv({ cls: 'pm-settings-subrows' });
    urlReplaceListEl = urlReplaceDetailsEl.createDiv({ cls: 'pm-dynamic-list pm-settings-dynamic-list' });
    renderUrlReplaceRows();
    createListAddRow(urlReplaceDetailsEl, 'siteCfgUrlReplaceAdd', () => {
      cfg.urlReplacements.push({ from: '', to: '' });
      renderUrlReplaceRows();
      this.onLocalChange();
    });
    syncUrlReplaceGroup();

    // 10. Footer
    const footer = section('siteCfgSecFooter', '🏷️');
    const hosting = (cfg.footer.hosting ??= { name: '', url: '' });
    createField(
      footer,
      '📅',
      'siteCfgStartYear',
      String(cfg.footer.startYear || new Date().getFullYear()),
      (value) => {
        cfg.footer.startYear = parseInt(value, 10) || new Date().getFullYear();
        this.onLocalChange();
      }
    );
    createField(
      footer,
      '☁️',
      'siteCfgHostingName',
      hosting.name ?? '',
      (value) => {
        hosting.name = value.trim();
        this.onLocalChange();
      },
      'Cloudflare Pages',
      'siteCfgHostingNameDesc'
    );
    createField(
      footer,
      '🔗',
      'siteCfgHostingUrl',
      hosting.url ?? '',
      (value) => {
        hosting.url = value.trim();
        this.onLocalChange();
      },
      'https://pages.cloudflare.com'
    );
    createField(footer, '📋', 'siteCfgIcp', cfg.footer.icpBeian, (v) => {
      cfg.footer.icpBeian = v.trim();
      this.onLocalChange();
    });
    createField(footer, '📋', 'siteCfgPolice', cfg.footer.policeBeian, (v) => {
      cfg.footer.policeBeian = v.trim();
      this.onLocalChange();
    });

    const htmlRow = row(footer, '🧩', 'siteCfgCustomHtml');
    htmlRow.settingEl.addClass('pm-settings-html-row');
    const htmlArea = htmlRow.controlEl.createEl('textarea', {
      cls: 'pm-settings-html',
      attr: { 'aria-label': t('siteCfgCustomHtml') },
    });
    htmlArea.value = cfg.footer.customHtml || '';
    htmlArea.oninput = () => {
      cfg.footer.customHtml = htmlArea.value;
      this.onLocalChange();
    };

    // Toolbar Action Buttons
    const run = async (
      action: () => Promise<void>,
      pending: TranslationKey,
      failure: TranslationKey = 'siteCfgSaveError'
    ) => {
      if (this.busy) return;
      this.busy = true;
      this.customNotice = { tone: 'neutral', text: t(pending) };
      this.updateToolbar();
      try {
        await action();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.customNotice = {
          tone: 'error',
          text: [t(failure), detail].filter(Boolean).join(' '),
        };
      } finally {
        this.busy = false;
        this.updateToolbar();
      }
    };

    this.recheckBtn = null;
    this.secondaryBtn = null;
    this.primaryBtn = null;
    this.uploadBtn = null;
    this.buildBtn = null;

    if (this.target?.mode === 'github') {
      const { key } = this.target;
      const deployment = section('siteCfgSecDeployment', '🚀');
      row(deployment, '📤', 'siteCfgUpload', 'siteCfgUploadDesc').addButton((button) => {
        this.uploadBtn = button.setButtonText(t('siteCfgUpload')).onClick(() =>
          void run(() => this.publish(true), 'siteCfgSaving')
        ).buttonEl;
      });
      row(deployment, '▶️', 'siteCfgBuild', 'siteCfgBuildDesc').addButton((button) => {
        this.buildBtn = button.setButtonText(t('siteCfgBuild')).onClick(() =>
          void run(async () => {
            const sha = await this.plugin.syncEngine.triggerSiteBuild(key);
            if (this.isClosed) return;
            const text = t('siteCfgBuildRequested', { sha: sha.slice(0, 7) });
            this.customNotice = { tone: 'synced', text };
            new Notice(text);
          }, 'siteCfgBuildStarting', 'siteCfgBuildError')
        ).buttonEl;
      });
    }

    if (this.target) {
      const recheckBtn = btnRow.createEl('button', {
        type: 'button',
        text: t('siteCfgReadTarget'),
      });
      recheckBtn.onclick = () => void this.syncWithRemote(true);
      this.recheckBtn = recheckBtn;

      const secBtn = btnRow.createEl('button', {
        type: 'button',
        cls: 'pm-hidden',
        text: t('siteCfgRevertRemote'),
      });
      secBtn.onclick = () => void this.syncWithRemote(false);
      this.secondaryBtn = secBtn;

      const priBtn = btnRow.createEl('button', {
        type: 'button',
        cls: 'mod-cta',
        text: t(this.target.mode === 'github' ? 'siteCfgPublish' : 'siteCfgWriteLocal'),
      });
      priBtn.onclick = () => void run(() => this.publish(), 'siteCfgSaving');
      this.primaryBtn = priBtn;
    } else {
      const draftBtn = btnRow.createEl('button', {
        type: 'button',
        cls: 'mod-cta',
        text: t('siteCfgSaveDraft'),
      });
      draftBtn.onclick = () =>
        void run(async () => {
          await this.saveDraft();
          this.customNotice = { tone: 'synced', text: t('siteCfgDraftSaved') };
        }, 'siteCfgSavingDraft');
      this.primaryBtn = draftBtn;
    }

    this.updateToolbar();
  }
}
