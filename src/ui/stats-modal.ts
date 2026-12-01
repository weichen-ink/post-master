import type { App } from 'obsidian';
import { formatBytes } from '../core/url-helper';
import type PostMasterPlugin from '../main';
import type { BatchSyncPlan, VaultScanResult } from '../types';
import { BatchSyncModal } from './batch-sync-modal';
import { PostMasterModal, returnOrClose } from './modal';
import { moduleHeading, openModalSafely } from './navigation';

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
      const activeMode = this.plugin.syncEngine.getActiveMode();
      let plan: BatchSyncPlan | null = null;
      let localScan: VaultScanResult | null = null;

      if (activeMode) {
        try {
          plan = await this.plugin.syncEngine.buildBatchSyncPlan({
            signal: this.activeAbort.signal,
          });
        } catch {
          if (this.isClosed) return;
          // Fallback to local vault scan if remote network/auth fails
          localScan = await this.plugin.syncEngine.scanner.scanSharedVault({
            contentBaseDir: this.plugin.settings.contentBaseDir,
            excludedFolders: this.plugin.settings.excludedFolders,
            computeAssetHashes: false,
            heroPost: this.plugin.syncEngine.resolveEffectiveHeroPost(),
            signal: this.activeAbort.signal,
          });
        }
      } else {
        localScan = await this.plugin.syncEngine.scanner.scanSharedVault({
          contentBaseDir: this.plugin.settings.contentBaseDir,
          excludedFolders: this.plugin.settings.excludedFolders,
          computeAssetHashes: false,
          heroPost: this.plugin.syncEngine.resolveEffectiveHeroPost(),
          signal: this.activeAbort.signal,
        });
      }

      if (this.isClosed) return;
      loadingBox.remove();
      this.renderDashboard(plan, localScan);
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

  private renderDashboard(plan: BatchSyncPlan | null, fallbackScan: VaultScanResult | null): void {
    if (this.isClosed) return;
    const { contentEl } = this;
    const t = this.plugin.t.bind(this.plugin);
    const counts = plan ? plan.scanCounts : fallbackScan!.counts;
    const warnings = plan ? plan.warnings : fallbackScan!.warnings;

    // 1. Top 4 Stat Cards (FileMaster Analytics Grid Style)
    const statGrid = contentEl.createDiv({ cls: 'pm-stat-grid' });
    const addCard = (num: number, label: string, sub: string, colorCss?: string) => {
      const card = statGrid.createDiv({ cls: 'pm-stat-card' });
      const numEl = card.createDiv({ cls: 'pm-stat-num', text: String(num) });
      if (colorCss) numEl.style.color = colorCss;
      card.createDiv({ cls: 'pm-stat-label', text: label });
      card.createDiv({ cls: 'pm-stat-sub', text: sub });
    };

    addCard(counts.posts, t('statsCardPosts'), t('statsCardPostsSub'), 'var(--text-accent)');
    addCard(counts.pages, t('statsCardPages'), t('statsCardPagesSub'), 'var(--color-green, #16a34a)');
    addCard(counts.books, t('statsCardBooks'), t('statsCardBooksSub'), 'var(--color-orange, #d97706)');
    addCard(
      counts.assets,
      t('statsCardAssets'),
      t('statsCardAssetsSub', { size: formatBytes(counts.totalBytes) })
    );

    // 2. Proportional Composition Bar + Local vs Remote Comparison
    const distBox = contentEl.createDiv({ cls: 'pm-section-box' });
    distBox.createDiv({ cls: 'pm-section-title', text: t('statsDistributionTitle') });

    const totalItems = Math.max(1, counts.posts + counts.pages + counts.books + counts.assets);
    const barTrack = distBox.createDiv({ cls: 'pm-analytics-bar' });
    const segments = [
      { cls: 'is-posts', count: counts.posts, label: t('badgePost') },
      { cls: 'is-pages', count: counts.pages, label: t('badgePage') },
      { cls: 'is-books', count: counts.books, label: t('badgeBook') },
      { cls: 'is-assets', count: counts.assets, label: t('badgeAsset') },
    ].filter((s) => s.count > 0);

    for (const seg of segments) {
      const pct = Math.max(3, (seg.count / totalItems) * 100);
      barTrack.createDiv({
        cls: `pm-analytics-bar-seg ${seg.cls}`,
        attr: {
          style: `width: ${pct.toFixed(1)}%;`,
          title: `${seg.label}: ${seg.count}`,
        },
      });
    }

    const compareGrid = distBox.createDiv({ cls: 'pm-compare-grid' });
    const localCard = compareGrid.createDiv({ cls: 'pm-compare-card' });
    localCard.createDiv({ cls: 'pm-compare-title', text: t('statsLocalBoxTitle') });
    localCard.createDiv({
      cls: 'pm-compare-value',
      text: t('statsRemoteSummary', {
        posts: counts.posts,
        pages: counts.pages,
        books: counts.books,
        assets: counts.assets,
      }),
    });

    const remoteCard = compareGrid.createDiv({ cls: 'pm-compare-card' });
    remoteCard.createDiv({ cls: 'pm-compare-title', text: t('statsRemoteBoxTitle') });
    if (plan) {
      remoteCard.createDiv({
        cls: 'pm-compare-value',
        text: t('statsRemoteSummary', {
          posts: plan.remoteCounts.posts,
          pages: plan.remoteCounts.pages,
          books: plan.remoteCounts.books,
          assets: plan.remoteCounts.assets,
        }),
      });
    } else {
      remoteCard.createDiv({
        cls: 'pm-compare-muted',
        text: t('statsRemoteNotConnected'),
      });
    }

    // 3. Actionable Insights
    const insightsBox = contentEl.createDiv({ cls: 'pm-section-box' });
    insightsBox.createDiv({ cls: 'pm-section-title', text: t('statsInsightsTitle') });
    const insightsList = insightsBox.createDiv({ cls: 'pm-insights-list' });

    const addInsight = (kind: 'good' | 'action', mdMessage: string, showSyncBtn = false) => {
      const row = insightsList.createDiv({ cls: 'pm-insight-row' });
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
      if (showSyncBtn) {
        const actionBtn = row.createEl('button', {
          cls: 'pm-mini-btn mod-cta',
          text: t('statsBtnGoSync'),
          attr: { type: 'button' },
        });
        actionBtn.onclick = () => {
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
      }
    };

    if (plan) {
      const pendingUp = plan.toAdd.length + plan.toUpdate.length;
      if (pendingUp === 0 && plan.toDelete.length === 0) {
        addInsight('good', t('statsInsightSynced'));
      } else {
        if (pendingUp > 0) {
          addInsight(
            'action',
            t('statsInsightPendingSync', {
              add: plan.toAdd.length,
              update: plan.toUpdate.length,
            }),
            true
          );
        }
        if (plan.toDelete.length > 0) {
          addInsight('action', t('statsInsightPendingClean', { del: plan.toDelete.length }), true);
        }
      }
    }

    if (warnings.length > 0) {
      addInsight('action', t('statsInsightWarnings', { count: warnings.length }));
    } else {
      addInsight('good', t('statsInsightNoWarnings'));
    }

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    btnRow.createEl('button', {
      text: this.fromHub ? t('backBtn') : t('closeBtn'),
      attr: { type: 'button' },
    }).onclick = () => returnOrClose(this);
  }
}
