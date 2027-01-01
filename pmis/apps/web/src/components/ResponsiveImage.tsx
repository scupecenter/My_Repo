import { useState } from 'react';
import { perfSettings } from '@/lib/perf';
import { mobileImageLoading, pickMobileImageWidth } from '@/lib/mobilePerf';

/**
 * One image, modern formats first: AVIF, then WebP, then the original as the fallback `<img>`.
 * Variant URLs are only offered when the caller actually has them (explicit `avifSrcSet`/`webpSrcSet`,
 * or a `{format}`/`{w}` template in `src`) — a guessed variant that 404s would not fall back in every
 * browser, so nothing is invented. Width/height (or the aspect ratio) reserve the final box, so the
 * page does not shift. Non-critical images load lazily; a critical image (the sign-in logo/background,
 * an opened viewer) is eager, high priority and never lazy. If the chosen variant fails, the picture
 * sources are dropped so the fallback/original image is what actually shows.
 */
interface ResponsiveImageProps {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  sizes?: string;
  /** Candidate widths for a `{w}` template src; defaults to the perf settings. */
  widths?: readonly number[];
  avifSrcSet?: string;
  webpSrcSet?: string;
  /** Shown when the original itself fails to load (once; no error loop). */
  fallbackSrc?: string;
  critical?: boolean;
  className?: string;
  testid?: string;
  'data-active'?: string;
}

function srcSetFor(template: string, format: string, widths: readonly number[]): string | undefined {
  if (!template.includes('{format}')) return undefined;
  if (template.includes('{w}')) return widths.map((w) => `${template.replaceAll('{format}', format).replaceAll('{w}', String(w))} ${w}w`).join(', ');
  return template.replaceAll('{format}', format);
}

export function ResponsiveImage({
  src, alt, width, height, sizes, widths, avifSrcSet, webpSrcSet, fallbackSrc,
  critical = false, className, testid, 'data-active': dataActive,
}: ResponsiveImageProps) {
  const settings = perfSettings();
  const [failed, setFailed] = useState(false);
  const shown = failed && fallbackSrc ? fallbackSrc : src;
  const plain = shown.replaceAll('{format}', 'jpg').replaceAll('{w}', String(pickMobileImageWidth(width ?? 960, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)));
  const avif = avifSrcSet ?? srcSetFor(src, 'avif', widths ?? settings.imageWidths);
  const webp = webpSrcSet ?? srcSetFor(src, 'webp', widths ?? settings.imageWidths);
  // Once the chosen source has failed, drop the <picture> sources: otherwise the browser keeps the
  // failed variant and never shows the fallback/original <img> below.
  const offered: { type: string; srcSet: string }[] = [];
  for (const format of failed ? [] : settings.imageFormats) {
    const set = format === 'avif' ? avif : webp;
    if (set) offered.push({ type: `image/${format}`, srcSet: set });
  }
  const img = (
    <img
      src={plain}
      alt={alt}
      width={width}
      height={height}
      sizes={sizes ?? settings.imageSizes}
      loading={critical || !settings.lazyNonCriticalImages ? 'eager' : mobileImageLoading(critical).loading}
      decoding={mobileImageLoading(critical).decoding}
      fetchPriority={mobileImageLoading(critical).fetchPriority}
      data-critical={critical ? '1' : '0'}
      data-testid={testid}
      data-active={dataActive}
      className={className}
      style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      onError={() => { if (!failed && fallbackSrc) setFailed(true); }}
    />
  );
  if (!offered.length) return img;
  return (
    <picture>
      {offered.map((o) => <source key={o.type} type={o.type} srcSet={o.srcSet} sizes={sizes ?? settings.imageSizes} />)}
      {img}
    </picture>
  );
}
