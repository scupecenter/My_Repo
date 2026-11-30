import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SignaturePanel } from './SignaturePanel';

/** FR-14: signature capture on a generated document. */
const DOC = '11111111-1111-4111-8111-111111111111';

describe('SignaturePanel', () => {
  it('signs by typing, sends the name and the role, and lists the signature', async () => {
    await signIn('pm');
    const sent: unknown[] = [];
    let rows: unknown[] = [];
    server.use(
      http.get(`${API_BASE}/library/generated/${DOC}/signatures`, () => HttpResponse.json({ doc_id: DOC, signatures: rows })),
      http.post(`${API_BASE}/library/generated/${DOC}/signatures`, async ({ request }) => {
        const b = await request.json() as { name: string; role: string; method: string };
        sent.push(b);
        rows = [{ id: 's1', doc_id: DOC, signer: { id: 'u1' }, signer_name: b.name, role_label: b.role, method: b.method, image: null, signed_at: '2026-11-30T08:00:00Z' }];
        return HttpResponse.json({ doc_id: DOC, signatures: rows });
      }),
    );
    const u = userEvent.setup();
    renderApp(<SignaturePanel docId={DOC} voided={false} />);
    expect(await screen.findByTestId('lib-sign-empty')).toBeInTheDocument();
    await u.click(screen.getByTestId('lib-sign-type'));
    expect(screen.getByTestId('lib-sign-submit')).toBeDisabled();
    await u.type(screen.getByTestId('lib-sign-name'), 'A. Engineer');
    await u.type(screen.getByTestId('lib-sign-role'), 'Site engineer');
    await u.click(screen.getByTestId('lib-sign-submit'));
    await waitFor(() => expect(sent).toEqual([{ method: 'type', name: 'A. Engineer', role: 'Site engineer' }]));
    expect(await screen.findByTestId('lib-sign-row')).toHaveTextContent('Site engineer');
  });

  it('offers no signing on a voided document', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/library/generated/${DOC}/signatures`, () => HttpResponse.json({ doc_id: DOC, signatures: [] })));
    renderApp(<SignaturePanel docId={DOC} voided />);
    expect(await screen.findByTestId('lib-sign-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('lib-sign-submit')).toBeNull();
  });
});
