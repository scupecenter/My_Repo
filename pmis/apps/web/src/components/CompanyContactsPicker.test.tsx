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
});
