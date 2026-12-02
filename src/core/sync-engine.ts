import { Platform, type App, type TFile } from 'obsidian';
import { DEFAULT_SITE_CONFIG, MANAGED_COLLECTION_DIRS, SECRET_STORAGE_KEY } from '../constants';
import type {
  BatchSyncPlan,
  ContentCollection,
  OperationLogEntry,
  PostMasterSettings,
  ProgressReporter,
  PublishedFile,
  SiteConfigData,
  SyncDiffItem,
  SyncExecutionSummary,
} from '../types';
import { GitHubApiClient, PublishBranchChanged, type AtomicUploadInput, type RemoteTreeEntry, type RepoVerifyResult } from './github-client';
import type { SiteAsset } from './publish-file';
import { computeGitBlobSha1 } from './hash';
import { normalizeSiteConfig } from './site-config';
import { LocalTemplateBackend } from './local-exporter';
import { isPathInExcludedFolders, parseExcludedFolderPrefixes, VaultScanner } from './scanner';
import { buildLiveNoteUrl, normalizeContentBaseDir } from './url-helper';

export class SecretTokenManager {
  private app: App;
  private getSettings: () => PostMasterSettings;

  constructor(app: App, getSettings: () => PostMasterSettings) {
    this.app = app;
    this.getSettings = getSettings;
  }

  supportsSecretStorage(): boolean {
    return Boolean(
      this.app.secretStorage &&
        typeof this.app.secretStorage.getSecret === 'function' &&
        typeof this.app.secretStorage.setSecret === 'function'
    );
  }

  getToken(): string {
    const settings = this.getSettings();
    const secretId = settings.githubTokenSecretId || SECRET_STORAGE_KEY;
    if (!this.supportsSecretStorage()) return '';
    try {
      return this.app.secretStorage!.getSecret(secretId)?.trim() || '';
    } catch {
      return '';
    }
  }

  setToken(token: string): boolean {
    if (!this.supportsSecretStorage()) return false;
    const secretId = this.getSettings().githubTokenSecretId || SECRET_STORAGE_KEY;
    try {
      this.app.secretStorage!.setSecret(secretId, token.trim());
      return true;
    } catch {
      return false;
    }
  }
}

const SITE_CONFIG_PATH = 'site.config.json';

export class PostMasterSyncEngine {
  private app: App;
  private getSettings: () => PostMasterSettings;
  readonly tokenManager: SecretTokenManager;
  readonly scanner: VaultScanner;
  private cachedSiteUrl = '';
  private cachedSiteTarget = '';
  private cachedHeroPost = '首页.md';
  private syncInFlight = false;

  constructor(
    app: App,
    getSettings: () => PostMasterSettings,
    private readonly persistOwnership: () => Promise<void> = async () => {},
    private readonly recordOperation?: (
      operation: OperationLogEntry['operation'],
      status: OperationLogEntry['status'],
    ) => Promise<void>,
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.tokenManager = new SecretTokenManager(app, getSettings);
    this.scanner = new VaultScanner(app);
  }

  isBusy(): boolean {
    return this.syncInFlight;
  }

  private async runExclusiveSync<T>(operation: OperationLogEntry['operation'], work: () => Promise<T>): Promise<T> {
    if (this.syncInFlight) {
      throw new Error('Another publish or batch sync operation is already in progress.');
    }
    this.syncInFlight = true;
    let status: OperationLogEntry['status'] = 'failed';
    try {
      const result = await work();
      status = 'success';
      return result;
    } catch (error) {
      if (error instanceof PublishBranchChanged) status = 'branchChanged';
      throw error;
    } finally {
      this.syncInFlight = false;
      // Logging failures must never replace a publishing result.
      await this.recordOperation?.(operation, status).catch(() => {});
    }
  }

  isExcluded(file: TFile): boolean {
    return isPathInExcludedFolders(file.path, parseExcludedFolderPrefixes(this.getSettings().excludedFolders || ''));
  }

  hasGitHubConfig(): boolean {
    const s = this.getSettings();
    return Boolean(s.githubOwner.trim() && s.githubRepo.trim() && this.tokenManager.getToken());
  }

  hasLocalConfig(): boolean {
    if (!__POST_MASTER_LOCAL_EXPORT__ || Platform?.isMobile) return false;
    const s = this.getSettings();
    return Boolean(s.enableLocalExport && s.localTemplatePath.trim());
  }

  getActiveMode(): 'github' | 'local' | null {
    if (this.hasLocalConfig()) return 'local';
    if (this.hasGitHubConfig()) return 'github';
    return null;
  }

  createGitHubClient(): GitHubApiClient {
    const s = this.getSettings();
    return new GitHubApiClient({
      owner: s.githubOwner,
      repo: s.githubRepo,
      branch: s.githubBranch || 'main',
      token: this.tokenManager.getToken(),
      contentBaseDir: s.contentBaseDir,
    });
  }

  createLocalBackend(): LocalTemplateBackend {
    if (__POST_MASTER_LOCAL_EXPORT__ && !Platform?.isMobile) {
      const s = this.getSettings();
      return new LocalTemplateBackend(s.localTemplatePath, s.contentBaseDir);
    }
    throw new Error('Local export is available in the separate desktop build.');
  }

  async verifyGitHubConnection(): Promise<RepoVerifyResult> {
    const client = this.createGitHubClient();
    const res = await client.verifyRepository();
    if (res.ok) {
      await this.refreshPublishingSite('github');
    }
    return res;
  }

  async refreshPublishingSite(mode = this.getActiveMode()): Promise<void> {
    if (!mode) return;
    const target = this.getTarget(mode);
    if (target.key === this.cachedSiteTarget) return;
    try {
      const file = SITE_CONFIG_PATH;
      const config = target.client
        ? (await target.client.readJsonFile<Partial<SiteConfigData>>(file)).data
        : await target.local!.readJsonFile<Partial<SiteConfigData>>(file);
      this.cacheSiteLinks(target.key, config);
    } catch {
      // Publishing remains available while site link configuration is unavailable.
    }
  }

  private cacheSiteLinks(target: string, config?: Partial<SiteConfigData> | null): void {
    this.cachedSiteTarget = target;
    const siteUrl = typeof config?.siteUrl === 'string' ? config.siteUrl.trim() : '';
    this.cachedSiteUrl = /^https?:\/\//i.test(siteUrl) ? siteUrl : '';
    const heroPost = config?.content?.heroPost;
    this.cachedHeroPost = typeof heroPost === 'string' && heroPost ? heroPost : DEFAULT_SITE_CONFIG.content.heroPost;
  }

  resolveEffectiveSiteUrl(): string {
    const s = this.getSettings();
    if (s.siteUrlOverride && s.siteUrlOverride.trim()) {
      return s.siteUrlOverride.trim().replace(/\/+$/, '');
    }
    const mode = this.getActiveMode();
    if (mode && this.getTarget(mode).key === this.cachedSiteTarget && this.cachedSiteUrl) {
      return this.cachedSiteUrl.replace(/\/+$/, '');
    }
    return DEFAULT_SITE_CONFIG.siteUrl;
  }

  resolveEffectiveHeroPost(): string {
    const mode = this.getActiveMode();
    return mode && this.getTarget(mode).key === this.cachedSiteTarget
      ? this.cachedHeroPost
      : DEFAULT_SITE_CONFIG.content.heroPost;
  }

  private summarizeRemoteTree(remoteEntries: Map<string, RemoteTreeEntry>): BatchSyncPlan['remoteCounts'] {
    let posts = 0;
    let pages = 0;
    let books = 0;
    let assets = 0;

    for (const entry of remoteEntries.values()) {
      if (entry.isNote) {
        if (entry.collection === 'pages') pages++;
        else if (entry.collection === 'books') books++;
        else posts++;
      } else {
        assets++;
      }
    }

    return {
      posts,
      pages,
      books,
      assets,
      totalManaged: remoteEntries.size,
    };
  }

  private getTarget(mode: 'github' | 'local') {
    const settings = this.getSettings();
    const prefix = normalizeContentBaseDir(settings.contentBaseDir);
    const client = mode === 'github' ? this.createGitHubClient() : null;
    const local = mode === 'local' ? this.createLocalBackend() : null;
    const key = client
      ? JSON.stringify([mode, client.owner.toLowerCase(), client.repo.toLowerCase(), client.branch, prefix])
      : JSON.stringify([mode, settings.localTemplatePath.trim(), prefix]);
    const excluded = [...new Set(parseExcludedFolderPrefixes(settings.excludedFolders || ''))].sort();
    const ownershipScope = `${key}:${JSON.stringify(excluded)}`;
    return { key, ownershipScope, client, local, excluded };
  }

  private treeFingerprint(entries: Map<string, RemoteTreeEntry>): string {
    return computeGitBlobSha1(JSON.stringify(
      [...entries.values()].map(({ path, sha }) => [path, sha]).sort(([a], [b]) => a.localeCompare(b))
    ));
  }

  private async fetchTargetTree(preferredMode?: 'github' | 'local') {
    const mode = preferredMode || this.getActiveMode();
    if (!mode) throw new Error('No publishing target configured.');
    const target = this.getTarget(mode);
    if (target.client) {
      const { entries, commitSha } = await target.client.getRemoteManagedTree();
      return { mode, target, entries, snapshot: commitSha };
    }
    const entries = await target.local!.getManagedTree();
    return { mode, target, entries, snapshot: this.treeFingerprint(entries) };
  }

  private ownsPath(scope: string, entry: RemoteTreeEntry, sourcePath?: string): boolean {
    const owned = this.getSettings().publishedFiles?.[scope]?.[entry.path];
    return !!owned && owned.sha === entry.sha && (sourcePath === undefined || owned.sourcePath === sourcePath);
  }

  private async recordPublished(
    target: string,
    scope: string,
    uploads: AtomicUploadInput[],
    sourcePaths: Map<string, string>,
    deletes: string[]
  ): Promise<void> {
    const settings = this.getSettings();
    const records = (settings.publishedFiles ??= {});
    // A write or deletion invalidates older records for this path across scan scopes for this target.
    for (const [key, files] of Object.entries(records)) {
      if (!key.startsWith(`${target}:`)) continue;
      for (const path of deletes) delete files[path];
      for (const { repoPath } of uploads) delete files[repoPath];
      if (!Object.keys(files).length) delete records[key];
    }
    const files: Record<string, PublishedFile> = uploads.length ? (records[scope] ??= {}) : {};
    for (const upload of uploads) {
      files[upload.repoPath] = {
        sha: upload.expectedSha ?? computeGitBlobSha1(upload.content ?? upload.bytes!),
        sourcePath: sourcePaths.get(upload.repoPath)!,
      };
    }
    await this.persistOwnership();
  }

  async buildBatchSyncPlan(options: {
    mode?: 'github' | 'local';
    signal?: AbortSignal;
    onProgress?: ProgressReporter;
  } = {}): Promise<BatchSyncPlan> {
    const s = this.getSettings();
    await this.refreshPublishingSite(options.mode);
    const [{ mode, target, entries: remoteEntries, snapshot }, scan] = await Promise.all([
      this.fetchTargetTree(options.mode),
      this.scanner.scanSharedVault({
        contentBaseDir: s.contentBaseDir,
        excludedFolders: s.excludedFolders,
        computeAssetHashes: true,
        heroPost: this.resolveEffectiveHeroPost(),
        signal: options.signal,
        onProgress: options.onProgress,
      }),
    ]);
    const vaultSnapshot = computeGitBlobSha1(JSON.stringify([
      ...[...scan.notes, ...scan.assets]
        .map(({ vaultPath, targetRepoPath, sha1 }) => [vaultPath, targetRepoPath, sha1])
        .sort(([a], [b]) => (a || '').localeCompare(b || '')),
      ...scan.warnings.map(({ type, name, detail, sourceNote }) => [type, name, detail, sourceNote]).sort(),
    ]));

    const toAdd: SyncDiffItem[] = [];
    const toUpdate: SyncDiffItem[] = [];
    const toDelete: SyncDiffItem[] = [];
    let unchangedCount = 0;

    const desiredPaths = new Set<string>();

    for (const note of scan.notes) {
      desiredPaths.add(note.targetRepoPath);
      const remote = remoteEntries.get(note.targetRepoPath);
      if (!remote) {
        toAdd.push({
          action: 'add',
          itemKind: 'note',
          collection: note.collection,
          repoPath: note.targetRepoPath,
          displayName: note.filename,
          localSha: note.sha1,
          sourceNote: note,
        });
      } else if (remote.sha !== note.sha1) {
        toUpdate.push({
          action: 'update',
          itemKind: 'note',
          collection: note.collection,
          repoPath: note.targetRepoPath,
          displayName: note.filename,
          localSha: note.sha1,
          remoteSha: remote.sha,
          sourceNote: note,
        });
      } else {
        unchangedCount++;
      }
    }

    for (const asset of scan.assets) {
      desiredPaths.add(asset.targetRepoPath);
      const remote = remoteEntries.get(asset.targetRepoPath);
      if (!remote) {
        toAdd.push({
          action: 'add',
          itemKind: 'asset',
          collection: asset.collection,
          repoPath: asset.targetRepoPath,
          displayName: asset.filename,
          localSha: asset.sha1,
          sourceAsset: asset,
        });
      } else if (remote.sha !== asset.sha1) {
        toUpdate.push({
          action: 'update',
          itemKind: 'asset',
          collection: asset.collection,
          repoPath: asset.targetRepoPath,
          displayName: asset.filename,
          localSha: asset.sha1,
          remoteSha: remote.sha,
          sourceAsset: asset,
        });
      } else {
        unchangedCount++;
      }
    }

    for (const [repoPath, remote] of remoteEntries.entries()) {
      if (!desiredPaths.has(repoPath) &&
          (remote.isNote || scan.warnings.length === 0)) {
        toDelete.push({
          action: 'delete',
          itemKind: remote.isNote ? 'note' : 'asset',
          collection: remote.collection,
          repoPath,
          displayName: repoPath.split('/').pop() || repoPath,
          deleteReason: remote.isNote ? 'unpublished-note' : 'unreferenced-asset',
          remoteSha: remote.sha,
        });
      }
    }

    return {
      mode,
      target: target.key,
      ownershipScope: target.ownershipScope,
      snapshot,
      vaultSnapshot,
      toAdd,
      toUpdate,
      toDelete,
      unchangedCount,
      warnings: scan.warnings,
      scanCounts: scan.counts,
      remoteCounts: this.summarizeRemoteTree(remoteEntries),
    };
  }

  async executeBatchSync(
    plan: BatchSyncPlan,
    options: {
      includeDeletes?: boolean;
      onProgress?: ProgressReporter;
    } = {}
  ): Promise<SyncExecutionSummary> {
    return this.runExclusiveSync('batchSync', async () => {
      const target = this.getTarget(plan.mode);
      if (target.key !== plan.target || target.ownershipScope !== plan.ownershipScope) {
        throw new Error('The publishing target or excluded folders changed. Open a new sync preview.');
      }
      const latest = await this.buildBatchSyncPlan({ mode: plan.mode });
      if (latest.snapshot !== plan.snapshot) {
        throw new Error('The publishing branch or local directory changed. Open a new sync preview.');
      }
      if (latest.target !== plan.target || latest.ownershipScope !== plan.ownershipScope ||
          latest.vaultSnapshot !== plan.vaultSnapshot) {
        throw new Error('Vault content or publishing settings changed. Open a new sync preview.');
      }

      if (latest.warnings.some(({ type }) => type === 'duplicate_note' || type === 'duplicate_asset')) {
        throw new Error('Resolve conflicting note paths, URLs or attachment names before syncing.');
      }

      const uploadDiffs = [...latest.toAdd, ...latest.toUpdate];
      const deleteDiffs = options.includeDeletes === true ? latest.toDelete : [];
      const previewedDeletes = new Set(plan.toDelete.map(({ repoPath }) => repoPath));
      if (deleteDiffs.some(({ repoPath }) => !previewedDeletes.has(repoPath))) {
        throw new Error('The cleanup candidates changed. Open a new sync preview.');
      }

      const uploads: AtomicUploadInput[] = [];
      for (const item of uploadDiffs) {
        if (item.itemKind === 'note' && item.sourceNote) {
          uploads.push({
            repoPath: item.repoPath,
            content: item.sourceNote.content,
            byteLength: item.sourceNote.byteLength,
            displayName: item.displayName,
          });
        } else if (item.itemKind === 'asset' && item.sourceAsset) {
          const asset = item.sourceAsset;
          uploads.push({
            repoPath: item.repoPath,
            expectedSha: asset.sha1,
            loadBytes: async () => new Uint8Array(await this.app.vault.readBinary(asset.file)),
            byteLength: asset.byteLength,
            displayName: item.displayName,
          });
        }
      }

      const deletes = deleteDiffs.map((d) => d.repoPath);
      const sourcePaths = new Map(uploadDiffs.map((item) => [
        item.repoPath, (item.sourceNote ?? item.sourceAsset)!.vaultPath,
      ]));

      if (uploads.length === 0 && deletes.length === 0) {
        return {
          added: 0,
          updated: 0,
          deleted: 0,
          skipped: plan.unchangedCount,
        };
      }

      if (target.client) {
        const client = target.client;
        const dateStr = new Date().toISOString().split('T')[0];
        const msg = `sync: batch publish from Obsidian (+${plan.toAdd.length} ~${plan.toUpdate.length} -${deletes.length}) [${dateStr}]`;
        const res = await client.commitAtomicChanges({
          uploads,
          deletes,
          message: msg,
          expectedHead: plan.snapshot,
          onProgress: options.onProgress,
        });

        await this.recordPublished(target.key, plan.ownershipScope, uploads, sourcePaths, deletes);
        return {
          added: plan.toAdd.length,
          updated: plan.toUpdate.length,
          deleted: deletes.length,
          skipped: plan.unchangedCount,
          commitSha: res.commitSha,
        };
      }

      await this.applyLocalChanges(target, plan.snapshot, uploads, sourcePaths, deletes, options.onProgress);

      return {
        added: plan.toAdd.length,
        updated: plan.toUpdate.length,
        deleted: deletes.length,
        skipped: plan.unchangedCount,
      };
    });
  }

  private async applyLocalChanges(
    target: ReturnType<PostMasterSyncEngine['getTarget']>,
    snapshot: string,
    uploads: AtomicUploadInput[],
    sourcePaths: Map<string, string>,
    deletes: string[],
    onProgress?: ProgressReporter
  ): Promise<void> {
    const local = target.local!;
    if (this.treeFingerprint(await local.getManagedTree()) !== snapshot) {
      throw new Error('The local target changed. Open a new sync preview.');
    }
    const applied: { uploads: AtomicUploadInput[]; deletes: string[] } = { uploads: [], deletes: [] };
    try {
      await local.applyAtomicChanges({ uploads, deletes, onProgress, applied });
    } finally {
      if (applied.uploads.length || applied.deletes.length) {
        await this.recordPublished(target.key, target.ownershipScope, applied.uploads, sourcePaths, applied.deletes);
      }
    }
  }

  /**
   * Atomically publish or update a single note + its changed attachments,
   * and automatically clean up stale copies if the note migrated collection `type`.
   */
  async publishSingleNote(
    file: TFile,
    options: {
      mode?: 'github' | 'local';
      onProgress?: ProgressReporter;
    } = {}
  ): Promise<SyncExecutionSummary> {
    return this.runExclusiveSync('publishNote', async () => {
      const s = this.getSettings();
      if (this.isExcluded(file)) {
        throw new Error('This note is inside an excluded folder.');
      }
      await this.refreshPublishingSite(options.mode);
      const [{ target, entries: remoteEntries, snapshot }, scanned] = await Promise.all([
        this.fetchTargetTree(options.mode),
        this.scanner.scanNoteFile(file, s.contentBaseDir),
      ]);

      if (!scanned.isShared || !scanned.note) {
        throw new Error(`Note "${file.name}" does not have share: true`);
      }

      if (scanned.warnings.some(({ type }) => type === 'duplicate_asset')) {
        throw new Error('Resolve conflicting attachment names before publishing.');
      }

      const note = scanned.note;
      const uploads: AtomicUploadInput[] = [];
      const sourcePaths = new Map([[note.targetRepoPath, note.vaultPath]]);
      let added = 0;
      let updated = 0;
      let skipped = 0;

      const remoteNote = remoteEntries.get(note.targetRepoPath);
      if (!remoteNote) {
        added++;
        uploads.push({
          repoPath: note.targetRepoPath,
          content: note.content,
          byteLength: note.byteLength,
          displayName: note.filename,
        });
      } else if (remoteNote.sha !== note.sha1) {
        updated++;
        uploads.push({
          repoPath: note.targetRepoPath,
          content: note.content,
          byteLength: note.byteLength,
          displayName: note.filename,
        });
      } else {
        skipped++;
      }

      for (const asset of scanned.assets) {
        sourcePaths.set(asset.targetRepoPath, asset.vaultPath);
        const buf = await this.app.vault.readBinary(asset.file);
        const bytes = new Uint8Array(buf);
        const sha1 = computeGitBlobSha1(bytes);
        const remoteAsset = remoteEntries.get(asset.targetRepoPath);

        if (!remoteAsset) {
          added++;
          uploads.push({
            repoPath: asset.targetRepoPath,
            bytes,
            byteLength: bytes.byteLength,
            displayName: asset.filename,
          });
        } else if (remoteAsset.sha !== sha1) {
          updated++;
          uploads.push({
            repoPath: asset.targetRepoPath,
            bytes,
            byteLength: bytes.byteLength,
            displayName: asset.filename,
          });
        } else {
          skipped++;
        }
      }

      // A type change can remove only a previous publication of the same vault file.
      const prefix = normalizeContentBaseDir(s.contentBaseDir);
      const otherCollections = (['posts', 'pages', 'books'] as ContentCollection[]).filter(
        (c) => c !== note.collection
      );
      const deletes: string[] = [];
      for (const otherCol of otherCollections) {
        const candidateOldPath = `${prefix}${MANAGED_COLLECTION_DIRS[otherCol]}/${note.filename}`;
        const old = remoteEntries.get(candidateOldPath);
        if (old && this.ownsPath(target.ownershipScope, old, note.vaultPath)) {
          deletes.push(candidateOldPath);
        }
      }

      const siteUrl = this.resolveEffectiveSiteUrl();
      const liveUrl = siteUrl !== DEFAULT_SITE_CONFIG.siteUrl
        ? buildLiveNoteUrl(siteUrl, note.collection, note.slug, note.filename, this.resolveEffectiveHeroPost())
        : undefined;

      if (uploads.length === 0 && deletes.length === 0) {
        return {
          added: 0,
          updated: 0,
          deleted: 0,
          skipped,
          liveUrl,
        };
      }

      if (target.client) {
        const res = await target.client.commitAtomicChanges({
          uploads,
          deletes,
          message: `publish(${note.collection}): ${note.title}`,
          expectedHead: snapshot,
          onProgress: options.onProgress,
        });
        await this.recordPublished(target.key, target.ownershipScope, uploads, sourcePaths, deletes);
        return {
          added,
          updated,
          deleted: deletes.length,
          skipped,
          commitSha: res.commitSha,
          liveUrl,
        };
      }

      await this.applyLocalChanges(target, snapshot, uploads, sourcePaths, deletes, options.onProgress);

      return {
        added,
        updated,
        deleted: deletes.length,
        skipped,
        liveUrl,
      };
    });
  }

  getSiteConfigTarget() {
    const mode = this.getActiveMode();
    if (!mode) return null;
    const target = this.getTarget(mode);
    const label = target.client
      ? target.client.owner + '/' + target.client.repo + ' · ' + target.client.branch
      : this.getSettings().localTemplatePath.trim();
    const folder = target.client?.prefix ?? target.local?.prefix;
    return { mode, key: target.key, label: folder ? label + ' · ' + folder : label };
  }

  async readSiteConfig(preferredMode?: 'github' | 'local', fallback?: SiteConfigData) {
    const mode = preferredMode || this.getActiveMode();
    if (!mode) throw new Error('No publishing target configured');
    const target = this.getTarget(mode);
    const file = await (target.client ?? target.local!).readJsonSource(SITE_CONFIG_PATH);
    let raw: unknown;
    if (file) {
      try {
        raw = JSON.parse(file.source);
      } catch {
        raw = null;
      }
    }

    const { config, repaired, invalidRoot } = normalizeSiteConfig(raw, fallback);
    if (!repaired) this.cacheSiteLinks(target.key, config);
    return { mode, config, sha: file?.sha ?? null, repaired, invalidRoot };
  }

  async writeSiteConfig(
    config: SiteConfigData,
    preferredMode?: 'github' | 'local',
    expectedSha?: string | null,
    expectedTarget?: string,
    assets: SiteAsset[] = []
  ): Promise<void> {
    const message = 'chore(config): update site.config.json via Post Master';
    await this.runExclusiveSync('siteConfig', async () => {
      const mode = preferredMode || this.getActiveMode();
      if (!mode) throw new Error('No publishing target configured');
      const target = this.getTarget(mode);
      if (expectedTarget !== undefined && target.key !== expectedTarget) {
        throw new Error('The publishing target changed. Reopen website settings and try again.');
      }

      if (target.client) {
        if (assets.length) {
          await target.client.writeSiteConfigWithAssets(SITE_CONFIG_PATH, config, assets, message, expectedSha);
        } else {
          await target.client.writeJsonFile(SITE_CONFIG_PATH, config, message, expectedSha);
        }
      } else {
        await target.local!.writeSiteConfigWithAssets(SITE_CONFIG_PATH, config, assets, expectedSha);
      }
      this.cacheSiteLinks(target.key, config);
    });
  }

  prepareSiteAsset(
    kind: 'logo' | 'favicon' | 'og-image' | 'watermark-light' | 'watermark-dark',
    bytes: Uint8Array,
    ext: string
  ): SiteAsset {
    const cleanExt = ext.toLowerCase().replace(/^\./, '');
    if (!['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(cleanExt)) {
      throw new Error('Unsupported image format: .' + cleanExt);
    }
    const filename = kind === 'logo'
      ? 'site-logo'
      : kind === 'favicon'
        ? 'site-favicon'
        : kind === 'og-image'
          ? 'site-og'
          : 'watermark/wm-' + kind.slice('watermark-'.length);
    return { path: 'src/assets/' + filename + '-' + computeGitBlobSha1(bytes) + '.' + cleanExt, bytes };
  }
}
