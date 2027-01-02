import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { api, ApiError } from '@/api/client';
import { FILE_PROTECTION_FIELDS, type FileProtectionSettings } from '@/api/fileProtection';
import { resetFileProtectionMock } from '@/mocks/handlers.settings';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings > Security > File protection (migration 12241, file protection items 6-7): the screen
 * shows every sanitize + quarantine setting at its safest default, saves changes of each kind
 * (switch, number, choice) with a reason and the loaded version, and the saved values are the
 * ones the API then returns. The server refuses unknown keys, out-of-range numbers, a missing
 * reason and a stale version; a non-admin is refused.
 */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
    { route: '/admin/settings/security/file-protection', locale });

afterEach(async () => {
  resetFileProtectionMock();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('File protection settings (Settings > Security)', () => {
  it('shows all 33 settings at the safest defaults and saves a switch, a number and a choice with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('page-file-protection')).toBeInTheDocument();
    expect(FILE_PROTECTION_FIELDS).toHaveLength(33);
    for (const f of FILE_PROTECTION_FIELDS) {
      expect(screen.getByTestId(`file-protection-${f.section}-${f.key}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('file-protection-sanitize-strip_image_metadata')).toBeChecked();
    expect(screen.getByTestId('file-protection-sanitize-image_quality')).toHaveValue(90);
    expect(screen.getByTestId('file-protection-sanitize-heic_policy')).toHaveValue('scrub_gps');
    expect(screen.getByTestId('file-protection-quarantine-marketplace_require_package_scan')).toBeChecked();
    expect(screen.getByTestId('file-protection-quarantine-marketplace_max_package_mb')).toHaveValue(512);
    expect(screen.getByTestId('file-protection-save')).toBeDisabled();

    // an out-of-range number blocks the save on the screen itself
    const quality = screen.getByTestId('file-protection-sanitize-image_quality');
    await u.clear(quality);
    await u.type(quality, '101');
    expect(screen.getByTestId('file-protection-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('file-protection-save')).toBeDisabled();
    await u.clear(quality);
    await u.type(quality, '80');
    await u.click(screen.getByTestId('file-protection-sanitize-keep_icc_profile'));
    await u.selectOptions(screen.getByTestId('file-protection-quarantine-inbound_scan_failure'), 'reject');
    const retention = screen.getByTestId('file-protection-quarantine-quarantine_retention_days');
    await u.clear(retention);
    await u.type(retention, '45');

    await u.click(screen.getByTestId('file-protection-save'));
    await u.type(await screen.findByTestId('file-protection-dialog-reason'), 'Tighter file protection');
    await u.click(screen.getByTestId('file-protection-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('file-protection-version')).toHaveTextContent('2'));

    // surface to effect: the API now returns exactly what the screen saved
    const cfg = await api.get<FileProtectionSettings>('/settings/file-protection');
    expect(cfg.version).toBe(2);
    expect(cfg.sanitize.image_quality).toBe(80);
    expect(cfg.sanitize.keep_icc_profile).toBe(true);
    expect(cfg.sanitize.strip_image_metadata).toBe(true);
    expect(cfg.quarantine.inbound_scan_failure).toBe('reject');
    expect(cfg.quarantine.quarantine_retention_days).toBe(45);
    expect(cfg.quarantine.marketplace_require_package_scan).toBe(true);
  }, T);

  it('the server refuses unknown keys, out-of-range values, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<FileProtectionSettings>('/settings/file-protection');
    const put = (body: Record<string, unknown>, version = cur.version) =>
      api.put('/settings/file-protection', { version, body: { reason: 'Rules test', ...body } });
    expect(await errCode(put({ sanitize: { nope: true } }))).toBe('422:validation_failed');
    expect(await errCode(put({ sanitize: { image_quality: 39 } }))).toBe('422:validation_failed');
    expect(await errCode(put({ quarantine: { marketplace_max_package_mb: 4097 } }))).toBe('422:validation_failed');
    expect(await errCode(put({ quarantine: { inbound_scan_failure: 'allow' } }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '', sanitize: { pdf_cdr: true } }))).toBe('422:validation_failed');
    expect(await errCode(put({ sanitize: { pdf_cdr: true } }, cur.version + 5))).toBe('412:precondition_failed');
    const after = await api.get<FileProtectionSettings>('/settings/file-protection');
    expect(after.version).toBe(cur.version);
  }, T);

  it('a non-admin cannot read or save the settings', async () => {
    await signIn('engineer');
    expect(await errCode(api.get('/settings/file-protection'))).toBe('403:action_forbidden');
    expect(await errCode(api.put('/settings/file-protection', { version: 1, body: { reason: 'Try it', sanitize: { pdf_cdr: false } } })))
      .toBe('403:action_forbidden');
  }, T);

  it('renders Arabic and RTL', async () => {
    await signIn('pm');
    open('ar');
    expect(await screen.findByTestId('page-file-protection')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'حماية الملفات' })).toBeInTheDocument();
    expect(screen.getByText('إزالة البيانات الوصفية من الصور (EXIF/GPS)')).toBeInTheDocument();
    expect(screen.getByText('اشتراط فحص حزمة سوق الإضافات')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  }, T);
});
