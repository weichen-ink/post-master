import { setDemoIcon as setIcon } from './icons.mjs';
export { setIcon };

const $ = (id) => document.getElementById(id);

function addElement(tag, options = {}) {
  const element = document.createElement(tag);
  const { cls, text, attr, ...properties } = typeof options === 'string' ? { cls: options } : options;
  if (cls) element.className = Array.isArray(cls) ? cls.join(' ') : cls;
  if (text !== undefined) element.setText(text);
  for (const [key, value] of Object.entries(attr || {})) {
    if (value !== null && value !== false) element.setAttribute(key, value === true ? '' : String(value));
  }
  Object.assign(element, properties);
  this.append(element);
  return element;
}

Object.assign(HTMLElement.prototype, {
  createEl: addElement,
  createDiv(options) { return this.createEl('div', options); },
  createSpan(options) { return this.createEl('span', options); },
  empty() { this.replaceChildren(); },
  setText(value) { this.replaceChildren(value); },
  addClass(...classes) { this.classList.add(...classes); },
  removeClass(...classes) { this.classList.remove(...classes); },
});

export class Component {
  load() {}
  unload() {}
  register() {}
  registerEvent() {}
}
export class MarkdownRenderChild extends Component {
  constructor(containerEl) {
    super();
    this.containerEl = containerEl;
  }
}
export class MarkdownRenderer {
  static async render(_app, markdown, element) {
    element.textContent = markdown;
  }
}
export class MarkdownView {}
// The source editor uses the renderer's fallback when the native menu is unavailable.
export const Menu = undefined;
export const editorLivePreviewField = null;
export const editorInfoField = null;

export class TFile {
  constructor(path, size) {
    this.path = path;
    this.name = path.split('/').pop();
    const dot = this.name.lastIndexOf('.');
    this.basename = this.name.slice(0, dot);
    this.extension = this.name.slice(dot + 1);
    this.stat = { size, ctime: 0, mtime: 0 };
  }
}

export class Plugin extends Component {
  constructor(app, manifest) {
    super();
    this.app = app;
    this.manifest = manifest;
  }
  async loadData() { return this.app.data; }
  async saveData(data) {
    this.app.data = structuredClone(data);
    this.app.persist();
  }
  addRibbonIcon(icon, title, action) {
    const button = $('ribbon').createEl('button', { type: 'button', text: title });
    button.onclick = action;
    return button;
  }
  addCommand(command) { this.app.commands.commands[`${this.manifest.id}:${command.id}`] = command; }
  addSettingTab(tab) { this.app.settingTab = tab; }
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
}
export class Notice {
  constructor(message, duration = 5000) {
    this.element = $('notices').createDiv({ cls: 'demo-notice', text: message });
    if (duration > 0) setTimeout(() => this.hide(), duration);
  }
  hide() { this.element.remove(); }
}
export class Modal {
  constructor(app) {
    this.app = app;
    this.containerEl = document.createElement('div');
    this.containerEl.className = 'modal-container';
    this.modalEl = this.containerEl.createDiv({ cls: 'modal', attr: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Post Master' } });
    this.titleEl = this.modalEl.createDiv({ cls: 'modal-title' });
    this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' });
    this.scope = { register: (_modifiers, key, handler) => { if (key === 'Escape') this.escape = handler; } };
    this.onKeydown = (event) => {
      if (event.defaultPrevented || $('modals').lastElementChild !== this.containerEl) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (this.escape?.(event) !== false) this.close();
      } else if (event.key === 'Tab') {
        const controls = [...this.modalEl.querySelectorAll('button, input, select, textarea, a[href]')]
          .filter((element) => !element.disabled && element.getClientRects().length);
        const first = controls[0];
        const last = controls.at(-1);
        if (!first) return;
        const active = document.activeElement;
        if (!this.modalEl.contains(active) || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
  }
  open() {
    this.focusBefore = document.activeElement;
    $('modals').append(this.containerEl);
    document.addEventListener('keydown', this.onKeydown);
    Promise.resolve(this.onOpen()).catch((error) => new Notice(error.message));
    this.modalEl.querySelector('button')?.focus();
  }
  close() {
    document.removeEventListener('keydown', this.onKeydown);
    this.onClose();
    this.containerEl.remove();
    this.focusBefore?.focus({ preventScroll: true });
  }
  onOpen() {}
  onClose() {}
}
export class PluginSettingTab {
  constructor(app) {
    this.app = app;
    this.containerEl = document.createElement('div');
  }
}
export { PluginSettingTab as SettingPage };
export class Setting {
  constructor(containerEl) {
    this.settingEl = containerEl.createDiv({ cls: 'setting-item' });
    this.infoEl = this.settingEl.createDiv({ cls: 'setting-item-info' });
    this.nameEl = this.infoEl.createDiv({ cls: 'setting-item-name' });
    this.descEl = this.infoEl.createDiv({ cls: 'setting-item-description' });
    this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
  }
  setName(name) { this.nameEl.setText(name); return this; }
  setDesc(desc) { this.descEl.setText(desc); return this; }
  setHeading() { this.settingEl.addClass('setting-item-heading'); return this; }
  addInput(tag, options, callback) {
    const element = this.controlEl.createEl(tag, options);
    element.setAttribute('aria-label', this.nameEl.textContent);
    const toggle = element.type === 'checkbox';
    const control = {
      inputEl: element,
      setPlaceholder(value) { element.placeholder = value; return this; },
      setValue(value) { if (toggle) element.checked = value; else element.value = value; return this; },
      addOption(value, label) { element.add(new Option(label, value)); return this; },
      onChange(handler) {
        element.addEventListener(tag === 'select' || toggle ? 'change' : 'input', () =>
          handler(toggle ? element.checked : element.value));
        return this;
      },
    };
    callback(control);
    return this;
  }
  addText(callback) { return this.addInput('input', { type: 'text' }, callback); }
  addToggle(callback) { return this.addInput('input', { type: 'checkbox' }, callback); }
  addDropdown(callback) { return this.addInput('select', {}, callback); }
  addButton(callback) {
    const buttonEl = this.controlEl.createEl('button', { type: 'button' });
    callback({
      buttonEl,
      setButtonText(text) { buttonEl.textContent = text; return this; },
      setIcon(icon) { setIcon(buttonEl, icon); return this; },
      setCta() { buttonEl.addClass('mod-cta'); return this; },
      setDisabled(disabled) { buttonEl.disabled = disabled; return this; },
      onClick(handler) { buttonEl.onclick = handler; return this; },
    });
    return this;
  }
}

const phoneViewport = window.matchMedia('(max-width: 680px)');
function syncViewport() {
  document.body.classList.toggle('is-mobile', phoneViewport.matches);
  document.body.classList.toggle('is-phone', phoneViewport.matches);
}
syncViewport();
phoneViewport.addEventListener('change', syncViewport);
export const Platform = {
  get isDesktop() { return !phoneViewport.matches; },
  isDesktopApp: false,
  get isMobile() { return phoneViewport.matches; },
  isMobileApp: false,
};
export const getLanguage = () => navigator.language;

export async function requestUrl(request) {
  const options = typeof request === 'string' ? { url: request } : request;
  const url = new URL(options.url);
  if (url.origin !== 'https://api.github.com' || !url.pathname.startsWith('/repos/')) {
    throw new Error('The demo only connects to its simulated GitHub repository');
  }
  const response = await fetch(`/api/github${url.pathname}${url.search}`, {
    method: options.method,
    headers: options.headers,
    body: options.body,
  });
  const arrayBuffer = await response.arrayBuffer();
  const text = new TextDecoder().decode(arrayBuffer);
  if (!response.ok && options.throw !== false) throw new Error(`HTTP ${response.status}`);
  return {
    status: response.status, text, arrayBuffer,
    json: JSON.parse(text), headers: Object.fromEntries(response.headers),
  };
}
