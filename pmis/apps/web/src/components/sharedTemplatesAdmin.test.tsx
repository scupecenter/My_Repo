import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SharedTemplatesAdmin } from './SharedTemplatesAdmin';

describe('item 26: shared templates list in Settings', () => {
  it('an administrator renames and hides a shared template with a reason', async () => {
    await signIn('pm');
    const sec = await api.get<{ version: number }>('/settings/ui-features');
    await api.put('/settings/ui-features', { body: { sections: { shared_templates: { enabled: true } }, reason: 'Turn on' }, headers: { 'If-Match': String(sec.version) } });
    const made = await api.post<{ id: string }>('/record-templates/shared', { body: { register_key: 'procurement', name: 'Std', record_type: 'pr', data: { note: 'x' }, reason: 'Standard request' } });
    const u = userEvent.setup();
    renderApp(<SharedTemplatesAdmin can />, { route: '/x' });
    const sel = await screen.findByTestId('shared-admin-register');
    await waitFor(() => expect(sel.querySelector('option[value="procurement"]')).not.toBeNull());
    await u.selectOptions(sel, 'procurement');
    const name = await screen.findByTestId(`shared-admin-name-${made.id}`);
    expect(screen.getByTestId(`shared-admin-rename-${made.id}`)).toBeDisabled();
    await u.type(screen.getByTestId('shared-admin-reason'), 'Clearer name');
    await u.clear(name);
    await u.type(name, 'Standard request');
    await u.click(screen.getByTestId(`shared-admin-rename-${made.id}`));
    await waitFor(async () => expect((await api.get<{ items: { name: string }[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items[0]?.name).toBe('Standard request'));
    await u.type(await screen.findByTestId('shared-admin-reason'), 'Not used any more');
    await u.click(await screen.findByTestId(`shared-admin-hide-${made.id}`));
    await waitFor(async () => expect((await api.get<{ items: unknown[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items).toEqual([]));
  });
});
