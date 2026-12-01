import type PostMasterPlugin from '../main';
import {
  TEMPLATE_URL,
  TemplateConflict,
  type TemplateStatus,
} from '../core/template-updater';
import { settingRow, settingsLink } from './settings-layout';

const CONFLICT_LIST_LIMIT = 20;

function repoFileUrl(
  target: { owner: string; repo: string; branch: string; prefix: string },
  path: string,
): string {
  const encode = (value: string) => value.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}` +
    `/blob/${encode(target.branch)}/${encode(target.prefix + path)}`;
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
      shownTarget = targetKey();
      button.setDisabled(true).setButtonText(t('templateChecking'));
      if (refreshBtnEl) refreshBtnEl.disabled = true;
      description.setText(t('templateChecking'));
      const result = await plugin.templateUpdater.check(getTarget(), force);
      if (refreshBtnEl) refreshBtnEl.disabled = false;
      show(shownTarget === targetKey() ? result : { kind: 'unconfigured' });
    }

    button.onClick(async () => {
      const target = getTarget();
      const available = status;
      if (available.kind === 'available' && available.prUrl) {
        window.open(available.prUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      if (!target || targetKey() !== shownTarget || available.kind !== 'available') {
        await check(true);
        return;
      }

      button.setDisabled(true).setButtonText(t('templateCreating'));
      description.setText(t('templateCreating'));
      try {
        const prUrl = await plugin.templateUpdater.update(target, available.latest);
        show(shownTarget === targetKey() ? { ...available, prUrl } : { kind: 'unconfigured' });
      } catch (error) {
        status = { kind: 'failed', error: error instanceof Error ? error.message : String(error) };
        button.buttonEl.classList.remove('mod-cta');
        button.setDisabled(false).setButtonText(t('templateCheck'));
        description.empty();
        if (error instanceof TemplateConflict && target) {
          description.setText(t('templateConflict'));
          const list = description.createEl('ul', { cls: 'pm-template-conflicts' });
          for (const path of error.paths.slice(0, CONFLICT_LIST_LIMIT)) {
            const item = list.createEl('li');
            const href = repoFileUrl(target, path);
            settingsLink(item, path, href);
          }
          if (error.paths.length > CONFLICT_LIST_LIMIT) {
            list.createEl('li', {
              text: t('templateConflictMore', { count: error.paths.length - CONFLICT_LIST_LIMIT }),
            });
          }
        } else {
          description.setText(t('templateUpdateFailed', { error: status.error }));
        }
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
