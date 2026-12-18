import type { Plugin } from 'vite';

/**
 * TEST2-20261218-26 (CLS): the self-hosted fonts are Vite assets with hashed
 * file names, so index.html cannot name them for a static preload. Without a
 * preload the browser only discovers a font after the CSS bundle loads and
 * text paints in the fallback face first; the swap then shifts layout.
 *
 * This build-only plugin reads the emitted bundle, picks the primary text
 * faces — weight 400, plus a variable face whose name carries no weight
 * (e.g. the Latin variable font) — for every subset, and injects a preload
 * link for each into the built index.html. Heavier display weights stay
 * lazy: they cover headings only, and preloading every weight of every
 * subset would compete with the first paint it is meant to steady. The
 * selection is by file name only, so it follows a font-family change
 * (Cairo today, IBM Plex on newer main) with no edit here.
 */
export function primaryFontAssets(fileNames: readonly string[]): string[] {
  const primary = fileNames.filter((fileName) => {
    if (!fileName.endsWith('.woff2')) return false;
    const base = fileName.split('/').pop() ?? fileName;
    const weight = /(?:^|[-_])([1-9]00)(?:[-_.]|$)/.exec(base)?.[1];
    return weight === undefined || weight === '400';
  });
  return [...new Set(primary)].sort();
}

export function fontPreloadLinks(fileNames: readonly string[]): string {
  return primaryFontAssets(fileNames)
    .map(
      (fileName) =>
        `    <link rel="preload" href="/${fileName}" as="font" type="font/woff2" crossorigin />`,
    )
    .join('\n');
}

export function injectFontPreload(html: string, fileNames: readonly string[]): string {
  const links = fontPreloadLinks(fileNames);
  if (!links) return html;
  return html.replace('</head>', `${links}\n  </head>`);
}

export function fontPreload(): Plugin {
  return {
    name: 'font-preload',
    apply: 'build',
    transformIndexHtml(html: string, ctx: { bundle?: Record<string, unknown> }): string {
      return injectFontPreload(html, Object.keys(ctx.bundle ?? {}));
    },
  };
}
