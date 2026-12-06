import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// pdfjs only loads in the browser for real PDFs; the seeded sheet is a PNG, so a stub is enough.
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getViewport: () => ({ width: 100, height: 100 }), render: () => ({ promise: Promise.resolve() }) }) }) }),
}));
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { PlanViewer } from './plans/PlanViewer';

// PM-1 a11y: a pin moves with the arrow keys (Enter places, Esc cancels), announced in the live region.
const enablePlanMarkup = async () => {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { plan_markup: { enabled: true } }, reason: 'Plan markup on for the test' } });
};

const openSheet = async () => {
  await signIn('pm');
  await enablePlanMarkup();
  const sites = await api.get<{ items: { id: string }[] }>('/sites');
  const siteId = sites.items[0]!.id;
  const types = await api.get<{ items: { id: string }[] }>('/snag-types');
  await api.post(`/sites/${siteId}/snags`, { body: { snag_type_id: types.items[0]!.id, scope: 'CW', title: 'Cracked tile', severity: 'minor' } }); // the plans mock pins the site's first snag
  await api.get(`/sites/${siteId}/plans`); // seeds a sheet with one pin (0.32, 0.44) on page 1
  const plans = await api.get<{ items: { id: string }[] }>(`/sites/${siteId}/plans`);
  renderApp(<Routes><Route path="/plans/:sheetId" element={<PlanViewer />} /></Routes>, { route: `/plans/${plans.items[0]!.id}` });
  return screen.findByTestId('page-plan-viewer');
};

describe('PlanViewer pin keyboard move', () => {
  it('arrow keys move the focused pin, Enter places it, and the live region announces the position', async () => {
    await openSheet();
    const pin = (await screen.findAllByTestId(/^pin-/)).find((el) => el.tagName === 'BUTTON')!;
    pin.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowDown}');
    const note = screen.getByTestId('pin-kb-note');
    await waitFor(() => expect(note).toHaveTextContent('33%, 45%'));
    expect(pin).toHaveStyle({ left: '33%', top: '45%' });
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(note).toHaveTextContent(/placed at 33%, 45%/));
  }, 30_000);

  it('Esc cancels the move and the pin snaps back without a save', async () => {
    await openSheet();
    const pin = (await screen.findAllByTestId(/^pin-/)).find((el) => el.tagName === 'BUTTON')!;
    pin.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.getByTestId('pin-kb-note')).toHaveTextContent('31%'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByTestId('pin-kb-note')).toHaveTextContent(/cancelled/));
    expect(pin).toHaveStyle({ left: '32%', top: '44%' });
  }, 30_000);
});
