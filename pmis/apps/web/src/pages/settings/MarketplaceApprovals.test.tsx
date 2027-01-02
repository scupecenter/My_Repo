import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { api, ApiError } from '@/api/client';
import { resetMarketplaceApprovalsMock } from '@/mocks/handlers.settings';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings, Screens, Marketplace approvals (FT-32 PART 2, contract 0.15.5073): requests with role separation (requester, approver, installer), expiry and
 * withdrawal, release records with the scan record and the compatibility check, and the approval settings. Each test resets the mock world.
 */
const page = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/marketplace-approvals', locale });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

afterEach(async () => {
  resetMarketplaceApprovalsMock();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('Settings, Marketplace approvals (FT-32 PART 2)', () => {
  it('shows the settings line, a request by another person with its roles, and the releases with scan and compatibility', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('mpa-settings-line')).toHaveTextContent('A request stays open 30 days. Approver alerts: On. Records are kept 365 days and are never deleted.');
    const reqs = await screen.findByTestId('mpa-requests');
    expect(within(reqs).getByText(/Install · switch:weather/)).toBeInTheDocument();
    expect(within(reqs).getByText('Requested by Sara')).toBeInTheDocument();
    // releases: a passed scan with its fingerprint and date, a failed scan that cannot be enabled
    const rels = await screen.findByTestId('mpa-releases');
    expect(within(rels).getByText('Scan passed')).toBeInTheDocument();
    expect(within(rels).getByText(/Fingerprint: sha256:aaaa1111bbbb2222/)).toBeInTheDocument();
    expect(within(rels).getByText('Scan failed')).toBeInTheDocument();
    expect(within(rels).getByText(/Cannot be enabled: .*security scan of this release has not passed/)).toBeInTheDocument();
  });

  it('approves another person\'s request; the approver may not apply it, a third admin must', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    const list = await screen.findByTestId('mpa-requests');
    const row = (await within(list).findByText('Requested by Sara')).closest('li')!;
    const id = row.getAttribute('data-testid')!.replace('mpa-req-', '');
    await u.click(within(row).getByTestId(`mpa-approve-${id}`));
    await u.type(await screen.findByTestId('mpa-decide-dialog-reason'), 'Fine for the site map');
    await u.click(screen.getByTestId('mpa-decide-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`mpa-req-status-${id}`)).toHaveTextContent('Approved'));
    expect(screen.getByTestId(`mpa-req-roles-${id}`)).toHaveTextContent(/Requested by Sara · Decided by /);
    // the approver may not apply an own decision: no apply button, the separation note shows (the apply path is covered by the api doors test)
    expect(screen.queryByTestId(`mpa-apply-${id}`)).toBeNull();
    expect(screen.getByTestId(`mpa-separation-${id}`)).toHaveTextContent('Another System Admin');
  }, 30_000);

  it('a requester cannot decide or apply an own request, and may withdraw it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mpa-new'));
    await u.type(await screen.findByTestId('mpa-card-key'), 'switch:outbound');
    await pickSelect(u, screen.getByTestId('mpa-action'), 'suspend');
    await u.click(screen.getByTestId('mpa-new-dialog-submit'));
    const mine = (await screen.findAllByText(/Suspend · switch:outbound/))[0]!.closest('li')!;
    const id = mine.getAttribute('data-testid')!.replace('mpa-req-', '');
    // no approve, decline or apply for the requester; the withdraw button is there
    expect(within(mine).queryByTestId(`mpa-approve-${id}`)).toBeNull();
    expect(within(mine).queryByTestId(`mpa-decline-${id}`)).toBeNull();
    // the server refuses the same step through the API (database rule)
    const cur = (await api.get<{ id: string; row_version: number }[]>('/settings/marketplace/requests')).find((r) => r.id === id)!;
    expect(await errCode(api.put(`/settings/marketplace/requests/${id}/decision`, { version: cur.row_version, body: { approve: true, reason: 'Self approve' } }))).toBe('409:invalid_transition');
    await u.click(within(mine).getByTestId(`mpa-withdraw-${id}`));
    await u.click(await screen.findByTestId('mpa-withdraw-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`mpa-req-status-${id}`)).toHaveTextContent('Withdrawn'));
  }, 30_000);

  it('records a release with its scan, and a failed or out-of-range release cannot be enabled', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mpa-release-new'));
    await u.type(await screen.findByTestId('mpa-r-card'), 'ui:avatars');
    await u.type(screen.getByTestId('mpa-r-version'), '1.1.0');
    await u.type(screen.getByTestId('mpa-r-fp'), 'sha256:eeee5555ffff6666');
    await pickSelect(u, screen.getByTestId('mpa-r-scan'), 'scan_pass');
    await u.type(screen.getByTestId('mpa-r-result'), 'gitleaks and semgrep clean');
    await u.type(screen.getByTestId('mpa-release-dialog-reason'), 'Scanned in CI');
    await u.click(screen.getByTestId('mpa-release-dialog-submit'));
    const rels = await screen.findByTestId('mpa-releases');
    await within(rels).findByText('ui:avatars · 1.1.0');
    // enabling the scan_fail release is refused by the compatibility check
    const all = await api.get<{ id: string; scan_status: string; row_version: number }[]>('/settings/marketplace/releases');
    const bad = all.find((r) => r.scan_status === 'scan_fail')!;
    expect(await errCode(api.put(`/settings/marketplace/releases/${bad.id}/enabled`, { version: bad.row_version, body: { enabled: true, reason: 'Try it' } }))).toBe('422:validation_failed');
    // the good release enables through the screen
    const good = all.find((r) => r.scan_status === 'scan_pass')!;
    await u.click(within(rels).getByTestId(`mpa-rel-toggle-${good.id}`));
    await u.type(await screen.findByTestId('mpa-enable-dialog-reason'), 'Ready to use');
    await u.click(screen.getByTestId('mpa-enable-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`mpa-rel-enabled-${good.id}`)).toHaveTextContent('On'));
  }, 30_000);

  it('records a Connect Mobile release with its download link from settings only, then enables it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mpa-release-new'));
    await u.type(await screen.findByTestId('mpa-r-card'), 'mobile:connect-mobile-android');
    await u.type(screen.getByTestId('mpa-r-version'), '1.0.0');
    await u.type(screen.getByTestId('mpa-r-url'), 'https://downloads.example.invalid/connect-mobile-1.0.0.apk');
    await u.type(screen.getByTestId('mpa-r-fp'), 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    await pickSelect(u, screen.getByTestId('mpa-r-scan'), 'scan_pass');
    await u.type(screen.getByTestId('mpa-r-result'), 'gitleaks and semgrep clean');
    await u.type(screen.getByTestId('mpa-r-log'), 'Android app (APK).');
    await u.type(screen.getByTestId('mpa-r-log-ar'), 'تطبيق أندرويد (APK).');
    await u.type(screen.getByTestId('mpa-release-dialog-reason'), 'First mobile release');
    await u.click(screen.getByTestId('mpa-release-dialog-submit'));
    const rels = await screen.findByTestId('mpa-releases');
    await within(rels).findByText('mobile:connect-mobile-android · 1.0.0');
    const all = await api.get<{ id: string; card_key: string; changelog_en: string; changelog_ar: string; row_version: number }[]>('/settings/marketplace/releases');
    const rel = all.find((r) => r.card_key === 'mobile:connect-mobile-android')!;
    expect(rel.changelog_en.startsWith('https://downloads.example.invalid/connect-mobile-1.0.0.apk')).toBe(true);
    expect(rel.changelog_ar.startsWith('https://downloads.example.invalid/connect-mobile-1.0.0.apk')).toBe(true);
    await u.click(within(rels).getByTestId(`mpa-rel-toggle-${rel.id}`));
    await u.type(await screen.findByTestId('mpa-enable-dialog-reason'), 'Ready for users');
    await u.click(screen.getByTestId('mpa-enable-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`mpa-rel-enabled-${rel.id}`)).toHaveTextContent('On'));
    const apps = await api.get<{ items: { card_key: string; changelog_en: string }[] }>('/connect-mobile/app-releases');
    expect(apps.items.map((x) => x.card_key)).toContain('mobile:connect-mobile-android');
  }, 30_000);

  it('saves the approval settings with a reason and shows them', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mpa-settings-edit'));
    const ttl = await screen.findByTestId('mpa-ttl');
    await u.clear(ttl);
    await u.type(ttl, '14');
    await u.click(screen.getByTestId('mpa-alerts'));
    await u.type(screen.getByTestId('mpa-settings-dialog-reason'), 'Shorter lifetime');
    await u.click(screen.getByTestId('mpa-settings-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('mpa-settings-line')).toHaveTextContent('A request stays open 14 days. Approver alerts: Off.'));
  }, 30_000);

  it('renders Arabic and RTL', async () => {
    await signIn('pm');
    page('ar');
    expect((await screen.findAllByText('موافقات سوق الإضافات')).length).toBeGreaterThan(0);
    expect(document.documentElement.dir).toBe('rtl');
    expect(await screen.findByTestId('mpa-settings-line')).toHaveTextContent('يبقى الطلب مفتوحًا 30 يومًا');
  });
});
