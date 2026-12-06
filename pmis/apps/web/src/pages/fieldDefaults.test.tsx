import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;
type Tpl = { id: string; is_default: boolean };

/** E11: a person's default template fills a new record of that register once, without marking the form changed; the choice sets and clears it. */
describe('Per-user field defaults', () => {
  it('a new record opens filled with my default, and "My default" sets and clears it', async () => {
    await signIn('pm');
    const a = await api.post<Tpl>('/record-templates', { body: { register_key: 'meetings', name: 'Weekly', data: { title: 'Weekly with the vendor' } } });
    await api.post<Tpl>('/record-templates', { body: { register_key: 'meetings', name: 'Other', data: { title: 'Other' } } });
    await api.post(`/record-templates/${a.id}/default`, { body: { default: true } });
    const u = userEvent.setup();
    renderApp(<Routed />, { route: '/registers/meetings?record=new' });
    await waitFor(() => expect(screen.getByTestId('reg-field-title')).toHaveValue('Weekly with the vendor'));
    const sel = await screen.findByTestId('my-default-select');
    expect(sel).toHaveValue(a.id);
    await u.selectOptions(sel, '');
    await waitFor(async () => expect((await api.get<{ items: Tpl[] }>('/record-templates', { query: { register_key: 'meetings' } })).items.some((t) => t.is_default)).toBe(false));
    cleanup();
  });
});
