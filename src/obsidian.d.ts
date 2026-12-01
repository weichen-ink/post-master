declare module 'obsidian' {
  export interface RequestUrlParam {
    url: string;
    method?: string;
    contentType?: string;
    body?: string | ArrayBuffer;
    headers?: Record<string, string>;
    throw?: boolean;
  }

  export interface RequestUrlResponse {
    status: number;
    headers: Record<string, string>;
    arrayBuffer: ArrayBuffer;
    json: any;
    text: string;
  }

  export function requestUrl(request: RequestUrlParam | string): Promise<RequestUrlResponse>;
  export function setIcon(parent: HTMLElement, iconId: string): void;
  export function getLanguage(): string;
  export function normalizePath(path: string): string;

  export const editorLivePreviewField: any;
  export const editorInfoField: any;

  export const Platform: {
    isMobile: boolean;
    isDesktop: boolean;
    isDesktopApp: boolean;
    isMobileApp: boolean;
  };

  export class Notice {
    constructor(message: string | DocumentFragment, duration?: number);
    hide(): void;
  }

  export abstract class TAbstractFile {
    vault: Vault;
    path: string;
    name: string;
    parent: TFolder | null;
  }

  export class TFile extends TAbstractFile {
    stat: { ctime: number; mtime: number; size: number };
    basename: string;
    extension: string;
  }

  export class TFolder extends TAbstractFile {
    children: TAbstractFile[];
    isRoot(): boolean;
  }

  export interface FrontMatterCache {
    [key: string]: any;
  }

  export interface CachedMetadata {
    frontmatter?: FrontMatterCache;
  }

  export class MetadataCache {
    getFileCache(file: TFile): CachedMetadata | null;
    getCache(path: string): CachedMetadata | null;
    getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
  }

  export class Vault {
    getName(): string;
    getMarkdownFiles(): TFile[];
    getFiles(): TFile[];
    getAbstractFileByPath(path: string): TAbstractFile | null;
    read(file: TFile): Promise<string>;
    cachedRead(file: TFile): Promise<string>;
    readBinary(file: TFile): Promise<ArrayBuffer>;
    modify(file: TFile, data: string): Promise<void>;
    process?(file: TFile, fn: (data: string) => string): Promise<string>;
    getResourcePath(file: TFile): string;
    adapter: any;
  }

  export interface SecretStorage {
    getSecret(id: string): string | null;
    setSecret(id: string, secret: string): void;
    listSecrets?(): string[];
  }

  export interface EditorPosition {
    line: number;
    ch: number;
  }

  export class Editor {
    getValue(): string;
    setValue(content: string): void;
    getSelection(): string;
    replaceSelection(replacement: string): void;
    replaceRange(replacement: string, from: EditorPosition, to?: EditorPosition): void;
    getCursor(string?: 'from' | 'to' | 'head' | 'anchor'): EditorPosition;
    setCursor(pos: EditorPosition | number, ch?: number): void;
    getLine(line: number): string;
    lineCount(): number;
    focus(): void;
  }

  export class MarkdownView {
    file: TFile | null;
    editor: Editor;
    getMode(): 'source' | 'preview';
    save?(): Promise<void> | void;
  }

  export class MenuItem {
    setTitle(title: string | DocumentFragment): this;
    setIcon(icon: string | null): this;
    setDisabled(disabled: boolean): this;
    onClick(callback: (evt: MouseEvent | KeyboardEvent) => any): this;
    setSubmenu(): Menu;
  }

  export class Menu {
    addItem(cb: (item: MenuItem) => any): this;
    addSeparator(): this;
  }

  export class Workspace {
    getActiveFile(): TFile | null;
    getActiveViewOfType<T>(type: new (...args: any[]) => T): T | null;
    openLinkText?(linktext: string, sourcePath: string, newLeaf?: boolean | string): Promise<void>;
    on(name: 'file-menu', callback: (menu: Menu, file: TAbstractFile, source: string) => any): any;
    on(name: 'editor-menu', callback: (menu: Menu, editor: Editor, info: any) => any): any;
    updateOptions(): void;
  }

  export class App {
    vault: Vault;
    metadataCache: MetadataCache;
    workspace: Workspace;
    secretStorage?: SecretStorage;
    commands?: {
      commands?: Record<string, { id: string; name: string }>;
    };
    setting?: {
      open(): Promise<void> | void;
      close?(): void;
      openTabById(id: string): Promise<void> | void;
    };
  }

  export class Component {
    load(): void;
    unload(): void;
    addChild<T extends Component>(component: T): T;
    register(cb: () => any): void;
    registerEvent(eventRef: any): void;
  }

  export class MarkdownRenderChild extends Component {
    containerEl: HTMLElement;
    constructor(containerEl: HTMLElement);
  }

  export class Scope {
    register(
      modifiers: string[],
      key: string | null,
      func: (evt: KeyboardEvent, ctx: any) => boolean | void
    ): any;
  }

  export interface PluginManifest {
    id: string;
    name: string;
    version: string;
    minAppVersion: string;
    description: string;
    author: string;
    authorUrl?: string;
    isDesktopOnly?: boolean;
  }

  export interface MarkdownPostProcessorContext {
    docId: string;
    sourcePath: string;
    frontmatter: any;
    addChild(child: Component): void;
    getSectionInfo(el: HTMLElement): {
      text: string;
      lineStart: number;
      lineEnd: number;
    } | null;
  }

  export class MarkdownRenderer {
    static render(
      app: App,
      markdown: string,
      el: HTMLElement,
      sourcePath: string,
      component: Component
    ): Promise<void>;
  }

  export class Plugin extends Component {
    app: App;
    manifest: PluginManifest;
    constructor(app: App, manifest: PluginManifest);
    loadData(): Promise<any>;
    saveData(data: any): Promise<void>;
    addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => any): HTMLElement;
    addCommand(command: {
      id: string;
      name: string;
      icon?: string;
      callback?: () => any;
      editorCallback?: (editor: Editor, view: any) => any;
      checkCallback?: (checking: boolean) => boolean | void;
    }): any;
    addSettingTab(settingTab: PluginSettingTab): void;
    registerEditorExtension(extension: any): void;
    registerMarkdownPostProcessor(
      postProcessor: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<any> | void,
      sortOrder?: number
    ): any;
  }

  export class Modal {
    app: App;
    scope: Scope;
    containerEl: HTMLElement;
    modalEl: HTMLElement;
    titleEl: HTMLElement;
    contentEl: HTMLElement;
    constructor(app: App);
    open(): void;
    close(): void;
    onOpen(): Promise<void> | void;
    onClose(): void;
  }

  export class PluginSettingTab {
    app: App;
    containerEl: HTMLElement;
    constructor(app: App, plugin: Plugin);
    display(): void;
    hide(): void;
  }

  interface TextControl<T> {
    inputEl: T;
    setPlaceholder(placeholder: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => any): this;
  }

  interface ToggleControl {
    setValue(value: boolean): this;
    onChange(callback: (value: boolean) => any): this;
  }

  interface DropdownControl {
    addOption(value: string, display: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => any): this;
  }

  export class Setting {
    settingEl: HTMLElement;
    infoEl: HTMLElement;
    nameEl: HTMLElement;
    descEl: HTMLElement;
    controlEl: HTMLElement;
    constructor(containerEl: HTMLElement);
    setName(name: string | DocumentFragment): this;
    setDesc(desc: string | DocumentFragment): this;
    setHeading(): this;
    setClass(cls: string): this;
    addText(cb: (component: TextControl<HTMLInputElement>) => any): this;
    addTextArea(cb: (component: TextControl<HTMLTextAreaElement>) => any): this;
    addToggle(cb: (component: ToggleControl) => any): this;
    addDropdown(cb: (component: DropdownControl) => any): this;
    addButton(cb: (component: {
      buttonEl: HTMLButtonElement;
      setButtonText(name: string): any;
      setIcon(icon: string): any;
      setCta(): any;
      setWarning(): any;
      setDisabled(disabled: boolean): any;
      onClick(callback: (evt: MouseEvent) => any): any;
    }) => any): this;
  }
}

declare function require(moduleId: string): any;
declare const __POST_MASTER_LOCAL_EXPORT__: boolean;

interface HTMLElement {
  empty(): void;
  addClass(...classes: string[]): void;
  removeClass(...classes: string[]): void;
  setText(val: string | DocumentFragment): void;
  createDiv(o?: DomElementInfo | string): HTMLDivElement;
  createSpan(o?: DomElementInfo | string): HTMLSpanElement;
  createEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    o?: DomElementInfo | string
  ): HTMLElementTagNameMap[K];
}

interface DomElementInfo {
  cls?: string | string[];
  text?: string | DocumentFragment;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  href?: string;
  type?: string;
  value?: string;
  placeholder?: string;
}
