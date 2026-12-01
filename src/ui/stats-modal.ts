import type { App } from 'obsidian';
import { diffSiteConfigs, normalizeSiteConfig } from '../core/site-config';
import { formatBytes } from '../core/url-helper';
import type PostMasterPlugin from '../main';
import type { BatchSyncPlan, ScanWarning, VaultScanResult } from '../types';
import { BatchSyncModal } from './batch-sync-modal';
import { PostMasterModal, returnOrClose } from './modal';
import { moduleHeading, openModalSafely } from './navigation';

interface RemoteCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  date: string;
  htmlUrl: string;
  rateLimitRemaining: string;
  rateLimitLimit: string;
}

interface DashboardData {
  plan: BatchSyncPlan | null;
  fallbackScan: VaultScanResult | null;
  latestCommit: RemoteCommitInfo | null;
  siteConfigDiffCount: number | null;
  heroShared: boolean | null;
  heroPostName: string;
}

export class SiteStatsModal extends PostMasterModal {
  plugin: PostMasterPlugin;
  private isClosed = false;
  private activeAbort: AbortController | null = null;

  constructor(app: App, plugin: PostMasterPlugin) {
    super(app);
    this.plugin = plugin;
  }

  async onOpen(): Promise<void> {
    this.isClosed = false;
    this.activeAbort = new AbortController();
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);

    moduleHeading(this, contentEl, {
      titleKey: 'statsTitle',
      icon: 'bar-chart-3',
    });

    const loadingBox = contentEl.createDiv({
      cls: 'pm-section-box pm-center-loading',
      text: t('statsLoading'),
    });

    try {
      const data = await this.collectDashboardData();
      if (this.isClosed) return;
      loadingBox.remove();
      this.renderDashboard(data);
    } catch (err: unknown) {
      if (this.isClosed) return;
      loadingBox.setText(`❌ ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  onClose(): void {
    this.isClosed = true;
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.contentEl.empty();
  }

  private async collectDashboardData(): Promise<DashboardData> {
    const engine = this.plugin.syncEngine;
    const activeMode = engine.getActiveMode();
    const signal = this.activeAbort?.signal;
    const heroPostName = engine.resolveEffectiveHeroPost() || '首页.md';

    let plan: BatchSyncPlan | null = null;
    let fallbackScan: VaultScanResult | null = null;

    const commitPromise: Promise<RemoteCommitInfo | null> =
      activeMode === 'github' && engine.hasGitHubConfig()
        ? engine.createGitHubClient().getLatestBranchCommit()
        : Promise.resolve(null);

    const cfgDiffPromise: Promise<number | null> = (async () => {
      const target = engine.getSiteConfigTarget();
      if (!target) return null;
      try {
        const drafts = this.plugin.settings.siteConfigDrafts;
        const saved = drafts?.[target.key] ?? drafts?.unconfigured;
        const baseline = normalizeSiteConfig(saved?.baseline).config;
        const localCfg = normalizeSiteConfig(saved?.config, baseline).config;
        const remote = await engine.readSiteConfig(target.mode, baseline);
        if (remote.sha === null || remote.invalidRoot) return null;
        if (!saved) return 0;
        return diffSiteConfigs(localCfg, remote.config).length;
      } catch {
        return null;
      }
    })();

    if (activeMode) {
      try {
        plan = await engine.buildBatchSyncPlan({ signal });
      } catch {
        if (this.isClosed) {
          return { plan: null, fallbackScan: null, latestCommit: null, siteConfigDiffCount: null, heroShared: null, heroPostName };
        }
        fallbackScan = await engine.scanner.scanSharedVault({
          contentBaseDir: this.plugin.settings.contentBaseDir,
          excludedFolders: this.plugin.settings.excludedFolders,
          computeAssetHashes: false,
          heroPost: heroPostName,
          signal,
        });
      }
    } else {
      fallbackScan = await engine.scanner.scanSharedVault({
        contentBaseDir: this.plugin.settings.contentBaseDir,
        excludedFolders: this.plugin.settings.excludedFolders,
        computeAssetHashes: false,
        heroPost: heroPostName,
        signal,
      });
    }

    const [latestCommit, siteConfigDiffCount] = await Promise.all([commitPromise, cfgDiffPromise]);

    let heroShared: boolean | null = null;
    if (heroPostName) {
      const scanForHero = fallbackScan
        ? fallbackScan.notes
        : (
            await engine.scanner.scanSharedVault({
              contentBaseDir: this.plugin.settings.contentBaseDir,
              excludedFolders: this.plugin.settings.excludedFolders,
              computeAssetHashes: false,
              heroPost: heroPostName,
              signal,
            })
          ).notes;
      const needle = heroPostName.toLowerCase();
      heroShared = scanForHero.some((n) => n.filename.toLowerCase() === needle);
    }

    return {
      plan,
      fallbackScan,
      latestCommit,
      siteConfigDiffCount,
      heroShared,
      heroPostName,
    };
  }

  private formatRelativeTime(isoDate: string): string {
    if (!isoDate) return '';
    const ts = Date.parse(isoDate);
    if (!Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    const t = this.plugin.t.bind(this.plugin);
    if (diffSec < 60) return t('statsTimeJustNow');
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return t('statsTimeMinutesAgo', { n: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t('statsTimeHoursAgo', { n: hours });
    const days = Math.floor(hours / 24);
    return t('statsTimeDaysAgo', { n: days });
  }

  private formatWarning(w: ScanWarning): string {
    const t = this.plugin.t.bind(this.plugin);
    switch (w.type) {
      case 'duplicate_note':
        return t('batchWarnDupNote', { name: w.name, detail: w.detail });
      case 'duplicate_asset':
        return t('batchWarnDupAsset', { name: w.name, detail: w.detail });
      case 'missing_asset':
        return t('batchWarnMissingAsset', { note: w.sourceNote || '', name: w.name });
      case 'oversize_file':
        return t('batchWarnOversize', { name: w.name, detail: w.detail });
    }
  }

  private openSettings(openSiteConfig = false): void {
    const run = () => {
      if (openSiteConfig) void this.plugin.openSiteConfigSettings();
      else void this.plugin.openPluginSettings();
    };
    if (this.fromHub && this.hostNavigator) {
      void this.hostNavigator.leave(run);
      return;
    }
    this.close();
    run();
  }

  private renderDashboard(data: DashboardData): void {
    if (this.isClosed) return;
    const { contentEl } = this;
    const { plan, fallbackScan, latestCommit, siteConfigDiffCount, heroShared, heroPostName } = data;
    const t = this.plugin.t.bind(this.plugin);
    const counts = plan ? plan.scanCounts : fallbackScan!.counts;
    const warnings = plan ? plan.warnings : fallbackScan!.warnings;
    const target = this.plugin.syncEngine.getSiteConfigTarget();
    const siteUrl = this.plugin.syncEngine.resolveEffectiveSiteUrl();

    // 1. Remote Repository Overview Card
    const repoBox = contentEl.createDiv({ cls: 'pm-section-box' });
    repoBox.createDiv({ cls: 'pm-section-title', text: t('statsRepoTitle') });
    const repoGrid = repoBox.createDiv({ cls: 'pm-stats-repo-grid' });

    const addMeta = (label: string, wide = false) => {
      const item = repoGrid.createDiv({
        cls: wide ? 'pm-stats-repo-item is-wide' : 'pm-stats-repo-item',
      });
      item.createDiv({ cls: 'pm-stats-repo-label', text: label });
      return item.createDiv({ cls: 'pm-stats-repo-val' });
    };

    const targetVal = addMeta(t('statsRepoLabel'));
    if (target && target.mode === 'github') {
      const owner = this.plugin.settings.githubOwner.trim();
      const repo = this.plugin.settings.githubRepo.trim();
      const repoHref = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
      targetVal.createEl('a', {
        text: target.label,
        href: repoHref,
        attr: { target: '_blank', rel: 'noopener noreferrer' },
      });
    } else if (target) {
      targetVal.setText(target.label);
    } else {
      targetVal.setText(t('statsRemoteNotConnected'));
    }

    const siteVal = addMeta(t('statsSiteUrlLabel'));
    if (siteUrl && /^https?:\/\//i.test(siteUrl)) {
      siteVal.createEl('a', {
        text: siteUrl.replace(/^https?:\/\//i, ''),
        href: siteUrl,
        attr: { target: '_blank', rel: 'noopener noreferrer' },
      });
    } else {
      siteVal.setText(t('statsSiteUrlUnset'));
    }

    const tplVal = addMeta(t('statsTemplateLabel'));
    const tplClient = this.plugin.syncEngine.hasGitHubConfig()
      ? this.plugin.syncEngine.createGitHubClient()
      : null;
    const tplState = this.plugin.templateUpdater.getCachedStatus(tplClient);
    if (tplState?.kind === 'current') {
      tplVal.setText(t('statsTemplateUpToDate', { ver: tplState.installed }));
    } else if (tplState?.kind === 'available') {
      tplVal.setText(
        t('statsTemplateUpdateAvail', {
          installed: tplState.installed,
          latest: tplState.latest.version,
        })
      );
    } else {
      tplVal.setText(t('statsTemplateUnknown'));
    }

    if (latestCommit?.rateLimitRemaining) {
      const quotaVal = addMeta(t('statsRateLimitLabel'));
      quotaVal.setText(
        latestCommit.rateLimitLimit
          ? `${latestCommit.rateLimitRemaining} / ${latestCommit.rateLimitLimit}`
          : latestCommit.rateLimitRemaining
      );
    }

    if (target?.mode === 'github') {
      const commitVal = addMeta(t('statsLastCommitLabel'), true);
      if (latestCommit) {
        const rel = this.formatRelativeTime(latestCommit.date);
        const summary = [rel, latestCommit.message].filter(Boolean).join(' · ');
        commitVal.createSpan({ text: summary || latestCommit.shortSha });
        commitVal.createEl('a', {
          cls: 'pm-stats-commit-sha',
          text: latestCommit.shortSha,
          href: latestCommit.htmlUrl,
          attr: { target: '_blank', rel: 'noopener noreferrer' },
        });
      } else {
        commitVal.setText(t('statsLastCommitUnknown'));
      }
    }

    // 2. Top 4 Content Stat Cards (showing Remote vs Local)
    const statGrid = contentEl.createDiv({ cls: 'pm-stat-grid' });
    const addCard = (num: number, label: string, sub: string, toneCls?: string) => {
      const card = statGrid.createDiv({ cls: 'pm-stat-card' });
      card.createDiv({
        cls: toneCls ? `pm-stat-num ${toneCls}` : 'pm-stat-num',
        text: String(num),
      });
      card.createDiv({ cls: 'pm-stat-label', text: label });
      card.createDiv({ cls: 'pm-stat-sub', text: sub });
    };

    const r = plan?.remoteCounts;
    addCard(
      r ? r.posts : counts.posts,
      t('statsCardPosts'),
      r ? t('statsCardLocalSub', { local: counts.posts, remote: r.posts }) : t('statsCardPostsSub'),
      'is-posts'
    );
    addCard(
      r ? r.pages : counts.pages,
      t('statsCardPages'),
      r ? t('statsCardLocalSub', { local: counts.pages, remote: r.pages }) : t('statsCardPagesSub'),
      'is-pages'
    );
    addCard(
      r ? r.books : counts.books,
      t('statsCardBooks'),
      r ? t('statsCardLocalSub', { local: counts.books, remote: r.books }) : t('statsCardBooksSub'),
      'is-books'
    );
    addCard(
      r ? r.assets : counts.assets,
      t('statsCardAssets'),
      r
        ? t('statsCardLocalSub', { local: counts.assets, remote: r.assets })
        : t('statsCardAssetsSub', { size: formatBytes(counts.totalBytes) })
    );

    // 3. Actionable Readiness & Sync Checklist
    const insightsBox = contentEl.createDiv({ cls: 'pm-section-box' });
    insightsBox.createDiv({ cls: 'pm-section-title', text: t('statsInsightsTitle') });
    const insightsList = insightsBox.createDiv({ cls: 'pm-insights-list' });

    const addInsight = (
      kind: 'good' | 'action',
      mdMessage: string,
      action?: { label: string; onClick: () => void }
    ) => {
      const wrap = insightsList.createDiv();
      const row = wrap.createDiv({ cls: 'pm-insight-row' });
      row.createSpan({
        cls: `pm-insight-pill ${kind === 'action' ? 'is-action' : 'is-good'}`,
        text: t(kind === 'action' ? 'statsPillAction' : 'statsPillGood'),
      });
      const textSpan = row.createSpan({ cls: 'pm-insight-text' });
      for (const part of mdMessage.split(/(\*\*[^*]+\*\*)/g)) {
        if (part.startsWith('**') && part.endsWith('**')) {
          textSpan.createEl('strong', { text: part.slice(2, -2) });
        } else if (part) {
          textSpan.createSpan({ text: part });
        }
      }
      if (action) {
        const actionBtn = row.createEl('button', {
          cls: 'pm-mini-btn mod-cta',
          text: action.label,
          attr: { type: 'button' },
        });
        actionBtn.onclick = action.onClick;
      }
      return wrap;
    };

    const goSync = () => {
      if (this.fromHub && this.hostNavigator) {
        void this.hostNavigator.replace(new BatchSyncModal(this.app, this.plugin), {
          title: t('actBatchSync'),
          icon: 'cloud-upload',
        });
        return;
      }
      this.close();
      void openModalSafely(new BatchSyncModal(this.app, this.plugin));
    };

    if (plan) {
      const pendingUp = plan.toAdd.length + plan.toUpdate.length;
      if (pendingUp === 0 && plan.toDelete.length === 0) {
        addInsight('good', t('statsInsightSynced'));
      } else {
        if (pendingUp > 0) {
          const wrap = addInsight(
            'action',
            t('statsInsightPendingSync', {
              add: plan.toAdd.length,
              update: plan.toUpdate.length,
            }),
            { label: t('statsBtnGoSync'), onClick: goSync }
          );
          const pendingItems = [...plan.toAdd, ...plan.toUpdate];
          const preview = wrap.createDiv({ cls: 'pm-stats-pending-preview' });
          for (const item of pendingItems.slice(0, 4)) {
            preview.createSpan({
              cls: 'pm-stats-pending-chip',
              text: `${item.action === 'add' ? '+' : '~'} ${item.displayName}`,
            });
          }
          if (pendingItems.length > 4) {
            preview.createSpan({
              cls: 'pm-stats-pending-chip',
              text: t('statsPendingMore', { count: pendingItems.length - 4 }),
            });
          }
        }
        if (plan.toDelete.length > 0) {
          addInsight('action', t('statsInsightPendingClean', { del: plan.toDelete.length }), {
            label: t('statsBtnGoSync'),
            onClick: goSync,
          });
        }
      }
    } else {
      addInsight('action', t('statsRemoteNotConnected'), {
        label: t('statsBtnGoSettings'),
        onClick: () => this.openSettings(false),
      });
    }

    if (siteConfigDiffCount !== null) {
      if (siteConfigDiffCount === 0) {
        addInsight('good', t('statsCfgSynced'));
      } else {
        addInsight('action', t('statsCfgDiff', { count: siteConfigDiffCount }), {
          label: t('statsBtnGoSiteCfg'),
          onClick: () => this.openSettings(true),
        });
      }
    }

    if (heroShared !== null) {
      if (heroShared) {
        addInsight('good', t('statsHeroOk', { name: heroPostName }));
      } else {
        addInsight('action', t('statsHeroMissing', { name: heroPostName }));
      }
    }

    if (warnings.length === 0) {
      addInsight('good', t('statsInsightNoWarnings'));
    }

    // 4. Expanded Scan Warnings (only when warnings exist)
    if (warnings.length > 0) {
      const warnBox = contentEl.createDiv({ cls: 'pm-section-box pm-warn-box' });
      warnBox.createDiv({
        cls: 'pm-section-title pm-warn-title',
        text: `${t('statsWarningsTitle')} (${warnings.length})`,
      });
      const warnList = warnBox.createDiv({ cls: 'pm-stats-warn-list' });
      for (const w of warnings.slice(0, 8)) {
        warnList.createDiv({ cls: 'pm-stats-warn-row', text: this.formatWarning(w) });
      }
      if (warnings.length > 8) {
        warnList.createDiv({
          cls: 'pm-warn-item',
          text: t('statsPendingMore', { count: warnings.length - 8 }),
        });
      }
    }

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    btnRow.createEl('button', {
      text: this.fromHub ? t('backBtn') : t('closeBtn'),
      attr: { type: 'button' },
    }).onclick = () => returnOrClose(this);
  }
}
