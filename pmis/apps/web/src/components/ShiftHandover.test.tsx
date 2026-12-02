import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ShiftHandoverPanel } from './ShiftHandover';

const SITE = '50000000-0000-4000-8000-000000000001';
const features = (enabled: boolean) => server.use(
  http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ sections: { ...UI_FEATURES_SEED, shift_handover: { enabled, notify_on_submit: true, require_confirm: true } }, version: 1, updated_by: null, updated_at: null })),
);

describe('Shift handover panel (N-138)', () => {
  it('shows nothing while the setting is off (the default)', async () => {
    await signIn('pm');
    features(false);
    renderApp(<ShiftHandoverPanel siteId={SITE} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('shift-handover')).toBeNull();
    expect(UI_FEATURES_SEED.shift_handover?.enabled).toBe(false);
  });

  it('writes a note, submits it and confirms it; a blank note cannot be saved', async () => {
    await signIn('pm');
    features(true);
    renderApp(<ShiftHandoverPanel siteId={SITE} />);
    expect(await screen.findByTestId('shift-handover')).toBeTruthy();
    expect(await screen.findByTestId('sh-none')).toBeTruthy();
    expect(screen.getByTestId('sh-add')).toBeDisabled();
    await userEvent.type(screen.getByTestId('sh-label-in'), 'Night');
    expect(screen.getByTestId('sh-add')).toBeDisabled();
    await userEvent.type(screen.getByTestId('sh-notes-in'), 'Crane left on pad 2');
    await userEvent.click(screen.getByTestId('sh-save-draft'));
    const note = await screen.findByText('Crane left on pad 2');
    expect(note).toBeTruthy();
    const li = note.closest('li') as HTMLElement;
    const id = (li.getAttribute('data-testid') ?? '').replace('sh-item-', '');
    expect(screen.getByTestId(`sh-status-${id}`).textContent).toBe('Draft');
    expect(screen.queryByTestId(`sh-confirm-${id}`)).toBeNull();
    await userEvent.click(screen.getByTestId(`sh-submit-${id}`));
    await waitFor(() => expect(screen.getByTestId(`sh-status-${id}`).textContent).toMatch(/^Submitted/));
    expect(screen.getByTestId(`sh-read-${id}`).textContent).toBe('Not read yet');
    await userEvent.click(await screen.findByTestId(`sh-confirm-${id}`));
    await waitFor(() => expect(screen.getByTestId(`sh-read-${id}`).textContent).toMatch(/^Read by/));
    expect(screen.queryByTestId(`sh-confirm-${id}`)).toBeNull();
  });

  it('reads in Arabic', async () => {
    await signIn('pm');
    features(true);
    renderApp(<ShiftHandoverPanel siteId={SITE} />, { locale: 'ar' });
    const sec = await screen.findByTestId('shift-handover');
    expect(sec.textContent).not.toContain('sh.');
    expect(sec.textContent).not.toContain('Shift handover');
  });
});
