import { describe, expect, it } from 'vitest';
import { fontPreloadLinks, injectFontPreload, primaryFontAssets } from '../font-preload';

/** TEST2-20261218-26: only the primary text faces are preloaded, by hashed bundle name. */
describe('font preload selection', () => {
  it('picks the 400 face of every subset and leaves display weights lazy', () => {
    expect(
      primaryFontAssets([
        'assets/index-AbC123.js',
        'assets/cairo-latin-700-XyZ789.woff2',
        'assets/cairo-arabic-400-AbC123.woff2',
        'assets/cairo-latin-400-DeF456.woff2',
        'assets/cairo-arabic-700-GhI012.woff2',
        'assets/cairo-arabic-400-AbC123.woff2',
      ]),
    ).toEqual(['assets/cairo-arabic-400-AbC123.woff2', 'assets/cairo-latin-400-DeF456.woff2']);
  });

  it('picks a variable face with no weight in its name alongside the 400 subset', () => {
    expect(
      primaryFontAssets([
        'assets/ibm-plex-sans-arabic-600-AbC123.woff2',
        'assets/ibm-plex-sans-latin-XyZ789.woff2',
        'assets/ibm-plex-sans-arabic-700-DeF456.woff2',
        'assets/ibm-plex-sans-arabic-400-GhI012.woff2',
      ]),
    ).toEqual(['assets/ibm-plex-sans-arabic-400-GhI012.woff2', 'assets/ibm-plex-sans-latin-XyZ789.woff2']);
  });

  it('emits crossorigin font preload links and injects them into the head', () => {
    const links = fontPreloadLinks(['assets/cairo-arabic-400-AbC123.woff2']);
    expect(links).toBe(
      '    <link rel="preload" href="/assets/cairo-arabic-400-AbC123.woff2" as="font" type="font/woff2" crossorigin />',
    );
    const html = '<html><head><title>Sham EPM</title></head><body></body></html>';
    expect(injectFontPreload(html, ['assets/cairo-arabic-400-AbC123.woff2'])).toContain(
      `${links}\n  </head>`,
    );
    expect(injectFontPreload(html, ['assets/index-AbC123.js'])).toBe(html);
  });
});
