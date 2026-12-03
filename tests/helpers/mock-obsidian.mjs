import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const nodeRequire = createRequire(import.meta.url);

export class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.classListSet = new Set();
    this.attributes = new Map();
    this.style = {};
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.selected = false;
    this.value = '';
    this.type = '';
    this.href = '';
    this.placeholder = '';
    this.onclick = null;
    this.oninput = null;
    this.onchange = null;
    this.onkeydown = null;
    this._listeners = new Map();
    this.isConnected = true;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  dispatchEvent(type, evt = {}) {
    for (const fn of this._listeners.get(type) || []) {
      fn(evt);
    }
  }

  get className() {
    return Array.from(this.classListSet).join(' ');
  }

  set className(val) {
    this.classListSet = new Set(String(val || '').split(/\s+/).filter(Boolean));
  }

  get classList() {
    return {
      add: (...cls) => this.addClass(...cls),
      remove: (...cls) => this.removeClass(...cls),
      contains: (c) => this.classListSet.has(c),
      toggle: (c, force = !this.classListSet.has(c)) => {
        if (force) this.classListSet.add(c);
        else this.classListSet.delete(c);
        return force;
      },
    };
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.children = [];
    this._text = String(val ?? '');
  }

  setText(val) {
    this.textContent = val;
  }

  empty() {
    for (const c of this.children) {
      c.parentElement = null;
      c.isConnected = false;
    }
    this.children = [];
    this._text = '';
  }

  addClass(...classes) {
    for (const cls of classes) {
      for (const token of String(cls || '').split(/\s+/).filter(Boolean)) {
        this.classListSet.add(token);
      }
    }
  }

  removeClass(...classes) {
    for (const cls of classes) {
      for (const token of String(cls || '').split(/\s+/).filter(Boolean)) {
        this.classListSet.delete(token);
      }
    }
  }

  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }

  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }

  removeAttribute(k) {
    this.attributes.delete(k);
  }

  appendChild(child) {
    if (child.parentElement) {
      child.parentElement.children = child.parentElement.children.filter((x) => x !== child);
    }
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    return child;
  }

  prepend(child) {
    if (child.parentElement) {
      child.parentElement.children = child.parentElement.children.filter((x) => x !== child);
    }
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.unshift(child);
    return child;
  }

  replaceWith(replacement) {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) {
      replacement.parentElement = this.parentElement;
      replacement.isConnected = this.parentElement.isConnected;
      this.parentElement.children[idx] = replacement;
    }
    this.parentElement = null;
    this.isConnected = false;
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
      this.parentElement = null;
    }
    this.isConnected = false;
  }

  focus() {}

  _applyInfo(info) {
    if (!info) return;
    if (typeof info === 'string') {
      this.addClass(info);
      return;
    }
    if (info.cls) {
      if (Array.isArray(info.cls)) this.addClass(...info.cls);
      else this.addClass(info.cls);
    }
    if (info.text !== undefined) this._text = String(info.text);
    if (info.href !== undefined) {
      this.href = String(info.href);
      this.setAttribute('href', info.href);
    }
    if (info.type !== undefined) this.type = String(info.type);
    if (info.value !== undefined && ['INPUT', 'SELECT', 'OPTION'].includes(this.tagName)) {
      this.value = String(info.value);
    }
    if (info.placeholder !== undefined && this.tagName === 'INPUT') {
      this.placeholder = String(info.placeholder);
    }
    if (info.title !== undefined) this.setAttribute('title', info.title);
    if (info.attr) {
      for (const [k, v] of Object.entries(info.attr)) {
        if (v !== null && v !== undefined && v !== false) {
          this.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
  }

  createEl(tag, info) {
    const el = new MockElement(tag);
    el._applyInfo(info);
    return this.appendChild(el);
  }

  createDiv(info) {
    return this.createEl('div', info);
  }

  createSpan(info) {
    return this.createEl('span', info);
  }

  matchesSelector(sel) {
    const trimmed = sel.trim();
    if (!trimmed) return false;
    if (trimmed.includes(',')) {
      return trimmed.split(',').some((s) => this.matchesSelector(s));
    }
    if (trimmed.startsWith('.')) {
      const classes = trimmed.slice(1).split('.');
      return classes.every((c) => this.classListSet.has(c));
    }
    if (trimmed.includes('.')) {
      const [tag, ...classes] = trimmed.split('.');
      return (
        this.tagName === tag.toUpperCase() &&
        classes.every((c) => this.classListSet.has(c))
      );
    }
    return this.tagName === trimmed.toUpperCase();
  }

  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

export class MockTFile {
  constructor(vaultPath, contentOrBytes = '') {
    this.path = vaultPath;
    this.name = vaultPath.split('/').pop();
    const dot = this.name.lastIndexOf('.');
    this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
    this.extension = dot > 0 ? this.name.slice(dot + 1) : '';
    const size =
      typeof contentOrBytes === 'string'
        ? Buffer.byteLength(contentOrBytes, 'utf8')
        : contentOrBytes.byteLength;
    this.stat = { ctime: Date.now(), mtime: Date.now(), size };
  }
}

export function createMockVault(initialFiles = {}) {
  const store = new Map();
  const fileObjs = new Map();

  const putFile = (p, data) => {
    store.set(p, data);
    fileObjs.set(p, new MockTFile(p, data));
  };

  for (const [p, data] of Object.entries(initialFiles)) {
    putFile(p, data);
  }

  const vault = {
    putFile,
    getRawStore: () => store,
    getName: () => 'TestVault',
    getFiles: () => Array.from(fileObjs.values()),
    getMarkdownFiles: () =>
      Array.from(fileObjs.values()).filter((f) => f.extension === 'md'),
    getAbstractFileByPath: (p) => fileObjs.get(p) || null,
    async read(file) {
      const v = store.get(file.path);
      if (v === undefined) throw new Error(`ENOENT: ${file.path}`);
      return typeof v === 'string' ? v : Buffer.from(v).toString('utf8');
    },
    async cachedRead(file) {
      return this.read(file);
    },
    async readBinary(file) {
      const v = store.get(file.path);
      if (v === undefined) throw new Error(`ENOENT: ${file.path}`);
      if (typeof v === 'string') {
        const buf = Buffer.from(v, 'utf8');
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      }
      if (v instanceof Uint8Array) {
        return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
      }
      return v;
    },
    async modify(file, newText) {
      putFile(file.path, newText);
    },
    getResourcePath(file) {
      return `app://local/${encodeURIComponent(file.path)}`;
    },
  };

  const metadataCache = {
    getFileCache: () => null,
    getCache: () => null,
    getFirstLinkpathDest(linkpath, sourcePath) {
      const clean = linkpath.replace(/^\.\//, '');
      if (fileObjs.has(clean)) return fileObjs.get(clean);
      const dirIdx = sourcePath.lastIndexOf('/');
      const dir = dirIdx >= 0 ? sourcePath.slice(0, dirIdx) : '';
      if (dir && fileObjs.has(`${dir}/${clean}`)) {
        return fileObjs.get(`${dir}/${clean}`);
      }
      const base = clean.split('/').pop();
      for (const f of fileObjs.values()) {
        if (f.name === base || (f.extension === 'md' && f.basename === base)) {
          return f;
        }
      }
      return null;
    },
  };

  return { vault, metadataCache, fileObjs };
}

/**
 * Load the compiled CommonJS `main.js` inside an isolated host sandbox.
 * When `allowDesktopFs` is false (default, simulating Mobile iOS/Android), ANY `require('fs')`
 * or `require('path')` throws immediately — enforcing Audit Invariant #5!
 */
export function loadCompiledPlugin({
  requestUrlImpl = async () => ({ status: 404, text: '', json: { message: 'Not mocked' }, headers: {} }),
  isMobile = false,
  allowDesktopFs = false,
  language = 'zh',
  onNotice = () => {},
  onModalOpen = () => {},
} = {}) {
  const notices = [];

  class Component {
    constructor() {
      this._children = [];
      this._events = [];
    }
    load() {}
    unload() {
      for (const c of this._children) c.unload?.();
    }
    addChild(c) {
      this._children.push(c);
      return c;
    }
    register() {}
    registerEvent(ev) {
      this._events.push(ev);
    }
  }

  class MarkdownRenderChild extends Component {
    constructor(containerEl) {
      super();
      this.containerEl = containerEl;
    }
  }

  class MarkdownView {
    constructor() {
      this.file = null;
      this.editor = null;
    }
    getMode() {
      return 'source';
    }
  }

  const editorLivePreviewField = Symbol('editorLivePreviewField');
  const editorInfoField = Symbol('editorInfoField');

  class Plugin extends Component {
    constructor(app, manifest) {
      super();
      this.app = app;
      this.manifest = manifest;
      this._commands = [];
      this._settingTabs = [];
      this._postProcessors = [];
      this._ribbons = [];
      this._hoverLinkSources = [];
      this._savedData = null;
    }
    async loadData() {
      return this._savedData;
    }
    async saveData(d) {
      this._savedData = JSON.parse(JSON.stringify(d));
    }
    addRibbonIcon(icon, title, cb) {
      const el = new MockElement('button');
      el.setAttribute('aria-label', title);
      el.onclick = cb;
      this._ribbons.push(el);
      return el;
    }
    addCommand(cmd) {
      this._commands.push(cmd);
      return cmd;
    }
    addSettingTab(tab) {
      this._settingTabs.push(tab);
    }
    registerEditorExtension() {}
    registerMarkdownPostProcessor(fn) {
      this._postProcessors.push(fn);
    }
    registerHoverLinkSource(id, info) {
      this._hoverLinkSources.push({ id, info });
    }
  }

  class Modal {
    constructor(app) {
      this.app = app;
      this.containerEl = new MockElement('div');
      this.modalEl = this.containerEl.createDiv({ cls: 'modal' });
      this.titleEl = this.modalEl.createDiv({ cls: 'modal-title' });
      this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' });
      this.isOpen = false;
    }
    open() {
      this.isOpen = true;
      onModalOpen(this);
      return this.onOpen?.();
    }
    close() {
      this.isOpen = false;
      this.onClose?.();
    }
    onOpen() {}
    onClose() {}
  }

  class PluginSettingTab {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = new MockElement('div');
    }
    display() {}
    hide() {}
  }

  class Setting {
    constructor(containerEl) {
      this.settingEl = containerEl.createDiv({ cls: 'setting-item' });
      this.infoEl = this.settingEl.createDiv({ cls: 'setting-item-info' });
      this.nameEl = this.infoEl.createDiv({ cls: 'setting-item-name' });
      this.descEl = this.infoEl.createDiv({ cls: 'setting-item-description' });
      this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
    }
    setName(n) {
      this.nameEl.setText(n);
      return this;
    }
    setDesc(d) {
      this.descEl.setText(d);
      return this;
    }
    setHeading() {
      this.settingEl.addClass('setting-item-heading');
      return this;
    }
    setClass(c) {
      this.settingEl.addClass(c);
      return this;
    }
    addText(cb) {
      const inputEl = this.controlEl.createEl('input', { type: 'text' });
      const comp = {
        inputEl,
        setPlaceholder(p) { inputEl.placeholder = p; return this; },
        setValue(v) { inputEl.value = v; return this; },
        onChange(fn) { inputEl.oninput = () => fn(inputEl.value); return this; },
      };
      cb(comp);
      return this;
    }
    addToggle(cb) {
      const chk = this.controlEl.createEl('input', { type: 'checkbox' });
      const comp = {
        setValue(v) { chk.checked = Boolean(v); return this; },
        onChange(fn) { chk.onchange = () => fn(chk.checked); return this; },
      };
      cb(comp);
      return this;
    }
    addDropdown(cb) {
      const sel = this.controlEl.createEl('select');
      const comp = {
        addOption(val, label) { sel.createEl('option', { value: val, text: label }); return this; },
        setValue(val) { sel.value = val; return this; },
        onChange(fn) { sel.onchange = () => fn(sel.value); return this; },
      };
      cb(comp);
      return this;
    }
    addButton(cb) {
      const buttonEl = this.controlEl.createEl('button', { type: 'button' });
      const comp = {
        buttonEl,
        setButtonText(t) { buttonEl.setText(t); return this; },
        setIcon() { return this; },
        setCta() { buttonEl.addClass('mod-cta'); return this; },
        setWarning() { buttonEl.addClass('mod-warning'); return this; },
        setDisabled(d) { buttonEl.disabled = Boolean(d); return this; },
        onClick(fn) { buttonEl.onclick = fn; return this; },
      };
      cb(comp);
      return this;
    }
  }

  class Notice {
    constructor(msg) {
      const s = String(msg);
      notices.push(s);
      onNotice(s);
    }
    hide() {}
  }

  class Menu {
    constructor() {
      this.items = [];
    }
    addItem(cb) {
      const item = {
        title: '',
        icon: '',
        submenu: null,
        clickHandler: null,
        setTitle(t) { this.title = t; return this; },
        setIcon(i) { this.icon = i; return this; },
        setDisabled(d) { this.disabled = d; return this; },
        onClick(fn) { this.clickHandler = fn; return this; },
        setSubmenu() {
          this.submenu = new Menu();
          return this.submenu;
        },
      };
      cb(item);
      this.items.push(item);
      return this;
    }
    addSeparator() {
      return this;
    }
  }

  const MarkdownRenderer = {
    async render(_app, markdown, el) {
      el.createEl('div', { cls: 'rendered-md', text: markdown });
    },
  };

  const obsidianModule = {
    Plugin,
    Modal,
    PluginSettingTab,
    Setting,
    Notice,
    Menu,
    Component,
    MarkdownRenderChild,
    MarkdownView,
    editorLivePreviewField,
    editorInfoField,
    TFile: MockTFile,
    MarkdownRenderer,
    Platform: {
      isMobile,
      isDesktop: !isMobile,
      isDesktopApp: !isMobile,
      isMobileApp: isMobile,
    },
    requestUrl: requestUrlImpl,
    setIcon(el, icon) {
      el.setAttribute('data-icon', icon);
    },
    getLanguage: () => language,
    normalizePath: (p) => p.replace(/\\/g, '/'),
  };

  const customRequire = (id) => {
    if (id === 'obsidian') return obsidianModule;
    if (id === '@codemirror/state' || id === '@codemirror/view' || id === '@codemirror/language') {
      throw new Error(`Optional CM6 external: ${id}`);
    }
    if (allowDesktopFs && (id === 'fs/promises' || id === 'node:fs/promises' || id === 'path' || id === 'node:path')) {
      return nodeRequire(id);
    }
    throw new Error(`Forbidden runtime dependency in Obsidian sandbox: ${id}`);
  };

  const bundleCode = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
  const mod = { exports: {} };
  const fn = new Function(
    'require',
    'module',
    'exports',
    'document',
    'window',
    'createDiv',
    'requestAnimationFrame',
    bundleCode
  );

  const mockDocument = {
    createElement: (tag) => new MockElement(tag),
  };
  const mockWindow = {
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    requestAnimationFrame: (cb) => setImmediate(cb),
  };
  const createDiv = (info) => {
    const el = new MockElement('div');
    if (typeof info === 'string') el.addClass(info);
    else if (info?.cls) el.addClass(info.cls);
    return el;
  };

  fn(
    customRequire,
    mod,
    mod.exports,
    mockDocument,
    mockWindow,
    createDiv,
    (cb) => setImmediate(cb)
  );

  const PluginClass = mod.exports.default || mod.exports;
  return {
    PluginClass,
    obsidianModule,
    notices,
    Menu,
  };
}

/**
 * Bundle an internal TypeScript module from `src/` on the fly for white-box unit testing.
 */
export function loadInternalTsModule(entryRelPath, hostOpts = {}) {
  const esbuild = nodeRequire('esbuild');
  const buildOpts = nodeRequire('../../scripts/build-config.cjs');
  const compiled = esbuild.buildSync({
    ...buildOpts,
    entryPoints: [entryRelPath],
    define: { __POST_MASTER_LOCAL_EXPORT__: hostOpts.allowDesktopFs ? 'true' : 'false' },
    write: false,
  }).outputFiles[0].text;

  const { obsidianModule } = loadCompiledPlugin(hostOpts);
  const customRequire = (id) => {
    if (id === 'obsidian') return obsidianModule;
    if (hostOpts.allowDesktopFs && (id === 'fs/promises' || id === 'path')) {
      return nodeRequire(id);
    }
    throw new Error(`Unexpected dependency: ${id}`);
  };

  const mod = { exports: {} };
  const mockDocument = { createElement: (tag) => new MockElement(tag) };
  const mockWindow = {
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    requestAnimationFrame: (cb) => setImmediate(cb),
  };
  const createDiv = (info) => {
    const el = new MockElement('div');
    if (typeof info === 'string') el.addClass(info);
    else if (info?.cls) el.addClass(info.cls);
    return el;
  };
  new Function('require', 'module', 'exports', 'document', 'window', 'createDiv', compiled)(
    customRequire,
    mod,
    mod.exports,
    mockDocument,
    mockWindow,
    createDiv
  );
  return mod.exports;
}
