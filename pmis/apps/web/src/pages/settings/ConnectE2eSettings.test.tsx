import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { ConnectE2eSettings } from './ConnectE2eSettings';

describe('Connect E2E settings (9631)', () => {
  it('switches the door with a reason and saves a new version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/connect-e2e');
    renderApp(<ConnectE2eSettings />);
    expect(await screen.findByTestId('page-e2e-settings')).toBeInTheDocument();
    const box = screen.getByTestId('eset-enabled');
    if (cur.enabled) expect(box).toBeChecked(); else expect(box).not.toBeChecked();
    await userEvent.click(box);
    if (cur.enabled) expect(box).not.toBeChecked(); else expect(box).toBeChecked();
    expect(screen.getByTestId('eset-save')).not.toBeDisabled();
    await userEvent.click(screen.getByTestId('eset-save'));
    const dlg = await screen.findByTestId('eset-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Turn E2E on for the test');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('eset-dialog')).not.toBeInTheDocument());
    const saved = await api.get<{ enabled: boolean; version: number }>('/settings/connect-e2e');
    expect(saved.enabled).toBe(!cur.enabled);
    expect(saved.version).toBe(cur.version + 1);
  });

  it('shows my identity and devices once the door is on', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/connect-e2e');
    if (!cur.enabled) await api.put('/settings/connect-e2e', { version: cur.version, body: { reason: 'Turn E2E on for the test', value: { enabled: true } } });
    renderApp(<ConnectE2eSettings />);
    expect(await screen.findByTestId('page-e2e-settings')).toBeInTheDocument();
    expect(await screen.findByTestId('eset-create-identity')).toBeInTheDocument();
    expect(screen.getByTestId('eset-no-devices')).toBeInTheDocument();
  });

  it('fetches my sealed recovery backup for restore, and deletes the saved settings back to off', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/connect-e2e');
    if (!cur.enabled) await api.put('/settings/connect-e2e', { version: cur.version, body: { reason: 'Turn E2E on for the test', value: { enabled: true } } });
    const identity = await api.get<{ has_identity: boolean }>('/messages/e2e/identity');
    if (!identity.has_identity) {
      await api.post('/messages/e2e/identity', { body: { identity_public_key: 'A'.repeat(43) + '=' } });
    }
    await api.post('/messages/e2e/identity/backup', { body: { recovery_backup: 'sealed-backup-blob' } });
    const fetched = await api.get<{ has_recovery_backup: boolean; recovery_backup: string | null }>('/messages/e2e/identity/backup');
    expect(fetched).toEqual({ has_recovery_backup: true, recovery_backup: 'sealed-backup-blob' });
    const before = await api.get<{ version: number }>('/settings/connect-e2e');
    const deleted = await api.del<{ enabled: boolean; recovery_policy: string }>('/settings/connect-e2e',
      { version: before.version, body: { reason: 'Remove the saved E2E settings' } });
    expect(deleted.enabled).toBe(false);
    expect(deleted.recovery_policy).toBe('optional');
    const after = await api.get<{ enabled: boolean }>('/settings/connect-e2e');
    expect(after.enabled).toBe(false);
  });

  it('refuses a save without If-Match and a bad value', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/connect-e2e');
    await expect(api.put('/settings/connect-e2e', { body: { reason: 'No tag', value: { enabled: true } } })).rejects.toMatchObject({ status: 428 });
    await expect(api.put('/settings/connect-e2e', { version: cur.version, body: { reason: 'Bad key', value: { nope: true } } })).rejects.toMatchObject({ status: 422 });
  });
});
