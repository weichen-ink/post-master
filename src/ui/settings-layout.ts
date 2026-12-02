import { Setting } from 'obsidian';

export function prependEmoji(element: HTMLElement, emoji: string, settingEl?: HTMLElement): void {
  settingEl?.addClass('pm-settings-has-icon');
  element.prepend(element.createSpan({
    cls: 'pm-settings-emoji',
    text: emoji,
    attr: { 'aria-hidden': 'true' },
  }));
}

export function settingsHeading(parent: HTMLElement, title: string, emoji: string): void {
  const heading = new Setting(parent).setName(title).setHeading();
  heading.settingEl.addClass('pm-settings-heading-row', 'wm-settings-heading');
  heading.descEl.remove();
  prependEmoji(heading.nameEl, emoji);
}

export function settingsSection(parent: HTMLElement, title: string, emoji: string): HTMLElement {
  const section = parent.createDiv({ cls: 'pm-settings-nav-section' });
  settingsHeading(section, title, emoji);
  return section.createDiv({ cls: 'pm-settings-section wm-settings-group' });
}

export function settingRow(
  parent: HTMLElement,
  emoji: string,
  title: string,
  description?: string
): Setting {
  const setting = new Setting(parent).setName(title);
  if (description) setting.setDesc(description);
  prependEmoji(setting.nameEl, emoji, setting.settingEl);
  return setting;
}

export function settingsLink(parent: HTMLElement, text: string, href: string): HTMLAnchorElement {
  return parent.createEl('a', { text, href, attr: { target: '_blank', rel: 'noopener noreferrer' } });
}
