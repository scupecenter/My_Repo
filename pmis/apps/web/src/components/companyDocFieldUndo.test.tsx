import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CompanyContactsDocuments } from './CompanyContactsDocuments';

/** R3-7 step 4: the same field-undo as the sites, on a company document row. */
describe('Undo last change of one company document field', () => {
  it('a saved change shows the button on the row, and the button puts the old value back', async () => {
    await signIn('pm');
    const party = 'c3mp4ny-test-party';
    const fd = new FormData();
    fd.append('type_code', 'insurance');
    fd.append('doc_number', 'INS-1');
    const made = await api.post<{ id: string; version: number }>(`/companies/${party}/documents`, { body: fd });
    const p = new FormData();
    p.append('doc_number', 'INS-2');
    await api.patch(`/companies/${party}/documents/${made.id}`, { body: p, version: made.version });
    renderApp(<CompanyContactsDocuments party={party} canEdit />);
    const u = userEvent.setup();
    expect(await screen.findByTestId(`company-doc-${made.id}`)).toHaveTextContent('INS-2');
    const btn = await screen.findByTestId(`company-doc-undo-${made.id}-doc_number`);
    await u.click(btn);
    await waitFor(() => expect(screen.getByTestId(`company-doc-${made.id}`)).toHaveTextContent('INS-1'));
  }, 30_000);
});
