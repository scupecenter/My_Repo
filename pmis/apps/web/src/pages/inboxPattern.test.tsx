import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Inbox } from './Inbox';
import { MyWork } from './MyWork';
import { SettingsRoutes } from './settings/Settings';

/** The inbox pattern: preview pane in the notification inbox, and its settings (migration 1048, contract 0.15.1048). */
describe('Inbox pattern', () => {
  it('selecting a notification shows its preview with the quick actions', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Inbox />, { route: '/inbox' });
    const rows = await screen.findAllByTestId(/^inbox-preview-(?!title|body|open|done|later|empty)/);
    expect(screen.getByTestId('inbox-preview-empty')).toBeInTheDocument();
    await u.click(rows[0]!);
    expect(await screen.findByTestId('inbox-preview-title')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-preview-later')).toBeInTheDocument();
  });

  it('My Work shows the preview pane only when Settings turns it on', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const cur = await api.get<{ sections: Record<string, unknown>; version: number }>('/settings/ui-features');
    renderApp(<MyWork />, { route: '/my-work' });
    await screen.findByTestId('page-my-work');
    expect(screen.queryByTestId('my-work-preview')).toBeNull();
    await api.put('/settings/ui-features', { body: { sections: { ...cur.sections, inbox_pattern: { preview: true, auto_select: false, tasks: true, requests: true } }, reason: 'Same pattern' }, headers: { 'If-Match': `"${cur.version}"` } });
    renderApp(<MyWork />, { route: '/my-work' });
    expect((await screen.findAllByTestId('my-work-preview-empty')).length).toBeGreaterThan(0);
  });

  it('Settings turns the preview and the automatic selection on or off, with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/inbox-pattern' });
    await screen.findByTestId('page-ips');
    expect(screen.getByTestId('ips-save')).toBeDisabled();
    await u.click(screen.getByTestId('ips-auto'));
    await u.click(screen.getByTestId('ips-preview'));
    await u.click(screen.getByTestId('ips-save'));
    await u.type(await screen.findByTestId('ips-dialog-reason'), 'Same pattern');
    await u.click(screen.getByTestId('ips-dialog-submit'));
    const s = await api.get<{ sections: { inbox_pattern: { preview: boolean; auto_select: boolean } } }>('/settings/ui-features');
    expect(s.sections.inbox_pattern).toEqual({ preview: false, auto_select: true, tasks: false, requests: true });
  });
});
