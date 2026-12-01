import { Modal, type App } from 'obsidian';
import { modalChrome, type HubNavigator, type NavigableModal } from './navigation';

export class PostMasterModal extends Modal implements NavigableModal {
  fromHub = false;
  detachedFromHub = false;
  headingEl: HTMLElement | null = null;
  hubAction: { title: string; icon: string } | null = null;
  homeHeading: HTMLElement | null = null;
  lastAction: HTMLButtonElement | null = null;
  hostNavigator: HubNavigator | null = null;
  returnToHub?: () => void;

  constructor(app: App) {
    super(app);
  }

  open(): void {
    modalChrome(this);
    super.open();
  }
}

export function returnOrClose(modal: PostMasterModal): void {
  if (modal.fromHub && modal.returnToHub) {
    modal.returnToHub();
    return;
  }
  modal.close();
}

export interface ProgressWidget {
  signal: AbortSignal;
  show(): void;
  hide(): void;
  abort(): void;
  update(current: number, total: number, label?: string): void;
}

export function createProgressWidget(
  parentEl: HTMLElement,
  opts: { initialText: string; cancelLabel?: string }
): ProgressWidget {
  const controller = new AbortController();
  const box = parentEl.createDiv({ cls: 'pm-section-box pm-progress-box' });
  box.style.display = 'none';

  const topRow = box.createDiv({ cls: 'pm-progress-top' });
  const statusSpan = topRow.createSpan({ cls: 'pm-progress-text', text: opts.initialText });

  if (opts.cancelLabel) {
    const cancelBtn = topRow.createEl('button', {
      cls: 'pm-mini-btn mod-warning',
      text: opts.cancelLabel,
      attr: { type: 'button' },
    });
    cancelBtn.onclick = () => {
      controller.abort();
      cancelBtn.disabled = true;
    };
  }

  const track = box.createDiv({ cls: 'pm-progress-wrap' });
  const bar = track.createDiv({ cls: 'pm-progress-bar' });

  return {
    signal: controller.signal,
    show() {
      box.style.display = 'block';
    },
    hide() {
      box.style.display = 'none';
    },
    abort() {
      controller.abort();
    },
    update(current: number, total: number, label = '') {
      const pct = Math.min(100, Math.round((current / Math.max(1, total)) * 100));
      bar.style.width = `${pct}%`;
      if (label) {
        statusSpan.setText(label);
      }
    },
  };
}
