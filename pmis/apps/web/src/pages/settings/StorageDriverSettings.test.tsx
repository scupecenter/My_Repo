import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings-completeness audit P15 gap #13 (migration 9637) on #3898: driver change requests + protection. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/storage' });

describe('Storage driver (Settings > Documents)', () => {
  it('shows the live local driver with the keys not set, and files then withdraws a validated change request', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('settings-storage-driver')).toBeInTheDocument();
    expect(screen.getByTestId('sds-driver-local')).toBeInTheDocument();
    expect(screen.getByTestId('sds-bucket')).toHaveTextContent('—');
    expect(screen.getByTestId('sds-keys')).toHaveTextContent('Not set');
    expect(screen.getByTestId('sds-install-note')).toBeInTheDocument();
    // The protection section (signed download links + retention) is on the same screen.
    expect(await screen.findByTestId('settings-storage-protection')).toBeInTheDocument();
    expect(screen.getByTestId('sp9-ttl')).toHaveValue(15);
    // Half-set: an endpoint without a bucket cannot be filed.
    await u.type(screen.getByTestId('sds-input-endpoint'), 'http://minio.example.local:9000');
    expect(screen.getByTestId('sds-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('sds-request-save')).toBeDisabled();
    await u.type(screen.getByTestId('sds-input-bucket'), 'pmis-docs');
    expect(screen.queryByTestId('sds-invalid')).toBeNull();
    expect(screen.getByTestId('sds-request-save')).toBeEnabled();
    await u.click(screen.getByTestId('sds-request-save'));
    await u.type(await screen.findByTestId('sds-dialog-reason'), 'Move the files to MinIO');
    await u.click(screen.getByTestId('sds-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sds-requests')).toHaveTextContent('pmis-docs'));
    const list = await api.get<{ id: string; requested_driver: string; bucket: string; status: string }[]>('/settings/storage-driver/requests');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ requested_driver: 's3', bucket: 'pmis-docs', status: 'pending' });
    // The requester may not mark an own request applied: another System Admin does that.
    expect(screen.getByTestId(`sds-separation-${list[0]!.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`sds-applied-${list[0]!.id}`)).toBeNull();
    await u.click(screen.getByTestId(`sds-withdraw-${list[0]!.id}`));
    await u.type(await screen.findByTestId('sds-withdraw-dialog-reason'), 'Staying on disk for now');
    await u.click(screen.getByTestId('sds-withdraw-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`sds-req-status-${list[0]!.id}`)).toHaveTextContent('Withdrawn'));
  }, T);

  it('the server refuses a half-set S3 target and a second pending request', async () => {
    await signIn('pm');
    const half = { driver: 's3', endpoint: 'http://minio.example.local:9000', reason: 'Move the files to MinIO' };
    expect(await errCode(api.post('/settings/storage-driver/requests', { body: half }))).toBe('422:validation_failed');
    const full = { driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'pmis-docs', region: 'us-east-1', reason: 'Move the files to MinIO' };
    const created = await api.post<{ id: string }>('/settings/storage-driver/requests', { body: full });
    expect(created.id).toBeTruthy();
    expect(await errCode(api.post('/settings/storage-driver/requests', { body: { driver: 'local', reason: 'Back to disk' } }))).toBe('422:validation_failed');
    const wd = await api.post<{ ok: boolean }>(`/settings/storage-driver/requests/${created.id}/withdraw`, { body: { reason: 'Filed for the test only' } });
    expect(wd).toEqual({ ok: true });
  }, T);
});
