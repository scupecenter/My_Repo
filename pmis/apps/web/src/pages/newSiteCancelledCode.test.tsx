import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { NewSite } from './NewSite';

const Routed = () => <Routes><Route path="/sites/new" element={<NewSite />} /></Routes>;
const fill = async (u: ReturnType<typeof userEvent.setup>, o: Record<string, string>) => {
  for (const [k, v] of Object.entries(o)) {
    const el = await screen.findByTestId(`ns-${k}`);
    if (el.tagName === 'SELECT') await u.selectOptions(el, v);
    else { await u.clear(el); await u.type(el, v); }
  }
};

// Same Site ID after cancellation: the create path warns `duplicate_cancelled`; the saved draft shows it in the language of the page and never blocks.
describe('New site over the Site ID of a cancelled site', () => {
  for (const [locale, text] of [['en', 'A cancelled site with this Site ID exists'], ['ar', 'يوجد موقع ملغى بهذا الرقم']] as const) {
    it(`${locale}: the warning is shown, the draft is saved`, async () => {
      await signIn('pm');
      server.use(http.post(`${API_BASE}/sites`, async ({ request }) => {
        const b = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: 'd1', site_code: String(b.site_code ?? 'NS-CANC-1'), status: 'entry', version: 1, warnings: [{ field: 'site_code', code: 'duplicate_cancelled', message: 'A cancelled site holds this Site ID.' }] }, { status: 201 });
      }));
      renderApp(<Routed />, { route: '/sites/new', locale });
      const u = userEvent.setup();
      expect(await screen.findByTestId('new-site-form')).toBeInTheDocument();
      await fill(u, { site_code: 'NS-CANC-1', region_id: '1', name: 'Reused code', latitude: '32.5', longitude: '13.2', delivery_scenario: 'expansion', scope_tower_erection: 'Yes' });
      await u.click(screen.getByTestId('ns-save'));
      expect(await screen.findByTestId('ns-saved-warning-list')).toHaveTextContent(text);
    }, 30_000);
  }
});

import { RowWarnings } from './RegisterBatch';
import type { ImportRow } from '@/api/types';

describe('Upload rows (bulk, New sites template, Master creation)', () => {
  for (const [locale, text] of [['en', 'A cancelled site with this Site ID exists'], ['ar', 'يوجد موقع ملغى بهذا الرقم']] as const) {
    it(`${locale}: the duplicate_cancelled row warning is translated`, async () => {
      await signIn('pm');
      const row = { id: 'r1', row_no: 2, warnings: [{ code: 'duplicate_cancelled', column: 'site_code', message: 'x' }] } as unknown as ImportRow;
      renderApp(<RowWarnings row={row} />, { locale });
      expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    });
  }
});
