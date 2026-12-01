export interface DiffListBadge {
  cls: string;
  text: string;
}

export interface DiffListItem {
  badge?: DiffListBadge;
  name: string;
  reason?: string;
  path: string;
  dimmed?: boolean;
  renderRight?: (container: HTMLElement) => void;
  onHover?: (event: MouseEvent, rowEl: HTMLElement, nameEl: HTMLElement) => void;
  onLeave?: (event: MouseEvent, rowEl: HTMLElement) => void;
  onClick?: (event: MouseEvent) => void;
}

export interface DiffListGroup {
  tone: 'is-delete' | 'is-update' | 'is-add' | 'is-conflict';
  title: string;
  items: DiffListItem[];
}

/**
 * Shared file-change scroll list used by BatchSyncModal and TemplateUpdateModal.
 */
export function renderDiffScrollList(parent: HTMLElement, groups: DiffListGroup[]): HTMLElement {
  const listBox = parent.createDiv({ cls: 'pm-scroll-list' });
  for (const group of groups) {
    if (group.items.length === 0) continue;
    const header = listBox.createDiv({ cls: `pm-diff-group-header ${group.tone}`, text: group.title });
    header.setAttribute('role', 'heading');

    for (const item of group.items) {
      const interactive = Boolean(item.onHover || item.onClick);
      const row = listBox.createDiv({
        cls: [
          'pm-list-item',
          interactive ? 'pm-list-item-hoverable' : '',
          item.dimmed ? 'is-dimmed' : '',
        ].filter(Boolean).join(' '),
      });

      const left = row.createDiv({ cls: 'pm-list-item-left' });
      if (item.badge) {
        left.createSpan({ cls: `pm-tag ${item.badge.cls}`, text: item.badge.text });
      }
      const nameEl = left.createSpan({ cls: 'pm-list-item-name', text: item.name, attr: { title: item.path } });
      if (item.reason) {
        left.createSpan({ cls: 'pm-list-item-reason', text: item.reason });
      }

      if (item.renderRight) {
        item.renderRight(row);
      } else {
        row.createSpan({
          cls: 'pm-list-item-path',
          text: item.path,
          title: item.path,
        });
      }

      if (item.onHover) {
        row.addEventListener('mouseenter', (event: MouseEvent) => item.onHover!(event, row, nameEl));
      }
      if (item.onLeave) {
        row.addEventListener('mouseleave', (event: MouseEvent) => item.onLeave!(event, row));
      }
      if (item.onClick) {
        row.addEventListener('click', (event: MouseEvent) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('button, a, input, label')) return;
          item.onClick!(event);
        });
      }
    }
  }
  return listBox;
}
