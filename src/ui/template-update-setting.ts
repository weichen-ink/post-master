import { Notice, setIcon } from 'obsidian';
import type PostMasterPlugin from '../main';
import {
  TEMPLATE_URL,
  TemplatePathBlocked,
  TemplatePreviewExpired,
  VERSION_FILE,
  type TemplateFileChange,
  type TemplateStatus,
  type TemplateUpdatePreview,
} from '../core/template-updater';
import type { GitHubApiClient } from '../core/github-client';
import { renderDiffScrollList, type DiffListBadge, type DiffListItem } from './diff-list';
import { settingRow, settingsLink } from './settings-layout';
import { PostMasterModal, returnOrClose } from './modal';
import { moduleHeading, type HubNavigator } from './navigation';

type AvailableUpdate = Extract<TemplateStatus, { kind: 'available' }>;

function getTarget(plugin: PostMasterPlugin): GitHubApiClient | null {
  return plugin.syncEngine.hasGitHubConfig() ? plugin.syncEngine.createGitHubClient() : null;
}

function targetKey(target: GitHubApiClient | null): string | null {
  return target && JSON.stringify([target.owner, target.repo, target.branch, target.prefix]);
}

function encodeRepoSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function splitFilePath(path: string): { name: string; dir: string } {
  const idx = path.lastIndexOf('/');
  if (idx === -1) return { name: path, dir: '' };
  return { name: path.slice(idx + 1), dir: path.slice(0, idx + 1) };
}

class TemplateUpdateModal extends PostMasterModal {
  private active = false;

  constructor(
    readonly plugin: PostMasterPlugin,
    private readonly target: GitHubApiClient,
    private readonly update: AvailableUpdate,
    private readonly onStatus: (status: TemplateStatus) => void,
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    this.active = true;
    this.modalEl.addClass('pm-template-dialog');
    this.contentEl.addClass('pm-wizard-modal');
    if (this.update.prUrl) this.showResult(this.update.prUrl);
    else void this.loadPreview();
  }

  onClose(): void {
    this.active = false;
    this.modalEl.removeClass('pm-template-dialog');
    this.contentEl.empty();
  }

  private heading(showVersions = true): void {
    this.contentEl.empty();
    const row = moduleHeading(this, this.contentEl, { titleKey: 'templateUpdateTitle', icon: 'refresh-cw' });
    if (showVersions) {
      const verFlow = row.createSpan({ cls: 'pm-tpl-ver-flow' });
      verFlow.createSpan({ cls: 'pm-tpl-ver-pill is-from', text: this.update.installed });
      setIcon(verFlow.createSpan({ cls: 'pm-tpl-ver-arrow', attr: { 'aria-hidden': 'true' } }), 'arrow-right');
      verFlow.createSpan({ cls: 'pm-tpl-ver-pill is-to', text: this.update.latest.version });
    }
  }

  private currentTarget(): GitHubApiClient {
    const target = getTarget(this.plugin);
    if (!target || targetKey(target) !== targetKey(this.target)) throw new TemplatePreviewExpired();
    return target;
  }

  private async loadPreview(): Promise<void> {
    this.showProgress('templatePreparing');
    try {
      const preview = await this.plugin.templateUpdater.preview(this.currentTarget(), this.update.latest);
      if (preview.kind === 'pending') this.showResult(preview.prUrl);
      else if (this.active) {
        this.currentTarget();
        this.showPreview(preview);
      }
    } catch (error) {
      this.showError(error, 'templatePreviewFailed', () => this.loadPreview());
    }
  }

  private showProgress(key: 'templatePreparing' | 'templateCreating'): void {
    this.heading();
    this.contentEl.createDiv({ cls: 'pm-section-box pm-progress-text', text: this.plugin.t(key), attr: { role: 'status' } });
  }

  private resolveFileBadge(path: string): DiffListBadge {
    const t = this.plugin.t.bind(this.plugin);
    if (path.endsWith('.css') || path.startsWith('src/styles/')) {
      return { cls: 'pm-tag-asset', text: t('templateTagStyle') };
    }
    if (path.startsWith('src/components/') || path.startsWith('src/layouts/') || path.startsWith('src/pages/')) {
      return { cls: 'pm-tag-post', text: t('templateTagUi') };
    }
    if (path.startsWith('scripts/') || path.startsWith('src/plugins/') || path.startsWith('src/utils/')) {
      return { cls: 'pm-tag-book', text: t('templateTagScript') };
    }
    return { cls: 'pm-tag-page', text: t('templateTagConfig') };
  }

  private openExternalUrl(href: string): void {
    const anchor = this.contentEl.ownerDocument.createElement('a');
    anchor.href = href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    this.contentEl.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  private showPreview(preview: TemplateUpdatePreview): void {
    const t = this.plugin.t.bind(this.plugin);
    const { latest, files } = preview;

    const repository = `https://github.com/${encodeURIComponent(this.target.owner)}/${encodeURIComponent(this.target.repo)}`;
    const toEntry = (file: TemplateFileChange): DiffListItem => {
      const isVersionFile = file.path === VERSION_FILE;
      const { name, dir } = splitFilePath(file.path);
      const inspectHref = file.kind === 'removed'
        ? `${repository}/blob/${preview.snapshot.commitSha}/${encodeRepoSegments(file.change.path)}`
        : `${TEMPLATE_URL}/blob/${encodeURIComponent(latest.tag)}/${encodeRepoSegments(file.path)}`;

      return {
        badge: this.resolveFileBadge(file.path),
        name,
        reason: file.customized ? t('templateCustomFile') : undefined,
        path: isVersionFile ? t('templateFileMetaBadge') : (dir ? file.path : ''),
        onClick: isVersionFile ? undefined : () => this.openExternalUrl(inspectHref),
      };
    };

    const byKind = (kind: TemplateFileChange['kind']) =>
      files
        .filter((file) => file.kind === kind)
        .sort((a, b) => Number(a.path === VERSION_FILE) - Number(b.path === VERSION_FILE) || a.path.localeCompare(b.path))
        .map(toEntry);

    const removed = byKind('removed');
    const modified = byKind('modified');
    const added = byKind('added');

    this.heading(true);

    // 1. Summary card — identical visual system to BatchSyncModal (.pm-batch-summary-card)
    const summaryBox = this.contentEl.createDiv({ cls: 'pm-section-box pm-batch-summary-card' });
    const statRow = summaryBox.createDiv({ cls: 'pm-batch-stat-pills pm-batch-stat-pills-3' });
    const addPill = (cls: string, label: string, count: number) => {
      const pill = statRow.createDiv({ cls: `pm-batch-stat-pill ${cls}` });
      pill.createSpan({ cls: 'pm-batch-stat-num', text: String(count) });
      pill.createSpan({ cls: 'pm-batch-stat-label', text: label });
    };
    addPill(removed.length > 0 ? 'is-delete' : 'is-muted', t('batchStatDelete'), removed.length);
    addPill(modified.length > 0 ? 'is-update' : 'is-muted', t('batchStatUpdate'), modified.length);
    addPill(added.length > 0 ? 'is-add' : 'is-muted', t('batchStatAdd'), added.length);

    const subRow = summaryBox.createDiv({ cls: 'pm-batch-summary-sub pm-tpl-summary-sub' });
    subRow.createSpan({ text: t('templatePreviewDescription') });
    const notesUrl = TEMPLATE_URL + '/releases/tag/' + encodeURIComponent(latest.tag);
    const notesLink = settingsLink(subRow, t('templateReleaseNotes'), notesUrl);
    notesLink.addClass('pm-tpl-notes-link');
    setIcon(notesLink.createSpan({ cls: 'pm-tpl-link-icon', attr: { 'aria-hidden': 'true' } }), 'external-link');

    // 2. Shared diff scroll list — identical to BatchSyncModal
    renderDiffScrollList(this.contentEl, [
      { tone: 'is-delete', title: t('batchGroupDelete', { count: removed.length }), items: removed },
      { tone: 'is-update', title: t('batchGroupUpdate', { count: modified.length }), items: modified },
      { tone: 'is-add', title: t('batchGroupAdd', { count: added.length }), items: added },
    ]);

    // 3. Standard right-aligned footer button row — identical to BatchSyncModal
    const row = this.actions(this.fromHub ? 'backBtn' : 'cancelBtn');
    const confirm = row.createEl('button', {
      cls: 'mod-cta',
      text: t('templateCreatePR'),
      attr: { type: 'button' },
    });
    confirm.onclick = () => void this.createPullRequest(preview);
  }

  private actions(closeKey: 'cancelBtn' | 'closeBtn' | 'backBtn' = 'closeBtn'): HTMLElement {
    const row = this.contentEl.createDiv({ cls: 'pm-btn-row' });
    row.createEl('button', { text: this.plugin.t(closeKey), attr: { type: 'button' } }).onclick = () => returnOrClose(this);
    return row;
  }

  private async createPullRequest(preview: TemplateUpdatePreview): Promise<void> {
    this.showProgress('templateCreating');
    try {
      const prUrl = await this.plugin.templateUpdater.update(this.currentTarget(), preview);
      this.showResult(prUrl);
    } catch (error) {
      this.showError(error, 'templateUpdateFailed', () => this.showPreview(preview));
    }
  }

  private showResult(prUrl: string): void {
    this.onStatus({ ...this.update, prUrl });
    if (!this.active) return;
    this.heading();
    const t = this.plugin.t.bind(this.plugin);
    const result = this.contentEl.createDiv({ cls: 'pm-section-box pm-done-box', attr: { role: 'status' } });
    const hero = result.createDiv({ cls: 'pm-done-hero' });
    setIcon(hero.createDiv({ cls: 'pm-done-badge', attr: { 'aria-hidden': 'true' } }), 'check-circle-2');
    const copy = hero.createDiv({ cls: 'pm-done-hero-text' });
    const number = new URL(prUrl).pathname.split('/').pop() || '';
    copy.createDiv({ cls: 'pm-done-title', text: t('templateResultTitle', { number }) });
    copy.createDiv({ cls: 'pm-done-sub', text: t('templateResultDescription', { latest: this.update.latest.version, branch: this.target.branch }) });

    const btnRow = this.actions(this.fromHub ? 'backBtn' : 'closeBtn');
    const recheckBtn = btnRow.createEl('button', {
      text: t('templateRecheckMerged'),
      attr: { type: 'button' },
    });
    recheckBtn.onclick = async () => {
      recheckBtn.disabled = true;
      try {
        const latestStatus = await this.plugin.templateUpdater.check(getTarget(this.plugin), true);
        if (!this.active) return;
        this.onStatus(latestStatus);
        if (latestStatus.kind === 'current') {
          new Notice(t('templateHubUpToDateNotice', { installed: latestStatus.installed }));
          returnOrClose(this);
          return;
        }
        new Notice(t('templateStillPendingNotice'));
      } finally {
        if (recheckBtn.isConnected) recheckBtn.disabled = false;
      }
    };

    const link = settingsLink(btnRow, t('templateReview'), prUrl);
    link.addClass('pm-btn-link', 'is-cta');
    setIcon(link.createSpan({ cls: 'pm-tpl-inspect-icon', attr: { 'aria-hidden': 'true' } }), 'external-link');
    link.focus();
  }

  private showError(
    error: unknown,
    key: 'templatePreviewFailed' | 'templateUpdateFailed',
    retry: () => void,
  ): void {
    const expired = error instanceof TemplatePreviewExpired;
    if (expired) void this.plugin.templateUpdater.check(getTarget(this.plugin), true).then(this.onStatus);
    if (!this.active) return;
    this.heading();
    const t = this.plugin.t.bind(this.plugin);
    const message = this.contentEl.createDiv({ cls: 'pm-section-box pm-warn-box', attr: { role: 'alert' } });
    if (expired) {
      message.setText(t('templatePreviewExpired'));
    } else if (error instanceof TemplatePathBlocked) {
      message.createEl('p', { text: t('templatePathBlocked') });
      const list = message.createEl('ul');
      for (const path of error.paths) list.createEl('li', { text: path });
    } else {
      message.setText(t(key, { error: error instanceof Error ? error.message : String(error) }));
    }
    const row = this.actions(this.fromHub ? 'backBtn' : 'closeBtn');
    if (!expired) row.createEl('button', { text: t('templateRetry'), attr: { type: 'button' } }).onclick = retry;
  }
}

function bindTemplateUpdate(
  plugin: PostMasterPlugin,
  button: HTMLButtonElement,
  render: (status: TemplateStatus, checking: boolean) => void,
  nav?: HubNavigator,
  onUnconfiguredClick?: () => void,
): () => Promise<void> {
  let status: TemplateStatus = { kind: 'unconfigured' };
  let key = targetKey(getTarget(plugin));
  const active = () => button.isConnected && (!nav || nav.active);

  async function check(force = false, notifyIfCurrent = false): Promise<void> {
    const target = getTarget(plugin);
    const checkedKey = targetKey(target);
    key = checkedKey;
    if (!target) {
      status = { kind: 'unconfigured' };
      button.disabled = false;
      render(status, false);
      return;
    }
    button.disabled = true;
    render(status, true);
    const result = await plugin.templateUpdater.check(target, force, nav ? 60_000 : undefined);
    if (!active()) return;
    button.disabled = false;
    status = checkedKey === targetKey(getTarget(plugin)) ? result : { kind: 'unconfigured' };
    render(status, false);
    if (notifyIfCurrent && status.kind === 'current') {
      new Notice(plugin.t('templateHubUpToDateNotice', { installed: status.installed }));
    }
  }

  button.onclick = async () => {
    if (button.disabled || nav?.busy || nav?.child) return;
    const target = getTarget(plugin);
    if (!target) {
      if (onUnconfiguredClick) {
        onUnconfiguredClick();
        return;
      }
      await check(true);
      return;
    }
    if (targetKey(target) !== key || status.kind !== 'available') {
      await check(true, Boolean(nav));
      return;
    }
    const openedKey = key;
    const modal = new TemplateUpdateModal(plugin, target, status, (result) => {
      if (!active() || openedKey !== targetKey(getTarget(plugin))) return;
      status = result;
      render(status, false);
    });
    if (nav) {
      nav.host.lastAction = button;
      nav.host.currentAction = { title: plugin.t('templateUpdateTitle'), icon: 'refresh-cw' };
      await nav.show(modal);
    } else {
      modal.open();
    }
  };

  void check();
  return () => check(true);
}

export function renderTemplateUpdateSetting(parent: HTMLElement, plugin: PostMasterPlugin): void {
  const t = plugin.t.bind(plugin);
  const setting = settingRow(parent, '🔄', t('templateUpdateTitle'));
  const description = setting.descEl;
  description.setAttribute('role', 'status');
  let refresh: HTMLButtonElement;
  let check: () => Promise<void>;

  setting.addButton((component) => {
    const button = component.buttonEl;
    button.addClass('pm-template-update');
    check = bindTemplateUpdate(plugin, button, (status, checking) => {
      button.removeClass('mod-cta');
      button.setText(t(checking ? 'templateChecking' : 'templateCheck'));
      refresh?.addClass('pm-hidden');
      if (checking) {
        description.setText(t('templateChecking'));
        return;
      }
      switch (status.kind) {
        case 'available': {
          const values = { installed: status.installed, latest: status.latest.version };
          description.setText(t(status.prUrl ? 'templateReviewPending' : 'templateAvailable', values));
          button.setText(t(status.prUrl ? 'templateViewPR' : 'templateUpdateTo', values));
          button.addClass('mod-cta');
          refresh?.removeClass('pm-hidden');
          break;
        }
        case 'current': description.setText(t('templateCurrent', { installed: status.installed })); break;
        case 'unknown': description.setText(t('templateUnknown', { latest: status.latest.version })); break;
        case 'no-release': description.setText(t('templateNoRelease')); break;
        case 'failed': description.setText(t('templateCheckFailed', { error: status.error })); break;
        default: description.setText(t('templateConnect'));
      }
    });
  });
  setting.addButton((component) => {
    refresh = component.buttonEl;
    refresh.addClass('pm-hidden', 'pm-template-recheck');
    refresh.setAttribute('aria-label', t('templateCheck'));
    refresh.title = t('templateCheck');
    component.setIcon('refresh-cw').onClick(() => { void check(); });
  });
}

const HUB_TEMPLATE_STATE_CLASSES = [
  'is-update',
  'is-pending',
  'is-current',
  'is-checking',
  'is-muted',
  'is-offline',
] as const;

export function renderHubTemplateUpdate(
  parent: HTMLElement,
  plugin: PostMasterPlugin,
  nav: HubNavigator,
  onUnconfiguredClick?: () => void,
): void {
  const t = plugin.t.bind(plugin);
  const slot = parent.createSpan({ cls: 'pm-hub-status-slot' });
  const button = slot.createEl('button', {
    cls: 'pm-hub-status is-muted',
    attr: { type: 'button' },
  });
  const indicator = button.createSpan({ cls: 'pm-hub-status-indicator', attr: { 'aria-hidden': 'true' } });
  const label = button.createSpan({ cls: 'pm-hub-status-label' });

  const setIndicatorDot = () => {
    indicator.empty();
    indicator.removeClass('is-icon', 'is-spinning');
    indicator.createSpan({ cls: 'pm-hub-status-dot' });
  };
  const setIndicatorIcon = (icon: string, spinning = false) => {
    indicator.empty();
    indicator.addClass('is-icon');
    if (spinning) indicator.addClass('is-spinning');
    else indicator.removeClass('is-spinning');
    setIcon(indicator, icon);
  };

  bindTemplateUpdate(
    plugin,
    button,
    (status, checking) => {
      button.removeClass(...HUB_TEMPLATE_STATE_CLASSES);
      if (checking) {
        button.addClass('is-checking');
        setIndicatorIcon('refresh-cw', true);
        label.setText(t('templateHubChecking'));
        button.title = t('templateChecking');
        return;
      }
      switch (status.kind) {
        case 'available': {
          const values = { installed: status.installed, latest: status.latest.version };
          if (status.prUrl) {
            button.addClass('is-pending');
            setIndicatorIcon('git-pull-request');
            label.setText(t('templateHubPending'));
            button.title = t('templateReviewPending', values);
          } else {
            button.addClass('is-update');
            setIndicatorIcon('arrow-up-circle');
            label.setText(t('templateHubAvailable', values));
            button.title = t('templateHubVersions', values);
          }
          break;
        }
        case 'current':
          button.addClass('is-current');
          setIndicatorIcon('check');
          label.setText(t('templateHubCurrent', { installed: status.installed }));
          button.title = t('templateHubCurrentHint', { installed: status.installed });
          break;
        case 'unknown':
          button.addClass('is-muted');
          setIndicatorDot();
          label.setText(t('templateHubUnknown'));
          button.title = t('templateUnknown', { latest: status.latest.version });
          break;
        case 'no-release':
          button.addClass('is-muted');
          setIndicatorDot();
          label.setText(t('templateHubNoRelease'));
          button.title = t('templateNoRelease');
          break;
        case 'failed':
          button.addClass('is-offline');
          setIndicatorDot();
          label.setText(t('templateHubFailed'));
          button.title = t('templateCheckFailed', { error: status.error });
          break;
        default:
          button.addClass('is-muted');
          setIndicatorDot();
          label.setText(t('templateHubNoRemote'));
          button.title = t('templateHubNoRemoteHint');
          break;
      }
    },
    nav,
    onUnconfiguredClick,
  );
}
