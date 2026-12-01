import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { EntityQrButton, SerialLabelsButton, entityLink } from '@/components/EntityQr';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/utils';

/** Item 4 (ENG-5): one label sheet for any record, and a grid for many. */
afterEach(() => cleanup());
describe('entity QR labels', () => {
  it('builds the address per kind from existing pages', () => {
    expect(entityLink('company', { id: 'c1' }, 'http://x')).toBe('http://x/companies/c1');
    expect(entityLink('register_record', { key: 'snags', id: 'r1' }, 'http://x')).toBe('http://x/registers/snags/records/r1');
    expect(entityLink('warehouse_item', { code: 'A B' }, 'http://x')).toBe('http://x/warehouse?q=A%20B');
    expect(entityLink('document', { id: 'sl1', site_id: 's1', doc_code: 'A 2' }, 'http://x')).toBe('http://x/library/archive/A%202?site_id=s1&slot=sl1');
    expect(entityLink('task', { id: 't1', site_id: 's1' }, 'http://x')).toBe('http://x/sites/s1?task=t1&row=t1');
  });
  it('one label shows the code, names and extra lines', async () => {
    renderApp(<EntityQrButton labels={[{ url: 'http://x/a', code: 'ITM-1', name: 'Cabinet', name_ar: 'خزانة', lines: ['Bin A-3'] }]} />);
    await userEvent.setup().click(screen.getByTestId('entity-qr-open'));
    const sheet = await screen.findByTestId('entity-qr-sheet');
    expect(within(sheet).getByTestId('entity-qr-code')).toHaveTextContent('ITM-1');
    expect(within(sheet).getByTestId('entity-qr-line')).toHaveTextContent('Bin A-3');
    expect(within(sheet).getByTestId('entity-qr-url')).toHaveTextContent('http://x/a');
  });
  it('several labels are a grid with one label each', async () => {
    renderApp(<EntityQrButton labels={[{ url: 'u1', code: 'A' }, { url: 'u2', code: 'B' }, { url: 'u3', code: 'C' }]} />);
    await userEvent.setup().click(screen.getByTestId('entity-qr-open'));
    expect(await screen.findAllByTestId('entity-qr-label')).toHaveLength(3);
  });
  it('renders in Arabic', async () => {
    renderApp(<EntityQrButton labels={[{ url: 'u1', code: 'A' }]} />, { locale: 'ar' });
    await userEvent.setup().click(screen.getByTestId('entity-qr-open'));
    expect(await screen.findByText('ملصق A')).toBeInTheDocument();
  });
  it('serial labels: one label per serial of the item', async () => {
    server.use(http.get(`${API_BASE}/warehouse/items/i1/serials`, () => HttpResponse.json({ truncated: false, items: [{ id: 's1', serial_no: 'SN-1', status: null, site_code: 'RUH-001' }, { id: 's2', serial_no: 'SN-2', status: null, site_code: null }] })));
    renderApp(<SerialLabelsButton item={{ id: 'i1', code: 'ITM-1', name_en: 'Cabinet' }} />);
    await userEvent.setup().click(screen.getByTestId('wh-serial-labels-ITM-1'));
    expect(await screen.findAllByTestId('serial-qr-label')).toHaveLength(2);
  });
});
