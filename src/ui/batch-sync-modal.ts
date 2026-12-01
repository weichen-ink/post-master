import { Notice, setIcon, type App, type HoverParentLike, type HoverPopoverLike } from 'obsidian';
import type PostMasterPlugin from '../main';
import type { BatchSyncPlan, SyncDiffItem, SyncExecutionSummary } from '../types';
import { createProgressWidget, PostMasterModal, returnOrClose } from './modal';
import { moduleHeading } from './navigation';

const previewParents = new WeakMap<object, HoverParentLike>();

function getPreviewParent(owner: object): HoverParentLike {
  let parent = previewParents.get(owner);
  if (!parent) {
    let current: HoverPopoverLike | null = null;
    parent = {
      get hoverPopover() {
        return current;
      },
      set hoverPopover(popover: HoverPopoverLike | null) {
        current = popover;
        popover?.hoverEl?.addClass('pm-note-hover');
      },
    };
    previewParents.set(owner, parent);
  }
  return parent;
}

export class BatchSyncModal extends PostMasterModal {
  plugin: PostMasterPlugin;
  private preferredMode?: 'github' | 'local';
  private plan: BatchSyncPlan | null = null;
  private cleanRemoved = true;
  private activeScanAbort: (() => void) | null = null;
  private isClosed = false;

  constructor(app: App, plugin: PostMasterPlugin, preferredMode?: 'github' | 'local') {
    super(app);
    this.plugin = plugin;
    this.preferredMode = preferredMode;
  }

  async onOpen(): Promise<void> {
    this.isClosed = false;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);

    moduleHeading(this, contentEl, {
      titleKey: 'batchTitle',
      icon: 'cloud-upload',
    });

    const progress = createProgressWidget(contentEl, {
      initialText: t('batchScanning'),
      cancelLabel: t('batchCancelScan'),
    });
    progress.show();
    this.activeScanAbort = () => progress.abort();

    try {
      this.plan = await this.plugin.syncEngine.buildBatchSyncPlan({
        mode: this.preferredMode,
        signal: progress.signal,
        onProgress: (cur, tot, label) => {
          if (this.isClosed) return;
          progress.update(cur, tot, t('batchScanProgress', { current: cur, total: tot, label }));
        },
      });
      this.activeScanAbort = null;
      if (this.isClosed) return;
      progress.hide();
      this.renderPlanView();
    } catch (err: unknown) {
      this.activeScanAbort = null;
      if (this.isClosed) return;
      progress.hide();
      const msg = err instanceof Error ? err.message : String(err);
      contentEl.createDiv({ cls: 'pm-empty-state', text: `❌ ${msg}` });
      const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
      btnRow.createEl('button', {
        text: this.fromHub ? t('backBtn') : t('closeBtn'),
        attr: { type: 'button' },
      }).onclick = () => returnOrClose(this);
    }
  }

  onClose(): void {
    this.isClosed = true;
    this.activeScanAbort?.();
    this.activeScanAbort = null;
    this.contentEl.empty();
  }

  private renderBadge(parent: HTMLElement, item: SyncDiffItem): void {
    const t = this.plugin.t.bind(this.plugin);
    if (item.itemKind === 'asset') {
      parent.createSpan({ cls: 'pm-tag pm-tag-asset', text: t('badgeAsset') });
      return;
    }
    if (item.collection === 'pages') {
      parent.createSpan({ cls: 'pm-tag pm-tag-page', text: t('badgePage') });
    } else if (item.collection === 'books') {
      parent.createSpan({ cls: 'pm-tag pm-tag-book', text: t('badgeBook') });
    } else {
      parent.createSpan({ cls: 'pm-tag pm-tag-post', text: t('badgePost') });
    }
  }

  private renderPlanView(): void {
    if (this.isClosed) return;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);
    const plan = this.plan!;

    moduleHeading(this, contentEl, {
      titleKey: 'batchTitle',
      icon: 'cloud-upload',
    });

    const effectiveDeleteCount = this.cleanRemoved ? plan.toDelete.length : 0;
    const totalActionable = plan.toAdd.length + plan.toUpdate.length + effectiveDeleteCount;

    const summaryBox = contentEl.createDiv({ cls: 'pm-section-box pm-batch-summary-card' });

    const scanBar = summaryBox.createDiv({ cls: 'pm-batch-scan-bar' });
    scanBar.createSpan({ cls: 'pm-batch-scan-title', text: t('batchScannedLabel') });
    const scanChips = scanBar.createDiv({ cls: 'pm-batch-scan-chips' });
    const scanEntries: Array<[string, number]> = [
      [t('badgePost'), plan.scanCounts.posts],
      [t('badgePage'), plan.scanCounts.pages],
      [t('badgeBook'), plan.scanCounts.books],
      [t('badgeAsset'), plan.scanCounts.assets],
    ];
    for (const [label, count] of scanEntries) {
      const chip = scanChips.createSpan({ cls: 'pm-batch-scan-chip' });
      chip.createSpan({ cls: 'pm-batch-scan-chip-label', text: label });
      chip.createSpan({ cls: 'pm-batch-scan-chip-num', text: String(count) });
    }

    const statRow = summaryBox.createDiv({ cls: 'pm-batch-stat-pills' });
    const addPill = (cls: string, label: string, count: number) => {
      const pill = statRow.createDiv({ cls: `pm-batch-stat-pill ${cls}` });
      pill.createSpan({ cls: 'pm-batch-stat-num', text: String(count) });
      pill.createSpan({ cls: 'pm-batch-stat-label', text: label });
    };
    addPill(
      effectiveDeleteCount > 0 ? 'is-delete' : 'is-muted',
      t('batchStatDelete'),
      effectiveDeleteCount
    );
    addPill(plan.toUpdate.length > 0 ? 'is-update' : 'is-muted', t('batchStatUpdate'), plan.toUpdate.length);
    addPill(plan.toAdd.length > 0 ? 'is-add' : 'is-muted', t('batchStatAdd'), plan.toAdd.length);
    addPill('is-muted', t('batchStatSkip'), plan.unchangedCount);

    if (plan.warnings.length > 0) {
      const warnBox = contentEl.createDiv({ cls: 'pm-section-box pm-warn-box' });
      warnBox.createDiv({
        cls: 'pm-section-title pm-warn-title',
        text: t('batchWarnTitle', { count: plan.warnings.length }),
      });
      const warnList = warnBox.createDiv({ cls: 'pm-warn-list' });
      for (const w of plan.warnings.slice(0, 12)) {
        let text = w.detail;
        if (w.type === 'duplicate_note') {
          text = t('batchWarnDupNote', { name: w.name, detail: w.detail });
        } else if (w.type === 'duplicate_asset') {
          text = t('batchWarnDupAsset', { name: w.name, detail: w.detail });
        } else if (w.type === 'missing_asset') {
          text = t('batchWarnMissingAsset', { name: w.name, note: w.sourceNote || '' });
        } else if (w.type === 'oversize_file') {
          text = t('batchWarnOversize', { name: w.name, detail: w.detail });
        }
        warnList.createDiv({ cls: 'pm-warn-item', text: `• ${text}` });
      }
    }

    if (plan.toAdd.length === 0 && plan.toUpdate.length === 0 && plan.toDelete.length === 0) {
      contentEl.createDiv({ cls: 'pm-empty-state', text: t('batchUpToDate') });
      const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
      btnRow.createEl('button', {
        text: this.fromHub ? t('backBtn') : t('closeBtn'),
        attr: { type: 'button' },
      }).onclick = () => returnOrClose(this);
      return;
    }

    if (plan.toDelete.length > 0) {
      const cleanBox = contentEl.createDiv({ cls: 'pm-section-box pm-clean-toggle-box' });
      const label = cleanBox.createEl('label', { cls: 'pm-check-row' });
      const chk = label.createEl('input', { type: 'checkbox' });
      chk.checked = this.cleanRemoved;
      chk.onchange = () => {
        this.cleanRemoved = chk.checked;
        this.renderPlanView();
      };
      label.createSpan({ text: t('batchCleanToggle', { count: plan.toDelete.length }) });
    }

    const listBox = contentEl.createDiv({ cls: 'pm-scroll-list' });
    const renderGroup = (label: string, icon: string, items: SyncDiffItem[], cls: string) => {
      if (items.length === 0) return;
      const header = listBox.createDiv({ cls: `pm-diff-group-header ${cls}` });
      header.setAttribute('role', 'heading');
      setIcon(header.createSpan({ cls: 'pm-diff-group-icon' }), icon);
      header.createSpan({ cls: 'pm-diff-group-title', text: label });
      header.createSpan({ cls: 'pm-diff-group-count', text: String(items.length) });
      for (const item of items) {
        const row = listBox.createDiv({ cls: 'pm-list-item' });
        const left = row.createDiv({ cls: 'pm-list-item-left' });
        this.renderBadge(left, item);
        const nameEl = left.createSpan({ cls: 'pm-list-item-name', text: item.displayName });
        if (item.deleteReason) {
          left.createSpan({
            text: t(item.deleteReason === 'unpublished-note' ? 'deleteUnpublishedNote' : 'deleteUnreferencedAsset'),
            cls: 'pm-list-item-reason',
          });
        }
        row.createSpan({
          cls: 'pm-list-item-path',
          text: item.repoPath,
          title: item.repoPath,
        });
        const vaultPath = item.sourceNote?.vaultPath ?? item.sourceAsset?.vaultPath ?? '';
        if (vaultPath) {
          row.addClass('pm-list-item-hoverable');
          row.addEventListener('mouseenter', (event: MouseEvent) => {
            this.app.workspace.trigger?.('hover-link', {
              event,
              source: 'post-master',
              hoverParent: getPreviewParent(this),
              targetEl: nameEl,
              linktext: vaultPath,
              sourcePath: '',
            });
          });
        }
      }
    };

    renderGroup(t('batchGroupDeleteLabel'), 'trash-2', plan.toDelete, 'is-delete');
    renderGroup(t('batchGroupUpdateLabel'), 'refresh-cw', plan.toUpdate, 'is-update');
    renderGroup(t('batchGroupAddLabel'), 'plus-circle', plan.toAdd, 'is-add');

    const execProgress = createProgressWidget(contentEl, {
      initialText: '',
    });

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    const cancelBtn = btnRow.createEl('button', {
      text: t('cancelBtn'),
      attr: { type: 'button' },
    });
    cancelBtn.onclick = () => returnOrClose(this);

    const runBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      text: t('batchExecuteBtn', { count: totalActionable }),
      attr: { type: 'button' },
    });
    const hasConflicts = plan.warnings.some(({ type }) => type === 'duplicate_note' || type === 'duplicate_asset');
    runBtn.disabled = totalActionable === 0 || hasConflicts;
    if (hasConflicts) {
      runBtn.setText(t('batchResolveConflicts'));
    }

    runBtn.onclick = async () => {
      runBtn.disabled = true;
      cancelBtn.disabled = true;
      execProgress.show();
      try {
        const result = await this.plugin.syncEngine.executeBatchSync(plan, {
          includeDeletes: this.cleanRemoved,
          onProgress: (cur, tot, label) => {
            if (this.isClosed) return;
            execProgress.update(cur, tot, t('batchExecuting', { current: cur, total: tot, label }));
          },
        });
        if (this.isClosed) return;
        this.renderCompletionView(result);
      } catch (err: unknown) {
        if (this.isClosed) return;
        execProgress.hide();
        runBtn.disabled = false;
        cancelBtn.disabled = false;
        new Notice(err instanceof Error ? err.message : String(err));
      }
    };
  }

  private renderCompletionView({ added, updated, deleted, commitSha }: SyncExecutionSummary): void {
    if (this.isClosed) return;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    const t = this.plugin.t.bind(this.plugin);

    moduleHeading(this, contentEl, {
      titleKey: 'batchTitle',
      icon: 'cloud-upload',
    });

    const doneBox = contentEl.createDiv({ cls: 'pm-section-box pm-done-box' });

    const hero = doneBox.createDiv({ cls: 'pm-done-hero' });
    const badge = hero.createDiv({ cls: 'pm-done-badge' });
    setIcon(badge, 'check-circle-2');
    const heroText = hero.createDiv({ cls: 'pm-done-hero-text' });
    heroText.createDiv({ cls: 'pm-done-title', text: t('batchDoneTitle') });
    heroText.createDiv({
      cls: 'pm-done-sub',
      text: commitSha
        ? t('pushPendingDeploy', { sha: commitSha.slice(0, 7) })
        : t('batchDoneLocalSub'),
    });

    const statRow = doneBox.createDiv({ cls: 'pm-batch-stat-pills pm-batch-stat-pills-3' });
    const addPill = (cls: string, label: string, count: number) => {
      const pill = statRow.createDiv({ cls: `pm-batch-stat-pill ${cls}` });
      pill.createSpan({ cls: 'pm-batch-stat-num', text: String(count) });
      pill.createSpan({ cls: 'pm-batch-stat-label', text: label });
    };
    addPill(deleted > 0 ? 'is-delete' : 'is-muted', t('batchDoneDelete'), deleted);
    addPill(updated > 0 ? 'is-update' : 'is-muted', t('batchDoneUpdate'), updated);
    addPill(added > 0 ? 'is-add' : 'is-muted', t('batchDoneAdd'), added);

    const btnRow = contentEl.createDiv({ cls: 'pm-btn-row' });
    if (commitSha) {
      const { githubOwner, githubRepo } = this.plugin.settings;
      const commitLink = btnRow.createEl('a', {
        cls: 'pm-btn-link',
        href: `https://github.com/${encodeURIComponent(githubOwner.trim())}/${encodeURIComponent(githubRepo.trim())}/commit/${commitSha}`,
        attr: { target: '_blank', rel: 'noopener noreferrer' },
      });
      setIcon(commitLink.createSpan({ cls: 'pm-btn-icon-left' }), 'git-commit-horizontal');
      commitLink.createSpan({ text: t('viewCommit') });
    }
    const siteUrl = this.plugin.syncEngine.resolveEffectiveSiteUrl();
    if (siteUrl && /^https?:\/\//i.test(siteUrl) && siteUrl !== 'https://example.com') {
      const openBtn = btnRow.createEl('button', {
        attr: { type: 'button' },
      });
      setIcon(openBtn.createSpan({ cls: 'pm-btn-icon-left' }), 'external-link');
      openBtn.createSpan({ text: t('batchOpenSiteBtn') });
      openBtn.onclick = () => {
        window.open(siteUrl, '_blank', 'noopener,noreferrer');
      };
    }

    const closeBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      text: this.fromHub ? t('backBtn') : t('closeBtn'),
      attr: { type: 'button' },
    });
    closeBtn.onclick = () => returnOrClose(this);
  }
}
