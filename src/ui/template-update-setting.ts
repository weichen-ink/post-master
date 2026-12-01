import type PostMasterPlugin from '../main';
import {
  TEMPLATE_URL,
  TemplateConflict,
  type TemplateStatus,
} from '../core/template-updater';
import { settingRow, settingsLink } from './settings-layout';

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

  setting.addButton((button) => {
    button.buttonEl.addClass('pm-template-update');
    function show(result: TemplateStatus): void {
      status = result;
      description.empty();
      button.buttonEl.classList.remove('mod-cta');
      button.setDisabled(false).setButtonText(t('templateCheck'));
      switch (result.kind) {
        case 'available': {
          const values = { installed: result.installed, latest: result.latest.version };
          if (result.prUrl) {
            description.setText(t('templateReviewPending', values));
            settingsLink(description.createDiv(), t('templateReview'), result.prUrl);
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
      description.setText(t('templateChecking'));
      const result = await plugin.templateUpdater.check(getTarget(), force);
      show(shownTarget === targetKey() ? result : { kind: 'unconfigured' });
    }

    button.onClick(async () => {
      const target = getTarget();
      const available = status;
      if (!target || targetKey() !== shownTarget || available.kind !== 'available' || available.prUrl) {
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
        description.setText(error instanceof TemplateConflict
          ? t('templateConflict', { paths: error.paths.join(', ') })
          : t('templateUpdateFailed', { error: status.error }));
      }
    });

    void check();
  });
}
