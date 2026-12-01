import { getLanguage } from 'obsidian';
import type { LanguageSetting } from '../types';
import { en } from './en';
import { zh, type TranslationKey } from './zh';

export function resolveActiveLocale(setting: LanguageSetting = 'auto'): 'zh' | 'en' {
  if (setting === 'zh' || setting === 'en') return setting;
  try {
    const hostLang = typeof getLanguage === 'function' ? (getLanguage() || '').trim() : '';
    if (hostLang) {
      return hostLang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
  } catch {
    // ignore outside host
  }
  return 'zh';
}

export function translate(
  setting: LanguageSetting,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const locale = resolveActiveLocale(setting);
  const dict = locale === 'en' ? en : zh;
  let template = dict[key] ?? zh[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      const escapedKey = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      template = template.replace(new RegExp(`\\{${escapedKey}\\}`, 'g'), () => String(v));
    }
  }
  return template;
}

export type { TranslationKey };
