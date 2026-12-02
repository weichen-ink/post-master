import { Notice, type App } from 'obsidian';
import type PostMasterPlugin from '../main';
import { PostMasterModal } from './modal';
import { moduleHeading } from './navigation';

export class OperationLogModal extends PostMasterModal {
  constructor(app: App, readonly plugin: PostMasterPlugin) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, plugin } = this;
    const t = plugin.t.bind(plugin);
    contentEl.empty();
    contentEl.addClass('pm-wizard-modal');
    moduleHeading(this, contentEl, { titleKey: 'opLogTitle', icon: 'scroll-text' });

    const entries = plugin.settings.operationLogs;
    if (!entries.length) {
      contentEl.createDiv({ cls: 'pm-section-box', text: t('opLogEmpty') });
      return;
    }

    const list = contentEl.createDiv({ cls: 'pm-scroll-list' });
    const dateFormat = new Intl.DateTimeFormat(plugin.locale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    });
    const lines = entries.map(({ timestamp, operation, status }) => {
      const time = dateFormat.format(timestamp);
      const name = t(`opLog_${operation}`);
      const result = t(`opLog_${status}`);
      const row = list.createDiv({ cls: 'pm-list-item pm-operation-log-item' });
      const detail = row.createDiv();
      detail.createEl('div', { cls: 'pm-operation-log-name', text: name });
      detail.createEl('div', { cls: 'pm-operation-log-status', text: result });
      row.createEl('time', {
        cls: 'pm-operation-log-time',
        text: time,
        attr: { datetime: new Date(timestamp).toISOString() },
      });
      return [time, name, result].join(' — ');
    });

    const text = lines.join('\n');
    const actions = contentEl.createDiv({ cls: 'pm-btn-row' });
    actions.createEl('button', { text: t('opLogCopy'), attr: { type: 'button' } }).onclick = async () => {
      const copied = await plugin.writeClipboardSafe(text);
      new Notice(t(copied ? 'opLogCopied' : 'opLogCopyFailed'));
    };
    actions.createEl('button', { text: t('opLogExport'), attr: { type: 'button' } }).onclick = () => {
      const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }));
      const link = actions.createEl('a', {
        attr: { href: url, download: 'post-master-debug.log', hidden: '' },
      });
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
