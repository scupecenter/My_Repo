import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings review item 5 (contract 0.15.2771): the files and exports limits. The defaults are the former code values. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/file-limits' });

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
    expect(screen.getByTestId('file-limits-env-WORKSPACE_IMPORT_MAX_BYTES')).toHaveTextContent('5,242,880');
    // ARCH46-24: upload/AI memory-protection limits, defaults are the former code values
    expect(screen.getByTestId('file-limits-upload_max_mb')).toHaveValue(200);
    expect(screen.getByTestId('file-limits-upload_concurrent_max')).toHaveValue(8);
    expect(screen.getByTestId('file-limits-upload_inflight_max_mb')).toHaveValue(512);
    expect(screen.getByTestId('file-limits-json_body_max_kb')).toHaveValue(100);
    expect(screen.getByTestId('file-limits-ai_doc_json_max_mb')).toHaveValue(15);
    expect(screen.getByTestId('file-limits-ai_visual_json_max_mb')).toHaveValue(56);
    expect(screen.getByTestId('file-limits-ai_concurrent_max')).toHaveValue(4);
    expect(screen.getByTestId('file-limits-env-SHAM_IMPORT_MAX_BYTES')).toHaveTextContent('5,242,880');
    expect(screen.getByTestId('file-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '300');
    expect(screen.getByTestId('file-limits-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('file-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '40');
    await u.click(screen.getByTestId('file-limits-save'));
    await u.type(await screen.findByTestId('file-limits-dialog-reason'), 'Bigger drawings from contractors');
    await u.click(screen.getByTestId('file-limits-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('file-limits-company_file_max_mb')).toHaveValue(40));
    const cfg = await api.get<{ version: number; company_file_max_mb: number }>('/settings/file-limits');
    expect(cfg).toMatchObject({ version: 1, company_file_max_mb: 40 });
  }, T);

  it('the server refuses a value outside its range, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/file-limits');
    const ok = { company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/file-limits', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ company_file_max_mb: 201 }))).toBe('422:validation_failed');
    expect(await errCode(put({ media_export_max_items: 5 }))).toBe('422:validation_failed');
    expect(await errCode(put({ presence_minutes: 61 }))).toBe('422:validation_failed');
    expect(await errCode(put({ finance_scan_max_rows: 10 }))).toBe('422:validation_failed');
    expect(await errCode(put({ upload_max_mb: 1025 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
    expect(await errCode(put({ upload_max_mb: 0 }))).toBeNull(); // 0 removes the cap, the feature stays on
  }, T);
});
