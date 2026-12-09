import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterRecord } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('Undo last change of one field', () => {
  it('a saved change shows the button on that field only, and the button puts the old value back', async () => {
    await signIn('pm');
    const made = await api.post<RegisterRecord>('/registers/meetings/records', { body: { data: { title: 'Weekly sync', meeting_date: '2026-11-03' } } });
    renderApp(<Routed />, { route: `/registers/meetings?record=${made.id}` });
    const u = userEvent.setup();
    const f = await screen.findByTestId('reg-field-title');
    const before = (f as HTMLInputElement).value;
    expect(screen.queryByTestId('reg-undo-title')).toBeNull();
    await u.clear(f);
    await u.type(f, 'Weekly sync with the vendor');
    await u.click(screen.getByTestId('reg-save'));
    const undo = await screen.findByTestId('reg-undo-title');
    expect(screen.queryByTestId('reg-undo-meeting_date')).toBeNull();
    await waitFor(() => expect(undo).toBeEnabled());
    await u.click(undo);
    await waitFor(() => expect((screen.getByTestId('reg-field-title') as HTMLInputElement).value).toBe(before));
  }, 30_000);
});
