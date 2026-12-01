import { computeGitBlobSha1 } from '../src/core/hash.ts';
import PostMasterPlugin from '../src/main.ts';
import { isNoteMarkedShared, parseNoteFrontmatter, setFrontmatterScalar } from '../src/core/frontmatter.ts';
import { resolveActiveLocale } from '../src/i18n/index.ts';
import manifest from '../manifest.json';
import { archivedNote, demoSettings, seedVault, token } from './fixtures.mjs';
import { MarkdownView, Modal, Notice, TFile } from './obsidian.mjs';

const $ = (id) => document.getElementById(id);
const editorEl = $('editor');
const notePicker = $('notes');
const storageKey = 'post-master-demo';
const cover = await fetch('/demo-cover.png');
if (!cover.ok) throw new Error('The demo attachment could not be loaded');
const assets = { 'Demo/demo-cover.png': new Uint8Array(await cover.arrayBuffer()) };
const encoder = new TextEncoder();
const strings = {
  zh: {
    title: 'Post Master · 测试台', language: '语言', auto: '跟随浏览器', settings: '插件设置',
    heading: '插件测试台', intro: '发布示例笔记，查看模拟仓库和构建结果。',
    vault: '演示知识库', note: '当前笔记', source: 'Markdown 源码', reset: '重置演示',
    remote: '模拟远程仓库', preview: '打开构建站点 ↗', commits: '提交记录', files: '仓库文件',
    log: '构建日志', copyrightName: '微尘', rights: ' · 版权所有', share: '标记为公开', unshare: '取消公开',
    idle: '等待发布', queued: '等待构建', building: '正在构建', success: '构建成功', failed: '构建失败',
    prReview: '模拟更新 PR', prMerge: '模拟合并此 PR', prMerged: 'PR 已模拟合并！点击弹窗中的「已合并，刷新状态」查看效果。',
    releasePreview: '模拟版本更新日志', filePreview: '模拟文件预览',
    disconnected: '测试服务已断开', confirmReset: '重置示例笔记、模拟仓库和构建记录？', close: '关闭',
  },
  en: {
    title: 'Post Master · Test workspace', language: 'Language', auto: 'Follow browser', settings: 'Plugin settings',
    heading: 'Plugin test workspace', intro: 'Publish a sample note and inspect the simulated repository and build.',
    vault: 'Demo vault', note: 'Active note', source: 'Markdown source', reset: 'Reset demo',
    remote: 'Simulated remote', preview: 'Open built site ↗', commits: 'Commits', files: 'Repository files',
    log: 'Build log', copyrightName: 'Weichen', rights: ' · All rights reserved.', share: 'Mark as shared', unshare: 'Unshare note',
    idle: 'Waiting for a push', queued: 'Build queued', building: 'Building', success: 'Build passed', failed: 'Build failed',
    prReview: 'Simulated update PR', prMerge: 'Simulate merge PR', prMerged: 'PR merged! Click "Merged, refresh status" in the plugin dialog.',
    releasePreview: 'Simulated release notes', filePreview: 'Simulated file preview',
    disconnected: 'Demo server disconnected', confirmReset: 'Reset the sample notes, simulated remote and build history?', close: 'Close',
  },
};

async function fetchStatus() {
  const response = await fetch('/api/status');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

let status = await fetchStatus();
let saved;
try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
const notes = { ...seedVault(), ...saved?.notes };
const resources = { ...notes, ...assets };
const files = Object.fromEntries(Object.entries(resources).map(([path, value]) => [
  path, new TFile(path, typeof value === 'string' ? encoder.encode(value).byteLength : value.byteLength),
]));
let activePath = Object.hasOwn(notes, saved?.activePath) ? saved.activePath : Object.keys(notes)[0];

function persist() {
  const demoSecrets = Object.fromEntries([...secrets].filter(([, value]) => value === token));
  localStorage.setItem(storageKey, JSON.stringify({ notes, activePath, settings: app.data, secrets: demoSecrets }));
}
function storeNote(path, content) {
  notes[path] = content;
  files[path].stat.size = encoder.encode(content).byteLength;
  if (path === activePath && editorEl.value !== content) editorEl.value = content;
  persist();
  renderShareButton();
}
function toOffset({ line, ch }) {
  return editorEl.value.split('\n').slice(0, line).reduce((offset, text) => offset + text.length + 1, 0) + ch;
}
function toPosition(offset) {
  const lines = editorEl.value.slice(0, offset).split('\n');
  return { line: lines.length - 1, ch: lines.at(-1).length };
}
const editor = {
  getValue: () => editorEl.value,
  setValue: (text) => storeNote(activePath, text),
  getSelection: () => editorEl.value.slice(editorEl.selectionStart, editorEl.selectionEnd),
  replaceSelection(text) {
    editorEl.setRangeText(text, editorEl.selectionStart, editorEl.selectionEnd, 'end');
    storeNote(activePath, editorEl.value);
  },
  replaceRange(text, from, to = from) {
    editorEl.setRangeText(text, toOffset(from), toOffset(to), 'end');
    storeNote(activePath, editorEl.value);
  },
  getCursor: (side) => toPosition(side === 'to' || side === 'head' ? editorEl.selectionEnd : editorEl.selectionStart),
  setCursor(position, ch = 0) {
    const offset = toOffset(typeof position === 'number' ? { line: position, ch } : position);
    editorEl.setSelectionRange(offset, offset);
  },
  getLine: (line) => editorEl.value.split('\n')[line] ?? '',
  lineCount: () => editorEl.value.split('\n').length,
  focus: () => editorEl.focus(),
};
const secrets = new Map(Object.entries(saved?.secrets ?? { 'post-master-github-token': token }));
const app = {
  data: { ...demoSettings(status.previewUrl, computeGitBlobSha1(archivedNote)), ...saved?.settings, siteUrlOverride: status.previewUrl },
  persist,
  commands: { commands: {} },
  secretStorage: {
    getSecret: (id) => secrets.get(id) ?? null,
    setSecret: (id, value) => { secrets.set(id, value); },
  },
  workspace: {
    getActiveFile: () => files[activePath],
    getActiveViewOfType: (type) => type === MarkdownView
      ? { file: files[activePath], editor, getMode: () => 'source' }
      : null,
    on() {},
    updateOptions: () => renderLanguage(),
  },
  vault: {
    getName: () => 'Post Master Demo',
    getFiles: () => Object.values(files),
    getMarkdownFiles: () => Object.keys(notes).map((path) => files[path]),
    getAbstractFileByPath: (path) => files[path] ?? null,
    read: async (file) => notes[file.path],
    cachedRead: async (file) => notes[file.path],
    readBinary: async (file) => assets[file.path].buffer,
    modify: async (file, value) => storeNote(file.path, value),
    process: async (file, change) => storeNote(file.path, change(notes[file.path])),
  },
};

class SettingsModal extends Modal {
  onOpen() {
    this.modalEl.addClass('pm-ui', 'pm-has-chrome', 'demo-settings-modal');
    const bar = this.modalEl.createDiv({ cls: 'pm-modal-nav' });
    this.modalEl.prepend(bar);
    bar.createEl('strong', { text: t('settings') });
    bar.createEl('button', { type: 'button', text: t('close') }).onclick = () => this.close();
    this.contentEl.append(app.settingTab.containerEl);
    app.settingTab.display();
  }
  onClose() { app.settingTab.hide(); }
}
document.addEventListener('click', async (event) => {
  const link = event.target.closest('a');
  if (!link?.href) return;

  const releaseMatch = link.href.match(/^https:\/\/github\.com\/weichen-ink\/post-master-template\/releases\/tag\/(v[\d.]+)$/);
  if (releaseMatch) {
    event.preventDefault();
    class ReleaseModal extends Modal {
      onOpen() {
        this.titleEl.setText(`${t('releasePreview')} · ${releaseMatch[1]}`);
        this.contentEl.createEl('p', { text: `Post Master Template ${releaseMatch[1]} (simulated demo release)` });
        const ul = this.contentEl.createEl('ul');
        ul.createEl('li', { text: 'Updated surface token contrast in src/styles/components/surfaces.css' });
        ul.createEl('li', { text: 'Preserved all user notes, media, and site.config.json' });
        const row = this.contentEl.createDiv({ cls: 'pm-btn-row' });
        row.createEl('button', { type: 'button', text: t('close') }).onclick = () => this.close();
      }
    }
    new ReleaseModal(app).open();
    return;
  }

  const upstreamBlob = link.href.match(/^https:\/\/github\.com\/weichen-ink\/post-master-template\/blob\/([^/]+)\/(.+)$/);
  const localBlob = link.href.match(/^https:\/\/github\.com\/post-master-demo\/digital-garden\/blob\/([^/]+)\/(.+)$/);
  if (upstreamBlob || localBlob) {
    event.preventDefault();
    const kind = upstreamBlob ? 'upstream' : 'local';
    const [, rawRef, rawPath] = upstreamBlob || localBlob;
    try {
      const qs = new URLSearchParams({
        kind,
        ref: decodeURIComponent(rawRef),
        path: rawPath.split('/').map(decodeURIComponent).join('/'),
      });
      const response = await fetch(`/api/demo-file?${qs}`);
      if (!response.ok) throw new Error(t('disconnected'));
      const data = await response.json();
      class BlobModal extends Modal {
        onOpen() {
          this.titleEl.setText(`${t('filePreview')} · ${data.ref}`);
          this.contentEl.createEl('code', { text: data.path });
          const pre = this.contentEl.createEl('pre', { attr: { style: 'margin-top:10px;padding:10px;border-radius:8px;background:var(--background-secondary);overflow:auto;' } });
          pre.createEl('code', { text: data.content });
          const row = this.contentEl.createDiv({ cls: 'pm-btn-row' });
          row.createEl('button', { type: 'button', text: t('close') }).onclick = () => this.close();
        }
      }
      new BlobModal(app).open();
    } catch (error) {
      new Notice(error.message);
    }
    return;
  }

  const match = link.href.match(/^https:\/\/github\.com\/post-master-demo\/digital-garden\/pull\/(\d+)$/);
  if (!match) return;
  event.preventDefault();
  try {
    const response = await fetch('/api/pulls/' + match[1]);
    if (!response.ok) throw new Error(t('disconnected'));
    const pr = await response.json();
    class ReviewModal extends Modal {
      onOpen() {
        this.titleEl.setText(t('prReview'));
        this.contentEl.createEl('h3', { text: pr.title });
        const files = this.contentEl.createEl('ul');
        for (const path of pr.files) files.createEl('li', { text: path });
        const row = this.contentEl.createDiv({ cls: 'pm-btn-row' });
        row.createEl('button', { type: 'button', text: t('close') }).onclick = () => this.close();
        if (!pr.merged) {
          const mergeBtn = row.createEl('button', { cls: 'mod-cta', type: 'button', text: t('prMerge') });
          mergeBtn.onclick = async () => {
            mergeBtn.disabled = true;
            const res = await fetch(`/api/pulls/${pr.number}/merge`, { method: 'POST' });
            if (!res.ok) {
              mergeBtn.disabled = false;
              new Notice(t('disconnected'));
              return;
            }
            new Notice(t('prMerged'));
            this.close();
          };
        }
      }
    }
    settingsModal?.close();
    new ReviewModal(app).open();
  } catch (error) {
    new Notice(error.message);
  }
});
let settingsModal;
app.setting = {
  open() {},
  openTabById() {
    settingsModal = new SettingsModal(app);
    settingsModal.open();
  },
  close() { settingsModal?.close(); },
};

const plugin = new PostMasterPlugin(app, manifest);
await plugin.onload();

function t(key) {
  return strings[resolveActiveLocale(plugin.settings.language)][key];
}
function renderShareButton() {
  const shared = isNoteMarkedShared(parseNoteFrontmatter(notes[activePath]).frontmatter);
  $('toggle-share').textContent = t(shared ? 'unshare' : 'share');
}
function renderLanguage() {
  const locale = resolveActiveLocale(plugin.settings.language);
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = t('title');
  $('language').value = plugin.settings.language;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = t(element.dataset.text);
  renderShareButton();
  renderStatus();
}
function renderStatus() {
  const latest = status.builds[0];
  const headRun = status.builds.find((run) => run.sha === status.head);
  const successful = status.builds.some((run) => run.status === 'success');
  const phase = headRun?.status ?? (status.commits.length > 1 ? 'queued' : 'idle');
  $('build-status').textContent = t(phase);
  $('build-status').dataset.phase = phase;
  $('build-sha').textContent = phase === 'idle' ? '' : status.head.slice(0, 7);
  $('build-log').textContent = headRun?.log ?? latest?.log ?? '';
  $('preview').hidden = !successful;
  $('preview').href = status.previewUrl;
  $('commits').empty();
  for (const { sha, message } of status.commits) {
    const item = $('commits').createEl('li');
    item.createEl('code', { text: sha.slice(0, 7) });
    item.append(` ${message}`);
  }
  $('files').empty();
  for (const path of status.files) $('files').createEl('li').createEl('code', { text: path });
}
for (const path of Object.keys(notes)) notePicker.add(new Option(path, path));
notePicker.value = activePath;
editorEl.value = notes[activePath];
notePicker.onchange = () => {
  activePath = notePicker.value;
  editorEl.value = notes[activePath];
  persist();
  renderShareButton();
};
editorEl.oninput = () => storeNote(activePath, editorEl.value);
$('toggle-share').onclick = () => {
  const text = notes[activePath];
  storeNote(activePath, setFrontmatterScalar(text, 'share', !isNoteMarkedShared(parseNoteFrontmatter(text).frontmatter)));
};
$('language').onchange = async () => {
  plugin.settings.language = $('language').value;
  await plugin.saveSettings();
  plugin.onLanguageChanged();
};
$('settings').onclick = () => app.setting.openTabById(manifest.id);
$('year').textContent = new Date().getFullYear();
$('reset').onclick = async () => {
  if (!window.confirm(t('confirmReset'))) return;
  const response = await fetch('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  if (!response.ok) return new Notice(t('disconnected'));
  localStorage.removeItem(storageKey);
  location.reload();
};
renderLanguage();

let polling = false;
setInterval(async () => {
  if (polling) return;
  polling = true;
  try {
    const previous = JSON.stringify(status);
    status = await fetchStatus();
    if (JSON.stringify(status) !== previous || $('build-status').dataset.phase === 'disconnected') renderStatus();
  } catch {
    $('build-status').dataset.phase = 'disconnected';
    $('build-status').textContent = t('disconnected');
  } finally {
    polling = false;
  }
}, 700);
