import type PostMasterPlugin from '../main';
import {
  TEMPLATE_URL,
  TemplatePathBlocked,
  TemplatePreviewExpired,
  type TemplateStatus,
  type TemplateUpdatePreview,
} from '../core/template-updater';
import type { GitHubApiClient } from '../core/github-client';
import { settingRow, settingsLink } from './settings-layout';
import { PostMasterModal } from './modal';
import { moduleHeading } from './navigation';

class TemplateUpdateModal extends PostMasterModal {
  constructor(
    readonly plugin: PostMasterPlugin,
    private readonly target: GitHubApiClient,
    private readonly preview: TemplateUpdatePreview,
    private readonly confirmUpdate: () => Promise<void>,
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const t = this.plugin.t.bind(this.plugin);
    const { installed, latest, files, snapshot } = this.preview;
    const customized = files.filter((file) => file.customized);
    const defaults = files.filter((file) => !file.customized);
    this.contentEl.empty();
    this.contentEl.addClass('pm-wizard-modal');
    moduleHeading(this, this.contentEl, { titleKey: 'templatePreviewTitle', icon: 'refresh-cw' });
    this.contentEl.createEl('p', {
      text: t('templatePreviewDescription', { installed, latest: latest.version, branch: this.target.branch }),
    });

    const fileList = this.contentEl.createDiv({ cls: 'pm-scroll-list pm-template-files' });
    const actions = { added: 'templateFileAdd', modified: 'templateFileReplace', removed: 'templateFileRemove' } as const;
    const repository = `https://github.com/${encodeURIComponent(this.target.owner)}/${encodeURIComponent(this.target.repo)}`;
    const renderFiles = (parent: HTMLElement, changes: TemplateUpdatePreview['files']) => {
      const list = parent.createEl('ul');
      for (const file of changes) {
        const row = list.createEl('li');
        row.createSpan({ text: t(actions[file.kind]) + ' · ' });
        if (file.kind === 'added') {
          row.createSpan({ text: file.path });
        } else {
          const path = file.change.path.split('/').map(encodeURIComponent).join('/');
          settingsLink(row, file.path, `${repository}/blob/${snapshot.commitSha}/${path}`);
        }
      }
    };

    if (customized.length) {
      fileList.createEl('strong', { text: t('templateCustomFiles', { count: customized.length }) });
      renderFiles(fileList, customized);
    }
    if (defaults.length) {
      const details = fileList.createEl('details');
      details.open = customized.length === 0;
      details.createEl('summary', { text: t('templateStandardFiles', { count: defaults.length }) });
      renderFiles(details, defaults);
    }

    const row = this.contentEl.createDiv({ cls: 'pm-btn-row' });
    row.createEl('button', { text: t('cancelBtn'), attr: { type: 'button' } }).onclick = () => this.close();
    const confirm = row.createEl('button', {
      cls: 'mod-cta',
      text: t(customized.length ? 'templateConfirmReplace' : 'templateCreatePR'),
      attr: { type: 'button' },
    });
    confirm.onclick = async () => {
      confirm.disabled = true;
      this.close();
      await this.confirmUpdate();
    };
  }
}

export function renderTemplateUpdateSetting(parent: HTMLElement, plugin: PostMasterPlugin): void {
  const t = plugin.t.bind(plugin);
  const setting = settingRow(parent, '🔄', t('templateUpdateTitle'));
  const description = setting.descEl;
  description.setAttribute('role', 'status');
  description.setAttribute('aria-live', 'polite');

  const getTarget = () => plugin.syncEngine.hasGitHubConfig() ? plugin.syncEngine.createGitHubClient() : null;
  const targetKey = () => {
    const target = getTarget();
    return target && JSON.stringify([target.owner, target.repo, target.branch, target.prefix]);
  };
  let shownTarget: string | null = null;
  let status: TemplateStatus = { kind: 'unconfigured' };
  let refreshBtnEl: HTMLButtonElement | null = null;

  setting.addButton((button) => {
    button.buttonEl.addClass('pm-template-update');

    function show(result: TemplateStatus): void {
      status = result;
      description.empty();
      button.buttonEl.classList.remove('mod-cta');
      button.setDisabled(false).setButtonText(t('templateCheck'));
      if (refreshBtnEl) refreshBtnEl.addClass('pm-hidden');
      switch (result.kind) {
        case 'available': {
          const values = { installed: result.installed, latest: result.latest.version };
          if (result.prUrl) {
            description.setText(t('templateReviewPending', values));
            button.setButtonText(t('templateReview')).setCta();
            if (refreshBtnEl) refreshBtnEl.removeClass('pm-hidden');
            break;
          }
          description.setText(t('templateAvailable', values));
          settingsLink(description.createDiv(), t('templateReleaseNotes'),
            TEMPLATE_URL + '/releases/tag/' + encodeURIComponent(result.latest.tag));
          button.setButtonText(t('templateUpdateTo', values)).setCta();
          break;
        }
        case 'current':
          description.setText(t('templateCurrent', { installed: result.installed }));
          break;
        case 'unknown':
          description.setText(t('templateUnknown', { latest: result.latest.version }));
          break;
        case 'no-release':
          description.setText(t('templateNoRelease'));
          break;
        case 'failed':
          description.setText(t('templateCheckFailed', { error: result.error }));
          break;
        default:
          description.setText(t('templateConnect'));
      }
    }

    async function check(force = false): Promise<void> {
      const checkedTarget = targetKey();
      shownTarget = checkedTarget;
      button.setDisabled(true).setButtonText(t('templateChecking'));
      if (refreshBtnEl) refreshBtnEl.disabled = true;
      description.setText(t('templateChecking'));
      const result = await plugin.templateUpdater.check(getTarget(), force);
      if (refreshBtnEl) refreshBtnEl.disabled = false;
      show(checkedTarget === targetKey() ? result : { kind: 'unconfigured' });
    }

    async function showError(error: unknown, key: 'templatePreviewFailed' | 'templateUpdateFailed'): Promise<void> {
      if (error instanceof TemplatePreviewExpired) {
        await check(true);
        description.createDiv({ text: t('templatePreviewExpired') });
      } else if (error instanceof TemplatePathBlocked) {
        description.createDiv({ text: t('templatePathBlocked') });
        const list = description.createEl('ul', { cls: 'pm-template-conflicts' });
        for (const path of error.paths) list.createEl('li', { text: path });
      } else {
        description.createDiv({ text: t(key, { error: error instanceof Error ? error.message : String(error) }) });
      }
    }

    button.onClick(async () => {
      const target = getTarget();
      const key = targetKey();
      const available = status;
      if (!target || key !== shownTarget || available.kind !== 'available') {
        await check(true);
        return;
      }
      if (available.prUrl) {
        window.open(available.prUrl, '_blank', 'noopener,noreferrer');
        return;
      }

      button.setDisabled(true).setButtonText(t('templatePreparing'));
      description.setText(t('templatePreparing'));
      try {
        const preview = await plugin.templateUpdater.preview(target, available.latest);
        if (key !== targetKey()) {
          await check(true);
          return;
        }
        if (preview.kind === 'pending') {
          show({ ...available, prUrl: preview.prUrl });
          return;
        }
        show(available);
        new TemplateUpdateModal(plugin, target, preview, async () => {
          const currentTarget = getTarget();
          if (!currentTarget || key !== targetKey()) {
            await showError(new TemplatePreviewExpired(), 'templateUpdateFailed');
            return;
          }
          button.setDisabled(true).setButtonText(t('templateCreating'));
          description.setText(t('templateCreating'));
          try {
            const prUrl = await plugin.templateUpdater.update(currentTarget, preview);
            show(key === targetKey() ? { ...available, prUrl } : { kind: 'unconfigured' });
          } catch (error) {
            show(key === targetKey() ? available : { kind: 'unconfigured' });
            await showError(error, 'templateUpdateFailed');
          }
        }).open();
      } catch (error) {
        show(key === targetKey() ? available : { kind: 'unconfigured' });
        await showError(error, 'templatePreviewFailed');
      }
    });

    setting.addButton((recheckBtn) => {
      refreshBtnEl = recheckBtn.buttonEl;
      recheckBtn.buttonEl.addClass('pm-hidden', 'pm-template-recheck');
      recheckBtn.buttonEl.setAttribute('aria-label', t('templateCheck'));
      recheckBtn.buttonEl.setAttribute('title', t('templateCheck'));
      recheckBtn.setIcon('refresh-cw').onClick(async () => {
        await check(true);
      });
    });

    void check();
  });
}
