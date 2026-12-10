import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CompanyContactsPicker, type PickedContact } from './CompanyContactsPicker';

/** Report Center step 7: the contacts picker is shut while the switch is OFF, and the send is refused by the server layer too. */
function Host() { const [p, setP] = useState<PickedContact[]>([]); return <CompanyContactsPicker picked={p} onChange={setP} testid="t" />; }

describe('company contacts picker', () => {
  it('shows why it is shut while the switch is OFF, and the server refuses a send', async () => {
    await signIn('pm');
    renderApp(<Host />);
    expect(await screen.findByTestId('t-contacts-off')).toBeInTheDocument();
    await expect(api.post('/reports/procurement_status/send-contacts', { body: { contact_ids: ['00000000-0000-4000-8000-000000000001'] } })).rejects.toMatchObject({ status: 403 });
  });
  it('lists the contacts of a company once the switch is ON and picks one', async () => {
    await signIn('pm');
    await api.put('/settings/reports/company-contacts', { version: 1, body: { enabled: true, reason: 'Test turn on' } });
    renderApp(<Host />);
    const sel = await screen.findByTestId('t-contacts-company');
    await waitFor(() => expect(sel.querySelectorAll('option').length).toBeGreaterThan(1));
    fireEvent.change(sel, { target: { value: (sel.querySelectorAll('option')[1] as HTMLOptionElement).value } });
    await waitFor(() => expect(screen.getByTestId('t-contacts-none')).toBeInTheDocument());
  });
  it('offers the file forms only as far as Settings allows, and the server previews the exact mail', async () => {
    await signIn('pm');
    const id = '00000000-0000-4000-8000-000000000001';
    const ver = async () => (await api.get<{ version: number }>('/settings/reports/company-contacts')).version;
    await api.put('/settings/reports/company-contacts', { version: await ver(), body: { enabled: true, reason: 'Test turn on' } });
    const off = await api.get<{ attachments_enabled: boolean; allow_upload: boolean }>('/reports/company-contacts/options', { query: { party_id: id } });
    expect(off).toMatchObject({ attachments_enabled: false, allow_upload: false });
    await expect(api.post('/reports/procurement_status/send-contacts/preview', { body: { contact_ids: [id], format: 'pdf' } })).rejects.toMatchObject({ status: 422 });
    await api.put('/settings/reports/company-contacts', { version: await ver(), body: { enabled: true, reason: 'Allow files', attachments_enabled: true, allow_upload: true, allowed_types: ['pdf', 'docx'] } });
    const on = await api.get<{ attachments_enabled: boolean; allow_upload: boolean; allowed_types: string[] }>('/reports/company-contacts/options', { query: { party_id: id } });
    expect(on).toMatchObject({ attachments_enabled: true, allow_upload: true, allowed_types: ['pdf', 'docx'] });
    const f = new FormData();
    f.append('payload', JSON.stringify({ contact_ids: [id], format: 'upload' }));
    f.append('file', new File(['%PDF-1.4'], 'summary.pdf', { type: 'application/pdf' }));
    const pv = await api.post<{ attachment: { filename: string; source: string } }>('/reports/procurement_status/send-contacts/preview', { body: f });
    expect(pv.attachment).toMatchObject({ filename: 'summary.pdf', source: 'upload' });
    await expect(api.put('/settings/reports/company-contacts', { version: await ver(), body: { enabled: true, reason: 'Bad size', max_attachment_kb: 50 } })).rejects.toMatchObject({ status: 422 });
  });
});
