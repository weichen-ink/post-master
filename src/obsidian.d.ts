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
    json: unknown;
    text: string;
  }

  export function requestUrl(request: RequestUrlParam | string): Promise<RequestUrlResponse>;
  export function setIcon(parent: HTMLElement, iconId: string): void;
  export function getLanguage(): string;
  export function normalizePath(path: string): string;

  export const editorLivePreviewField: unknown;
  export const editorInfoField: unknown;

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
    [key: string]: unknown;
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
    adapter: unknown;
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
    onClick(callback: (evt: MouseEvent | KeyboardEvent) => unknown): this;
    setSubmenu(): Menu;
  }

  export class Menu {
    addItem(cb: (item: MenuItem) => unknown): this;
    addSeparator(): this;
    showAtMouseEvent(evt: MouseEvent): this;
  }

  export interface EventRef {
    readonly _opaque?: never;
  }

  export interface HoverPopoverLike {
    hoverEl?: HTMLElement;
  }

  export interface HoverParentLike {
    hoverPopover: HoverPopoverLike | null;
  }

  export interface HoverLinkSourceInfo {
    display: string;
    defaultMod: boolean;
  }

  export class Workspace {
    activeEditor?: { editor?: Editor | null };
    getActiveFile(): TFile | null;
    getActiveViewOfType<T>(type: new (...args: never[]) => T): T | null;
    openLinkText?(linktext: string, sourcePath: string, newLeaf?: boolean | string): Promise<void>;
    trigger?(
      name: 'hover-link',
      data: {
        event: MouseEvent;
        source: string;
        hoverParent: HoverParentLike;
        targetEl: HTMLElement;
        linktext: string;
        sourcePath: string;
      }
    ): void;
    on(name: 'file-menu', callback: (menu: Menu, file: TAbstractFile, source: string) => unknown): EventRef;
    on(name: 'editor-menu', callback: (menu: Menu, editor: Editor, info: unknown) => unknown): EventRef;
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
      openPagePath?(tabId: string, pagePath: string[]): unknown;
    };
  }

  export class Component {
    load(): void;
    unload(): void;
    addChild<T extends Component>(component: T): T;
    register(cb: () => unknown): void;
    registerEvent(eventRef: EventRef): void;
  }

  export class MarkdownRenderChild extends Component {
    containerEl: HTMLElement;
    constructor(containerEl: HTMLElement);
  }

  export class Scope {
    register(
      modifiers: string[],
      key: string | null,
      func: (evt: KeyboardEvent, ctx: unknown) => boolean | void
    ): unknown;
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
    frontmatter: Record<string, unknown> | undefined;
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
    loadData(): Promise<unknown>;
    saveData(data: unknown): Promise<void>;
    addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement;
    addCommand(command: {
      id: string;
      name: string;
      icon?: string;
      callback?: () => unknown;
      editorCallback?: (editor: Editor, view: unknown) => unknown;
      checkCallback?: (checking: boolean) => boolean | void;
    }): unknown;
    addSettingTab(settingTab: PluginSettingTab): void;
    registerEditorExtension(extension: unknown): void;
    registerMarkdownPostProcessor(
      postProcessor: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<void> | void,
      sortOrder?: number
    ): unknown;
    registerHoverLinkSource?(id: string, info: HoverLinkSourceInfo): void;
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

  export interface SettingDefinition {
    id?: string;
    name: string;
    desc?: string;
    searchable?: boolean;
    visible?: () => boolean;
    render: (setting: Setting) => void;
  }

  export interface SettingDefinitionPage {
    type: 'page';
    id: string;
    name: string;
    desc?: string;
    page: () => SettingPage;
  }

  export interface SettingDefinitionGroup {
    type: 'group';
    id: string;
    heading?: string;
    items: (SettingDefinition | SettingDefinitionPage)[];
  }

  export abstract class SettingPage {
    containerEl: HTMLElement;
    abstract display(): void;
    hide(): void;
  }

  export class PluginSettingTab {
    app: App;
    containerEl: HTMLElement;
    constructor(app: App, plugin: Plugin);
    update?(): void;
    refreshDomState?(): void;
    display(): void;
    hide(): void;
  }

  export interface TextControl<T> {
    inputEl: T;
    setPlaceholder(placeholder: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => unknown): this;
  }

  export interface ToggleControl {
    setValue(value: boolean): this;
    onChange(callback: (value: boolean) => unknown): this;
  }

  export interface DropdownControl {
    addOption(value: string, display: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => unknown): this;
  }

  export interface ButtonControl {
    buttonEl: HTMLButtonElement;
    setButtonText(name: string): this;
    setIcon(icon: string): this;
    setCta(): this;
    setWarning(): this;
    setDisabled(disabled: boolean): this;
    onClick(callback: (evt: MouseEvent) => unknown): this;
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
    addText(cb: (component: TextControl<HTMLInputElement>) => unknown): this;
    addTextArea(cb: (component: TextControl<HTMLTextAreaElement>) => unknown): this;
    addToggle(cb: (component: ToggleControl) => unknown): this;
    addDropdown(cb: (component: DropdownControl) => unknown): this;
    addButton(cb: (component: ButtonControl) => unknown): this;
  }
}

declare function require(moduleId: string): unknown;
declare function createDiv(o?: DomElementInfo | string): HTMLDivElement;
declare const __POST_MASTER_LOCAL_EXPORT__: boolean;

interface HTMLElement {
  empty(): void;
  addClass(...classes: string[]): void;
  removeClass(...classes: string[]): void;
  setText(val: string | DocumentFragment): void;
  setCssProps(props: Record<string, string>): void;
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
