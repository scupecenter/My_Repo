import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings review item 5 (contract 0.15.2771) and file protection item 5 (migration 12245): the files and exports limits, the company type list, the per-surface upload rate and daily quota, and the 50 MB ceiling. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/file-limits', locale });
const ALL_TYPES = ['pdf', 'jpg', 'png', 'heic', 'gif', 'webp', 'tiff', 'xlsx', 'docx', 'pptx', 'eml', 'msg', 'svg', 'txt'];

describe('Files and exports limits (Settings > Data)', () => {
  it('starts at the former code values, shows the environment limits read-only, and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('file-limits-company_file_max_mb');
    expect(f).toHaveValue(25);
    expect(screen.getByTestId('file-limits-media_export_max_items')).toHaveValue(1000);
    expect(screen.getByTestId('file-limits-presence_minutes')).toHaveValue(5);
    expect(screen.getByTestId('file-limits-finance_scan_max_rows')).toHaveValue(200);
    expect(screen.getByTestId('file-limits-upload_rate_per_minute')).toHaveValue(30);
    expect(screen.getByTestId('file-limits-upload_quota_mb_per_day')).toHaveValue(1024);
    for (const c of ALL_TYPES) expect(screen.getByTestId(`file-limits-type-${c}`)).toBeChecked();
    expect(screen.getByTestId('file-limits-env-SHAM_IMPORT_MAX_BYTES')).toHaveTextContent('5,242,880');
    expect(screen.getByTestId('file-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '51');
    expect(screen.getByTestId('file-limits-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('file-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '40');
    const rate = screen.getByTestId('file-limits-upload_rate_per_minute');
    await u.clear(rate);
    await u.type(rate, '12');
    const quota = screen.getByTestId('file-limits-upload_quota_mb_per_day');
    await u.clear(quota);
    await u.type(quota, '512');
    await u.click(screen.getByTestId('file-limits-type-svg'));
    await u.click(screen.getByTestId('file-limits-type-txt'));
    expect(screen.getByTestId('file-limits-type-svg')).not.toBeChecked();
    await u.click(screen.getByTestId('file-limits-save'));
    await u.type(await screen.findByTestId('file-limits-dialog-reason'), 'Bigger drawings from contractors');
    await u.click(screen.getByTestId('file-limits-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('file-limits-company_file_max_mb')).toHaveValue(40));
    const cfg = await api.get<{ version: number; company_file_max_mb: number; upload_rate_per_minute: number; upload_quota_mb_per_day: number; company_file_allowed_types: string[] }>('/settings/file-limits');
    expect(cfg).toMatchObject({ version: 1, company_file_max_mb: 40, upload_rate_per_minute: 12, upload_quota_mb_per_day: 512 });
    expect(cfg.company_file_allowed_types).toEqual(ALL_TYPES.filter((c) => c !== 'svg' && c !== 'txt'));
    expect(screen.getByTestId('file-limits-upload_rate_per_minute')).toHaveValue(12);
    expect(screen.getByTestId('file-limits-type-pdf')).toBeChecked();
    expect(screen.getByTestId('file-limits-type-svg')).not.toBeChecked();
  }, T);

  it('the server refuses a value outside its range, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/file-limits');
    const ok = { company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, upload_rate_per_minute: 30, upload_quota_mb_per_day: 1024, company_file_allowed_types: ALL_TYPES };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/file-limits', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ company_file_max_mb: 51 }))).toBe('422:validation_failed');
    expect(await errCode(put({ upload_rate_per_minute: 0 }))).toBe('422:validation_failed');
    expect(await errCode(put({ upload_rate_per_minute: 601 }))).toBe('422:validation_failed');
    expect(await errCode(put({ upload_quota_mb_per_day: 9 }))).toBe('422:validation_failed');
    expect(await errCode(put({ upload_quota_mb_per_day: 102401 }))).toBe('422:validation_failed');
    expect(await errCode(put({ company_file_allowed_types: [] }))).toBe('422:validation_failed');
    expect(await errCode(put({ company_file_allowed_types: ['exe'] }))).toBe('422:validation_failed');
    expect(await errCode(put({ media_export_max_items: 5 }))).toBe('422:validation_failed');
    expect(await errCode(put({ presence_minutes: 61 }))).toBe('422:validation_failed');
    expect(await errCode(put({ finance_scan_max_rows: 10 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);

  it('a non-admin is refused read and write, and the page renders in Arabic with the saved values', async () => {
    await signIn('engineer');
    expect(await errCode(api.get('/settings/file-limits'))).toBe('403:action_forbidden');
    expect(await errCode(api.put('/settings/file-limits', { version: 0, body: { reason: 'Rules test', company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, upload_rate_per_minute: 30, upload_quota_mb_per_day: 1024, company_file_allowed_types: ALL_TYPES } }))).toBe('403:action_forbidden');
    await signIn('pm');
    open('ar');
    expect(await screen.findByTestId('file-limits-upload_rate_per_minute')).toHaveValue(12);
    expect(screen.getByTestId('file-limits-upload_quota_mb_per_day')).toHaveValue(512);
    expect(screen.getAllByText('حدود الملفات والتصدير').length).toBeGreaterThan(0);
    expect(screen.getByText('مستند الشركة، أنواع الملفات المسموحة')).toBeInTheDocument();
    expect(screen.getByTestId('file-limits-type-svg')).not.toBeChecked();
  }, T);
});
