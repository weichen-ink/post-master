import { computeGitBlobSha1 } from './hash';

export interface PublishFile {
  repoPath: string;
  byteLength: number;
  displayName: string;
  content?: string;
  bytes?: Uint8Array;
  loadBytes?: () => Promise<Uint8Array>;
  expectedSha?: string;
}

export async function readPublishFile(file: PublishFile): Promise<string | Uint8Array> {
  const data = file.content ?? file.bytes ?? await file.loadBytes?.();
  if (data === undefined) throw new Error('Missing content for ' + file.displayName);
  if (file.expectedSha && computeGitBlobSha1(data) !== file.expectedSha) {
    throw new Error('File changed after the sync preview: ' + file.displayName);
  }
  return data;
}

export interface SiteAsset {
  path: string;
  bytes: Uint8Array;
}

export function isVersionedSiteAssetPath(path: string): boolean {
  return /^src\/assets\/(?:site-logo|site-favicon|site-og|watermark\/wm-(?:light|dark))-[a-f0-9]{40}\.(?:png|jpe?g|webp|svg)$/.test(path);
}
