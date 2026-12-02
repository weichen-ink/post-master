import { DEFAULT_SITE_CONFIG } from '../constants';
import type { SiteConfigData } from '../types';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

const defaults: SiteConfigData = DEFAULT_SITE_CONFIG;

const listItems: Record<string, Record<string, unknown>> = {
  'navigation.header': { href: '', label: '', exact: false },
  social: { id: '', name: '', href: '' },
  entries: { href: '', label: '', title: '', description: '' },
  urlReplacements: { from: '', to: '' },
  disabledUrlReplacements: { from: '', to: '' },
};

export function normalizeSiteConfig(raw: unknown, fallback: SiteConfigData = defaults) {
  let repaired = false;
  const repair = (value: unknown) => {
    repaired = true;
    return value;
  };

  function normalize(value: unknown, shape: unknown, backup: unknown, path = ''): unknown {
    if (value === undefined) return JSON.parse(JSON.stringify(backup ?? shape));
    if (Array.isArray(shape)) {
      if (!Array.isArray(value)) return repair(normalize(undefined, shape, backup, path));
      const itemShape = listItems[path];
      return value.flatMap((item) => {
        if (itemShape && asRecord(item)) return [normalize(item, itemShape, itemShape, path)];
        if (!itemShape && typeof item === 'string') return [item];
        repair(null);
        return [];
      });
    }
    const fields = asRecord(shape);
    if (fields) {
      const record = asRecord(value);
      if (!record) return repair(normalize(undefined, shape, backup, path));
      const backupFields = asRecord(backup);
      return {
        ...record,
        ...Object.fromEntries(Object.entries(fields).map(([key, field]) => [
          key,
          normalize(record[key], field, backupFields?.[key], path ? path + '.' + key : key),
        ])),
      };
    }
    if (typeof value !== typeof shape) return repair(backup ?? shape);
    return value;
  }

  const record = asRecord(raw);
  const config = normalize(raw, defaults, fallback) as SiteConfigData;
  if (config.language !== 'en' && config.language !== 'zh') {
    config.language = fallback.language ?? 'zh';
    repaired = true;
  }
  if (!['latest', 'hot', 'recommended'].includes(config.content.homeDefaultView)) {
    config.content.homeDefaultView = fallback.content.homeDefaultView;
    repaired = true;
  }
  if (config.integrations.comments.provider !== 'artalk') {
    config.integrations.comments.provider = 'artalk';
    repaired = true;
  }
  return { config, repaired, invalidRoot: raw !== undefined && !record };
}

/** Apply draft edits over current site values, recording fields edited on both sides. */
export function mergeSiteConfigDraft(
  baseline: SiteConfigData,
  draft: SiteConfigData,
  current: SiteConfigData,
  hasBaseline: boolean,
  preferCurrentOnConflict = false
) {
  const conflicts: string[] = [];
  const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

  function merge(before: unknown, edited: unknown, latest: unknown, path = ''): unknown {
    if (equal(before, edited)) return latest;
    const editedFields = asRecord(edited);
    const base = asRecord(before);
    const remote = asRecord(latest);
    if (editedFields && base && remote) {
      return {
        ...remote,
        ...Object.fromEntries(Object.entries(editedFields).map(([key, value]) => [
          key,
          merge(base[key], value, remote[key], path ? path + '.' + key : key),
        ])),
      };
    }
    if (hasBaseline && !equal(before, latest) && !equal(edited, latest)) {
      conflicts.push(path);
      if (preferCurrentOnConflict) return latest;
    }
    return edited;
  }

  const config = merge(baseline, draft, current) as SiteConfigData;
  return { config, conflicts };
}

export type SiteConfigDiffField =
  | 'title'
  | 'siteUrl'
  | 'branding.logo'
  | 'branding.favicon'
  | 'branding.ogImage'
  | 'language'
  | 'description'
  | 'author'
  | 'content.heroPost'
  | 'content.homeDefaultView'
  | 'navigation.header'
  | 'social'
  | 'entries'
  | 'integrations.comments'
  | 'integrations.analytics'
  | 'watermark'
  | 'urlReplacements'
  | 'footer';

/** Return the list of user-editable Website Settings sections/fields that differ between local and remote. */
export function diffSiteConfigs(local: SiteConfigData, remote: SiteConfigData): SiteConfigDiffField[] {
  const diffs: SiteConfigDiffField[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  if ((local.title ?? '') !== (remote.title ?? '')) diffs.push('title');
  if ((local.siteUrl ?? '') !== (remote.siteUrl ?? '')) diffs.push('siteUrl');
  if ((local.branding?.logo ?? '') !== (remote.branding?.logo ?? '')) diffs.push('branding.logo');
  if ((local.branding?.favicon ?? '') !== (remote.branding?.favicon ?? '')) diffs.push('branding.favicon');
  if ((local.branding?.ogImage ?? '') !== (remote.branding?.ogImage ?? '')) diffs.push('branding.ogImage');
  if ((local.language ?? 'zh') !== (remote.language ?? 'zh')) diffs.push('language');
  if ((local.description ?? '') !== (remote.description ?? '')) diffs.push('description');
  if ((local.author ?? '') !== (remote.author ?? '')) diffs.push('author');
  if ((local.content?.heroPost ?? '') !== (remote.content?.heroPost ?? '')) diffs.push('content.heroPost');
  if ((local.content?.homeDefaultView ?? 'latest') !== (remote.content?.homeDefaultView ?? 'latest')) {
    diffs.push('content.homeDefaultView');
  }

  const normNav = (cfg: SiteConfigData) =>
    (cfg.navigation?.header ?? []).map((item) => ({
      href: item.href ?? '',
      label: item.label ?? '',
      exact: Boolean(item.exact),
    }));
  if (!same(normNav(local), normNav(remote))) diffs.push('navigation.header');

  const normSocial = (cfg: SiteConfigData) =>
    (cfg.social ?? []).map((item) => ({
      id: item.id ?? '',
      name: item.name ?? '',
      href: item.href ?? '',
    }));
  if (!same(normSocial(local), normSocial(remote))) diffs.push('social');

  const normEntries = (cfg: SiteConfigData) =>
    (cfg.entries ?? []).map((item) => ({
      href: item.href ?? '',
      label: item.label ?? '',
      title: item.title ?? '',
      description: item.description ?? '',
    }));
  if (!same(normEntries(local), normEntries(remote))) diffs.push('entries');

  const normComments = (cfg: SiteConfigData) => ({
    provider: cfg.integrations?.comments?.provider ?? 'artalk',
    enabled: Boolean(cfg.integrations?.comments?.enabled),
    server: cfg.integrations?.comments?.server ?? '',
    site: cfg.integrations?.comments?.site ?? '',
    showPageViews: cfg.integrations?.comments?.showPageViews !== false,
    showSiteViews: cfg.integrations?.comments?.showSiteViews !== false,
  });
  if (!same(normComments(local), normComments(remote))) diffs.push('integrations.comments');

  const normAnalytics = (cfg: SiteConfigData) => ({
    provider: cfg.integrations?.analytics?.provider ?? 'off',
    gaId: cfg.integrations?.analytics?.gaId ?? '',
    umamiWebsiteId: cfg.integrations?.analytics?.umamiWebsiteId ?? '',
    umamiScriptUrl: cfg.integrations?.analytics?.umamiScriptUrl ?? '',
    cloudflareToken: cfg.integrations?.analytics?.cloudflareToken ?? '',
  });
  if (!same(normAnalytics(local), normAnalytics(remote))) diffs.push('integrations.analytics');

  const normWatermark = (cfg: SiteConfigData) => ({
    enabled: Boolean(cfg.watermark?.enabled),
    type: cfg.watermark?.type ?? 'text',
    position: cfg.watermark?.position ?? 'bottom-right',
    opacity: cfg.watermark?.opacity ?? 0.65,
    scale: cfg.watermark?.scale ?? 0.16,
    margin: cfg.watermark?.margin ?? 24,
    minWidth: cfg.watermark?.minWidth ?? 1000,
    text: cfg.watermark?.text ?? '',
    image: cfg.watermark?.image ?? '',
    imageDark: cfg.watermark?.imageDark ?? '',
    autoContrast: cfg.watermark?.autoContrast !== false,
    color: cfg.watermark?.color ?? '#ffffff',
    colorDark: cfg.watermark?.colorDark ?? '#111827',
  });
  if (!same(normWatermark(local), normWatermark(remote))) diffs.push('watermark');

  const normUrlReplacements = (rules: SiteConfigData['urlReplacements']) =>
    (rules ?? [])
      .filter((r) => Boolean(r.from))
      .map((r) => ({ from: r.from ?? '', to: r.to ?? '' }));
  if (
    !same(normUrlReplacements(local.urlReplacements), normUrlReplacements(remote.urlReplacements)) ||
    !same(normUrlReplacements(local.disabledUrlReplacements), normUrlReplacements(remote.disabledUrlReplacements))
  ) {
    diffs.push('urlReplacements');
  }

  const normFooter = (cfg: SiteConfigData) => ({
    startYear: cfg.footer?.startYear ?? 0,
    hostingName: cfg.footer?.hosting?.name ?? '',
    hostingUrl: cfg.footer?.hosting?.url ?? '',
    icpBeian: cfg.footer?.icpBeian ?? '',
    policeBeian: cfg.footer?.policeBeian ?? '',
    customHtml: cfg.footer?.customHtml ?? '',
  });
  if (!same(normFooter(local), normFooter(remote))) diffs.push('footer');

  return diffs;
}
