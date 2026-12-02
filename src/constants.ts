import type { ContentCollection, PostMasterSettings, SiteConfigData } from './types';

export const SECRET_STORAGE_KEY = 'post-master-github-token';

export const MANAGED_COLLECTION_DIRS: Record<ContentCollection, string> = {
  posts: 'src/content/posts',
  pages: 'src/content/pages',
  books: 'src/content/books',
};

export const MAX_GITHUB_BLOB_BYTES = 45 * 1024 * 1024; // 45 MB safety guard for GitHub REST Blob API
export const MAX_TREE_ENTRIES_PER_COMMIT = 100;
export const UPLOAD_CONCURRENCY = 5;

export const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp'
]);

export const VIDEO_EXTENSIONS = new Set([
  'mp4', 'mov', 'webm', 'm4v', 'ogv'
]);

export const AUDIO_EXTENSIONS = new Set([
  'mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'opus', 'oga'
]);

export const DOC_ARCHIVE_EXTENSIONS = new Set([
  'pdf', 'zip', 'rar', '7z', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'
]);

export const ATTACHMENT_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...DOC_ARCHIVE_EXTENSIONS,
]);

export const NOTE_EXTENSIONS = new Set(['md', 'mdx', 'markdown']);

export const DEFAULT_SETTINGS: PostMasterSettings = {
  githubOwner: '',
  githubRepo: '',
  githubBranch: 'main',
  contentBaseDir: '',
  githubTokenSecretId: SECRET_STORAGE_KEY,
  legacyTokenFallback: '',
  repoVerified: false,

  enableLocalExport: false,
  localTemplatePath: '',

  siteUrlOverride: '',
  excludedFolders: '',
  autoCopyUrlOnPublish: true,
  publishedFiles: {},
  operationLogs: [],

  enableShortcodeRender: true,
  enableEditorContextMenu: true,
  enableSidebarRibbon: true,
  language: 'auto',

  bookmarkMetadataCache: {},
};

export const DEFAULT_SITE_CONFIG: SiteConfigData = {
  siteUrl: 'https://example.com',
  title: 'Post Master',
  description: '基于 Obsidian 写作的数字花园与个人博客。',
  author: 'Weichen',
  language: 'zh',
  branding: {
    avatar: '/src/assets/avatar.jpg',
    logo: '',
    favicon: '',
    ogImage: '',
    heroArt: '/src/assets/ink_avatar.png',
    defaultCover: '/src/assets/default-covers',
  },
  urlReplacements: [],
  disabledUrlReplacements: [],
  content: {
    heroPost: '首页.md',
    homeDefaultView: 'latest',
  },
  social: [
    { id: 'github', name: 'GitHub', href: 'https://github.com/' },
    { id: 'rss', name: 'RSS', href: '/rss.xml' },
  ],
  entries: [],
  navigation: {
    header: [
      { href: '/', label: '首页' },
      { href: '/posts', label: '文章' },
      { href: '/categories', label: '分类' },
      { href: '/books', label: '书架' },
      { href: '/about', label: '关于' },
    ],
  },
  footer: {
    startYear: new Date().getFullYear(),
    hosting: { name: '', url: '' },
    icpBeian: '',
    policeBeian: '',
    customHtml: '',
  },
  integrations: {
    comments: {
      provider: 'artalk',
      enabled: false,
      server: '',
      site: '',
      showPageViews: true,
      showSiteViews: true,
    },
    analytics: {
      provider: 'off',
      gaId: '',
      umamiWebsiteId: '',
      umamiScriptUrl: '',
      cloudflareToken: '',
    },
  },
  watermark: {
    enabled: false,
    type: 'text',
    position: 'bottom-right',
    opacity: 0.65,
    scale: 0.16,
    margin: 24,
    minWidth: 1000,
    text: '',
    image: '',
    imageDark: '',
    autoContrast: true,
    color: '#ffffff',
    colorDark: '#111827',
  },
  dev: {
    allowedHosts: [],
  },
};
