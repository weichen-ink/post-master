import type { TFile } from 'obsidian';

export type ContentCollection = 'posts' | 'pages' | 'books';
export type LanguageSetting = 'auto' | 'zh' | 'en';

export interface OperationLogEntry {
  timestamp: number;
  operation: 'publishNote' | 'batchSync' | 'siteConfig';
  status: 'success' | 'failed' | 'branchChanged';
}

export interface PostMasterSettings {
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  contentBaseDir: string;
  githubTokenSecretId: string;
  legacyTokenFallback: string;
  repoVerified: boolean;

  enableLocalExport: boolean;
  localTemplatePath: string;

  siteUrlOverride: string;
  siteConfigDrafts?: Record<string, SiteConfigDraft>;
  excludedFolders: string;
  autoCopyUrlOnPublish: boolean;
  publishedFiles: Record<string, Record<string, PublishedFile>>;
  operationLogs: OperationLogEntry[];

  enableShortcodeRender: boolean;
  enableEditorContextMenu: boolean;
  enableSidebarRibbon: boolean;
  language: LanguageSetting;

  bookmarkMetadataCache: Record<string, BookmarkMetaEntry>;
}

export interface PublishedFile {
  sha: string;
  sourcePath: string;
}

export interface BookmarkMetaEntry {
  title: string;
  description: string;
  image: string;
  favicon: string;
  siteName: string;
  fetchedAt: number;
}

export interface ScannedNoteItem {
  kind: 'note';
  file: TFile;
  vaultPath: string;
  basename: string;
  filename: string;
  collection: ContentCollection;
  targetRepoPath: string;
  slug: string;
  title: string;
  content: string;
  sha1: string;
  byteLength: number;
}

export interface ScannedAssetItem {
  kind: 'asset';
  file: TFile;
  vaultPath: string;
  filename: string;
  collection: 'posts' | 'books';
  targetRepoPath: string;
  referencedBy: string[];
  sha1?: string;
  byteLength: number;
}

export interface ScanWarning {
  type: 'duplicate_note' | 'duplicate_asset' | 'missing_asset' | 'oversize_file';
  name: string;
  detail: string;
  sourceNote?: string;
}

export interface VaultScanResult {
  notes: ScannedNoteItem[];
  assets: ScannedAssetItem[];
  warnings: ScanWarning[];
  counts: {
    posts: number;
    pages: number;
    books: number;
    assets: number;
    totalBytes: number;
  };
}

export interface SyncDiffItem {
  action: 'add' | 'update' | 'delete';
  itemKind: 'note' | 'asset';
  collection: ContentCollection;
  repoPath: string;
  displayName: string;
  localSha?: string;
  remoteSha?: string;
  deleteReason?: 'unpublished-note' | 'unreferenced-asset';
  sourceNote?: ScannedNoteItem;
  sourceAsset?: ScannedAssetItem;
}

export interface BatchSyncPlan {
  mode: 'github' | 'local';
  target: string;
  ownershipScope: string;
  snapshot: string;
  vaultSnapshot: string;
  toAdd: SyncDiffItem[];
  toUpdate: SyncDiffItem[];
  toDelete: SyncDiffItem[];
  unchangedCount: number;
  warnings: ScanWarning[];
  scanCounts: VaultScanResult['counts'];
  remoteCounts: {
    posts: number;
    pages: number;
    books: number;
    assets: number;
    totalManaged: number;
  };
}

export interface SyncExecutionSummary {
  added: number;
  updated: number;
  deleted: number;
  skipped: number;
  commitSha?: string;
  liveUrl?: string;
}

export type ProgressReporter = (current: number, total: number, label: string) => void;

export interface SiteConfigDraft {
  config: SiteConfigData;
  baseline: SiteConfigData;
  hasBaseline: boolean;
}

export interface SiteConfigData {
  siteUrl: string;
  title: string;
  description: string;
  author: string;
  language?: 'zh' | 'en';
  branding: {
    avatar: string;
    logo: string;
    favicon: string;
    ogImage?: string;
    heroArt?: string;
    defaultCover: string;
  };
  urlReplacements: Array<{ from: string; to: string }>;
  disabledUrlReplacements: Array<{ from: string; to: string }>;
  content: {
    heroPost: string;
    homeDefaultView: 'latest' | 'hot' | 'recommended';
  };
  social: Array<{ id: string; name: string; href: string }>;
  entries: Array<{ href: string; label: string; title: string; description: string }>;
  navigation: {
    header: Array<{ href: string; label: string; exact?: boolean }>;
  };
  footer: {
    startYear: number;
    hosting: { name: string; url: string };
    icpBeian: string;
    policeBeian: string;
    customHtml: string;
  };
  integrations: {
    comments: {
      provider: 'artalk';
      enabled: boolean;
      server: string;
      site: string;
      showPageViews?: boolean;
      showSiteViews?: boolean;
    };
    analytics?: {
      provider?: 'off' | 'ga' | 'umami' | 'cloudflare';
      gaId: string;
      umamiWebsiteId: string;
      umamiScriptUrl: string;
      cloudflareToken: string;
    };
  };
  watermark?: {
    enabled: boolean;
    type?: 'text' | 'image' | 'tile';
    position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'center';
    opacity?: number;
    scale?: number;
    margin?: number;
    minWidth: number;
    text: string;
    image?: string;
    imageDark?: string;
    autoContrast?: boolean;
    color?: string;
    colorDark?: string;
  };
  dev?: {
    allowedHosts: string[];
  };
}
