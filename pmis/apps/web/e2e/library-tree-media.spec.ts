import { expect, test } from '@playwright/test';
import { login } from './helpers';

// L-Tree batch 1b (spec docs/plans/specs/library-tree-view.md): the Media side tree site > year > month, from the items already
// listed; a site filters through the site_id parameter, a month through uploaded_from/uploaded_to, All clears; the map mode
// stays map-only (no tree). The mocks have no /media route, so the spec answers it itself.
const item = (id: string, site: { id: string; code: string }, uploaded_at: string) => ({
  kind: 'snag_photo', id, uploaded_at, state: 'current', mime_type: 'image/png', size_bytes: 100, shot_type: null,
  type: { code: 'S1', name_en: 'Cable snag', name_ar: 'ملاحظة كابل', kind: 'photo' }, site, link: { kind: 'snag', snag_id: 'x', site_id: site.id },
  has_thumbnail: false, download_url: `/files/${id}/download`,
});
const items = [item('a1', { id: 's1', code: 'GS-1' }, '2026-11-20T10:00:00Z'), item('a2', { id: 's1', code: 'GS-1' }, '2026-10-05T10:00:00Z'), item('b1', { id: 's2', code: 'GS-2' }, '2026-11-02T10:00:00Z')];

for (const locale of ['en', 'ar'] as const) {
  test(`L-Tree: the media side tree filters the gallery (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    const seen: string[] = [];
    await page.route('**/media/items**', (route) => { seen.push(new URL(route.request().url()).search); return route.fulfill({ json: { enabled: true, items, page: { limit: 60, next_cursor: null } } }); });
    await page.route('**/media/facets', (route) => route.fulfill({ json: { document_types: [], snag_types: [], registers: [] } }));
    await login(page, 'pm');
    await page.goto('/library/media');
    // site > year > month with counts
    await expect(page.getByTestId('media-tree-node-s:s1')).toContainText('GS-1');
    await expect(page.getByTestId('media-tree-count-s:s1')).toHaveText('2');
    await page.getByTestId('media-tree-node-s:s1').click();
    await expect.poll(() => seen.some((s) => s.includes('site_id=s1'))).toBe(true);
    await page.getByTestId('media-tree-node-y:s1:2026').click();
    await page.getByTestId('media-tree-node-m:s1:2026-11').click();
    await expect.poll(() => seen.some((s) => s.includes('uploaded_from=2026-11-01') && s.includes('uploaded_to=2026-11-30'))).toBe(true);
    await page.getByTestId('media-tree-all').click();
    await expect.poll(() => seen.some((s) => !s.includes('site_id') && !s.includes('uploaded_from'))).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });

  test(`L-Tree: the map mode shows no tree (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await page.route('**/media/items**', (route) => route.fulfill({ json: { enabled: true, items, page: { limit: 60, next_cursor: null } } }));
    await page.route('**/media/facets', (route) => route.fulfill({ json: { document_types: [], snag_types: [], registers: [] } }));
    await login(page, 'pm');
    await page.goto('/library/media?layout=map');
    await expect(page.getByTestId('media-by-map')).toBeVisible();
    await expect(page.locator('[data-testid="media-tree"]')).toHaveCount(0);
  });
}
