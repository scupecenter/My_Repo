import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { restoreBody, restoreChanges, sectionKeys } from '@/lib/settingHistory';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

const renderSettings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Setting history helpers', () => {
  it('a restore body takes the old value of every shared field and drops the server-only fields', () => {
    const cur = { on: true, text_en: 'b', version: 4, can_edit: true, updated_at: 'x' };
    expect(restoreBody(cur, { on: false, text_en: 'a' })).toEqual({ on: false, text_en: 'a' });
    expect(restoreBody(cur, null)).toBeNull();
    expect(restoreBody(cur, { other: 1 })).toBeNull();
  });
  it('lists only the fields the restore changes', () => {
    expect(restoreChanges({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual([{ field: 'b', before: 2, after: 3 }]);
  });
  it('maps a section to its setting keys', () => {
    expect(sectionKeys('data', 'training')).toContain('ui.training_mode');
    expect(sectionKeys('nope', 'none')).toEqual([]);
  });
});

describe('Setting history', () => {
  it('shows the history of a section and restores a row through the normal save with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/data/training');
    await screen.findByTestId('page-training-mode');
    await u.click(await screen.findByTestId('sh-open'));
    expect(await screen.findByTestId('sh-panel')).toBeInTheDocument();
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
    const btn = (await screen.findAllByTestId(/^sh-restore-/))[0];
    await u.click(btn);
    await u.type(await screen.findByTestId('sh-dialog-reason'), 'Back to the old text');
    await u.click(screen.getByTestId('sh-dialog-submit'));
    await waitFor(async () => expect(await api.get('/settings/training-mode')).toMatchObject({ on: true, text_en: 'Practice data' }));
    await api.put('/settings/training-mode', { version: (await api.get<{ version: number }>('/settings/training-mode')).version, body: { on: false, text_en: '', text_ar: '', reason: 'Reset after test' } });
  });

  it('the working calendar section shows its audit (SET-PROP-10)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderSettings('/admin/settings/sla/calendar');
    await u.click(await screen.findByTestId('sh-open'));
    await screen.findByTestId('sh-panel');
    await u.click(await screen.findByTestId('sh-key-calendar.official_confirmed'));
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
    await u.click(screen.getByTestId('sh-key-calendar.tentative_reminder_days'));
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
  });

  it('exports the change log as CSV (SET-DEEP-28)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderSettings('/admin/settings/data/training');
    await screen.findByTestId('page-training-mode');
    await u.click(await screen.findByTestId('sh-open'));
    await screen.findAllByTestId('sh-row');
    let blob: Blob | null = null;
    URL.createObjectURL = (b: Blob | MediaSource) => { blob = b as Blob; return 'blob:x'; };
    URL.revokeObjectURL = () => undefined;
    await u.click(screen.getByTestId('sh-export'));
    const text = await (blob as unknown as Blob).text();
    expect(text).toContain('When,Who,Reason,Field,Before,After');
    expect(text.split('\n').length).toBeGreaterThan(1);
  });

  it('the Security tab shows history and offers no restore', async () => {
    await signIn('pm');
    renderSettings('/admin/settings/security/locks');
    await userEvent.setup().click(await screen.findByTestId('sh-open'));
    await screen.findByTestId('sh-panel');
    expect(screen.queryAllByTestId(/^sh-restore-/)).toHaveLength(0);
  });

  it('the settings page saves with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/screens/history');
    await screen.findByTestId('page-sh-settings');
    await u.click(screen.getByTestId('sh-restore-on'));
    await u.click(screen.getByTestId('sh-save'));
    await u.type(await screen.findByTestId('sh-dialog-settings-reason'), 'Restore paused');
    await u.click(screen.getByTestId('sh-dialog-settings-submit'));
    await waitFor(async () => expect((await api.get<{ restore: boolean }>('/settings/setting-history')).restore).toBe(false));
  });
});
