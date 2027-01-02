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

  it('records a release only by uploading its package: the server derives the fingerprint and scan, then re-scans it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mpa-release-new'));
    await u.type(screen.getByTestId('mpa-r-card'), 'ui:avatars');
    await u.type(screen.getByTestId('mpa-r-version'), '1.1.0');
    await u.type(screen.getByTestId('mpa-r-fp'), 'sha256:eeee5555ffff6666');
    await pickSelect(u, screen.getByTestId('mpa-r-scan'), 'scan_pass');
    await u.type(screen.getByTestId('mpa-r-result'), 'gitleaks and semgrep clean');
    await u.type(screen.getByTestId('mpa-release-dialog-reason'), 'Scanned in CI');
    // no file yet: the upload cannot be submitted, and there is no scan field to type a verdict into
    expect(screen.queryByTestId('mpa-r-scan')).toBeNull();
    expect(screen.queryByTestId('mpa-r-fp')).toBeNull();
    expect(screen.getByTestId('mpa-release-dialog-submit')).toBeDisabled();
    const pkg = new File(['avatar package bytes'], 'avatars-1.1.0.zip', { type: 'application/zip' });
    await u.upload(screen.getByTestId('mpa-r-file'), pkg);
    expect(screen.getByTestId('mpa-r-file-line')).toHaveTextContent('avatars-1.1.0.zip');
    await u.type(screen.getByTestId('mpa-r-log'), 'New avatar set');
    await u.type(screen.getByTestId('mpa-release-dialog-reason'), 'Package scanned by the server');
    await u.click(screen.getByTestId('mpa-release-dialog-submit'));
    const rels = await screen.findByTestId('mpa-releases');
    await within(rels).findByText('ui:avatars · 1.1.0');
    // surface to effect: the recorded fingerprint is the server hash of the uploaded bytes, the verdict scan_pass
    const all = await api.get<{ id: string; card_key: string; scan_status: string; fingerprint: string; row_version: number }[]>('/settings/marketplace/releases');
    const mine = all.find((r) => r.card_key === 'ui:avatars')!;
    expect(mine.scan_status).toBe('scan_pass');
    expect(mine.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await screen.findByTestId('mpa-last-scan')).toHaveTextContent(mine.fingerprint);
    // re-scan the stored package through the screen
    await u.click(within(rels).getByTestId(`mpa-rel-rescan-${mine.id}`));
    await u.type(await screen.findByTestId('mpa-rescan-dialog-reason'), 'New signatures');
    await u.click(screen.getByTestId('mpa-rescan-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`mpa-rel-scan-${mine.id}`)).toHaveTextContent('Scan passed'));
    // enabling the scan_fail release is refused by the compatibility check
    const bad = all.find((r) => r.scan_status === 'scan_fail')!;
    expect(await errCode(api.put(`/settings/marketplace/releases/${bad.id}/enabled`, { version: bad.row_version, body: { enabled: true, reason: 'Try it' } }))).toBe('422:validation_failed');
    // a seeded release has no stored package: its re-scan is refused until recorded with the upload
    expect(await errCode(api.post(`/settings/marketplace/releases/${bad.id}/rescan`, { body: { reason: 'Try it' } }))).toBe('422:validation_failed');
    // the good release enables through the screen
    const good = all.find((r) => r.scan_status === 'scan_pass' && r.card_key === 'switch:weather')!;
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

  it('refuses a self-attested scan, metadata without the package, and an infected package', async () => {
    // the old metadata door: a typed scan verdict is refused, and metadata alone records nothing
    expect(await errCode(api.post('/settings/marketplace/releases', {
      body: { card_key: 'ui:avatars', version: '9.9.9', scan_status: 'scan_pass', fingerprint: 'sha256:eeee', scan_result: 'clean', reason: 'Trust me' },
    }))).toBe('422:validation_failed');
      body: { card_key: 'ui:avatars', version: '9.9.9', reason: 'No package' },
    const form = new FormData();
    form.append('file', new File(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'], 'evil.zip'));
    form.append('meta', JSON.stringify({ card_key: 'ui:evil', version: '1.0.0', reason: 'Infected package' }));
    expect(await errCode(api.post('/settings/marketplace/releases/package', { body: form }))).toBe('422:validation_failed');
    const all = await api.get<{ card_key: string }[]>('/settings/marketplace/releases');
    expect(all.some((r) => r.card_key === 'ui:evil' || r.card_key === 'ui:avatars')).toBe(false);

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
    expect(screen.getByTestId('mpa-release-new')).toHaveTextContent('رفع حزمة إصدار');
  });
});
