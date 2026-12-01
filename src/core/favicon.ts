const IMAGE_EXT = /\.(svg|png|jpe?g|webp|gif|ico|avif)(\?.*)?$/i;

/**
 * Whether a favicon setting is an emoji / short text rather than an image path.
 * Keep in sync with `src/utils/favicon.ts` in the website template.
 */
export function isEmojiFavicon(value: string | undefined): boolean {
  const text = (value ?? '').trim();
  if (!text || text.length > 16) return false;
  if (/^(https?:)?\/\//i.test(text) || text.startsWith('/') || text.startsWith('.')) return false;
  if (IMAGE_EXT.test(text) || /[\\/]/.test(text)) return false;
  const SegmenterCtor = (Intl as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(input: string): Iterable<unknown> } }).Segmenter;
  const graphemes = SegmenterCtor
    ? [...new SegmenterCtor(undefined, { granularity: 'grapheme' }).segment(text)].length
    : [...text].length;
  return graphemes <= 2;
}
