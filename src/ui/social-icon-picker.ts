import { DEFAULT_SOCIAL_ICON_VIEW_BOX, getSocialIcon, LINK_ICON, SOCIAL_ICONS, type SocialIcon } from '../social-icons';

function showGlyph(element: HTMLElement, icon: SocialIcon): void {
  const { path, viewBox = DEFAULT_SOCIAL_ICON_VIEW_BOX } = icon;
  const image = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><path d="${path}"/></svg>`;
  element.style.maskImage = `url("data:image/svg+xml,${encodeURIComponent(image)}")`;
}

export function createSocialIconPicker(
  parent: HTMLElement,
  initialId: string,
  locale: 'zh' | 'en',
  label: string,
  onChange: (id: string) => void
): void {
  const nameOf = (icon: SocialIcon) => (locale === 'zh' && icon.nameZh) || icon.name;
  const picker = parent.createEl('details', { cls: 'pm-social-icon-picker' });
  const summary = picker.createEl('summary', { cls: 'pm-social-icon-summary' });
  const glyph = summary.createSpan({ cls: 'pm-social-icon-glyph', attr: { 'aria-hidden': 'true' } });
  const name = summary.createSpan({ cls: 'pm-social-icon-name' });
  const options = picker.createDiv({ cls: 'pm-social-icon-options' });

  const selected = getSocialIcon(initialId);
  const updateSummary = (icon?: SocialIcon) => {
    showGlyph(glyph, icon ?? LINK_ICON);
    name.setText(icon ? nameOf(icon) : initialId || label);
    summary.setAttribute('aria-label', icon || initialId ? `${label} ${name.textContent}` : label);
  };
  updateSummary(selected);

  const choices = selected && !SOCIAL_ICONS.includes(selected) ? [selected, ...SOCIAL_ICONS] : SOCIAL_ICONS;
  let selectedButton: HTMLButtonElement | undefined;
  const buttons = choices.map((icon) => {
    const option = options.createEl('button', {
      cls: 'pm-social-icon-option',
      attr: { type: 'button' },
    });
    if (icon === selected) {
      selectedButton = option;
      option.setAttribute('aria-current', 'true');
    }
    showGlyph(option.createSpan({ cls: 'pm-social-icon-glyph', attr: { 'aria-hidden': 'true' } }), icon);
    option.createSpan({ text: nameOf(icon) });
    option.onclick = () => {
      selectedButton?.removeAttribute('aria-current');
      selectedButton = option;
      option.setAttribute('aria-current', 'true');
      updateSummary(icon);
      summary.focus();
      picker.open = false;
      onChange(icon.id);
    };
    return option;
  });

  picker.addEventListener('focusout', (event) => {
    if (!picker.contains(event.relatedTarget as Node | null)) picker.open = false;
  });
  picker.onkeydown = (event) => {
    if (event.key === 'Escape' && picker.open) {
      event.preventDefault();
      event.stopPropagation();
      summary.focus();
      picker.open = false;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      picker.open = true;
      const current = buttons.findIndex((button) => button === event.target);
      const next = event.key === 'ArrowDown' ? current + 1 : (current < 0 ? buttons.length - 1 : current - 1);
      buttons[Math.max(0, Math.min(next, buttons.length - 1))].focus();
    }
  };
}
