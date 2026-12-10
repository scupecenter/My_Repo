import { expect, test, type Page, type Response } from '@playwright/test';

// Run only with an already migrated scratch stack. The ERP backend owner provisions
// its synthetic actor and fixtures; this spec never logs in, writes data or seeds anything.
const base = process.env.ERP_DASHBOARD_SCRATCH_URL;
const state = process.env.ERP_DASHBOARD_STORAGE_STATE;
const link = process.env.ERP_DASHBOARD_LINK_ID;
const enabled = process.env.ERP_DASHBOARD_REAL === '1';
const endpoint = '/api/v1';

test.skip(!enabled, 'Opt-in: repaired scratch stack and provisioned ERP fixtures required');

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, storageState: enabled ? state : undefined });

test.beforeEach(async ({ page }) => {
  if (!base || !state || !link || !/^[0-9a-f-]{36}$/i.test(link)) throw new Error('Set ERP_DASHBOARD_SCRATCH_URL, ERP_DASHBOARD_STORAGE_STATE and the synthetic ERP_DASHBOARD_LINK_ID.');
  const url = new URL(base);
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password || url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use the origin of an isolated loopback stack, not a deployed app.');
  }
  // Enforce the read-only contract even if the application later adds an automatic action.
  await page.route('**/api/v1/**', (route) => ['GET', 'HEAD'].includes(route.request().method()) ? route.continue() : route.abort());
});

function realRead(page: Page, path: string, matches: (query: URLSearchParams) => boolean = () => true): Promise<Response> {
  return page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.origin === new URL(base!).origin && url.pathname === endpoint + path && matches(url.searchParams) && r.request().method() === 'GET';
  });
}
async function payload<T>(response: Promise<Response>): Promise<T> {
  const r = await response;
  expect(r.fromServiceWorker()).toBe(false);
  expect(r.status(), r.url()).toBe(200);
  expect(r.headers()['content-type']).toContain('application/json');
  return r.json() as Promise<T>;
}

test('published Dashboard reads reach the real Ops and Settings endpoints', async ({ page }) => {
  const response = realRead(page, '/integration/health');
  await page.goto(`${new URL(base!).origin}/integration/health`);
  const health = await payload<{ links: { link_id: string; code: string; error_rate_24h: number; dead_count: number }[] }>(response);
  const row = health.links.find((h) => h.link_id === link);
  expect(row, 'The fixture link must be visible to the scoped actor').toBeDefined();
  expect(typeof row!.error_rate_24h).toBe('number');
  expect(typeof row!.dead_count).toBe('number');
  await expect(page.getByTestId(`health-${row!.code}`)).toBeVisible();
  await expect(page.getByTestId(`silence-${row!.code}`)).toHaveCount(0);

  const globalResponse = realRead(page, '/settings/integration/global');
  await page.goto(`${new URL(base!).origin}/admin/settings/integration/global`);
  expect(typeof (await payload<{ version: number }>(globalResponse)).version).toBe('number');
  await expect(page.getByTestId('integration-global-settings')).toBeVisible();

  await page.getByTestId('settings-section-integration-links').click();
  await expect(page).toHaveURL(/\/admin\/settings\/integration\/links$/);
  const picker = page.getByTestId('policies-link');
  const [policy] = await Promise.all([
    payload<{ id: string; version: number }>(realRead(page, `/integration/links/${link}/policies`)),
    picker.selectOption(link!),
  ]);
  expect(policy.id).toBe(link);
  expect(Number.isInteger(policy.version) && policy.version > 0).toBe(true);
  await expect(page.getByTestId('policies-editor')).toBeVisible();
  await expect(page.getByTestId('policies-save')).toBeDisabled();
});

test('real Catalogue and Journal render the selected fixture link without writes', async ({ page }) => {
  const catalogueResponse = realRead(page, '/settings/integration/links');
  await page.goto(`${new URL(base!).origin}/integration/links`);
  const catalogue = await payload<{ links: { id: string; code: string; label: string }[] }>(catalogueResponse);
  const picked = catalogue.links.find((row) => row.id === link);
  expect(picked, 'The catalogue includes the fixture link under the scratch actor').toBeDefined();
  await expect(page.getByTestId(`integration-link-${picked!.code}`)).toContainText(picked!.label);

  await page.getByTestId('integration-screen-journal').click();
  await expect(page).toHaveURL(/\/integration\/journal$/);
  const [journal] = await Promise.all([
    payload<{ entries: { id: string; kind: string; at: string }[] }>(realRead(page, '/integration/journal', (q) => q.get('link') === link)),
    page.getByTestId('integration-filter-link').selectOption(link!),
  ]);
  expect(Array.isArray(journal.entries)).toBe(true);
  const section = page.getByTestId('integration-journal');
  if (journal.entries.length) {
    for (const { id, kind, at } of journal.entries.slice(0, 3)) {
      expect(typeof kind).toBe('string');
      expect(Number.isFinite(Date.parse(at))).toBe(true);
      await expect(section.getByTestId(`journal-${id}`)).toBeVisible();
    }
  } else {
    await expect(section.getByTestId('state-empty')).toBeVisible();
  }
});

// This separate acceptance check needs >200 mismatch rows for the same synthetic link.
// Do not skip on null cursor after enabling it: absence of the fixture is not a pass.
test('real reconciliation continues with the exact opaque cursor', async ({ page }) => {
  test.skip(process.env.ERP_DASHBOARD_REQUIRE_CURSOR_FIXTURE !== '1', 'Requires the owner-provisioned 201+ mismatch fixture');
  await page.goto(`${new URL(base!).origin}/integration/reconciliation`);
  const firstResponse = realRead(page, '/integration/reconciliation', (q) => q.get('link') === link && !q.has('cursor'));
  await page.getByTestId('integration-filter-link').selectOption(link!);
  type Slice = { items: { id: string; link_id: string }[]; next_cursor: string | null };
  const first = await payload<Slice>(firstResponse);
  expect(first.items).toHaveLength(200);
  expect(first.items.every((r) => r.link_id === link)).toBe(true);
  expect(typeof first.next_cursor).toBe('string');
  expect(first.next_cursor).toBeTruthy();
  await expect(page.getByTestId(`recon-${first.items[0].id}`)).toBeVisible();

  const secondResponse = realRead(page, '/integration/reconciliation', (q) => q.get('link') === link && q.has('cursor'));
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  const answer = await secondResponse;
  const query = new URL(answer.url()).searchParams;
  expect(query.get('cursor')).toBe(first.next_cursor);
  expect(query.has('limit')).toBe(false);
  const second = await payload<Slice>(Promise.resolve(answer));
  expect(second.items.length).toBeGreaterThan(0);
  const ids = new Set(first.items.map((r) => r.id));
  expect(second.items.every((r) => r.link_id === link && !ids.has(r.id))).toBe(true);
  await expect(page.getByTestId(`recon-${second.items[0].id}`)).toBeVisible();
});
