import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { FindReplaceDialog } from './FindReplaceDialog';

const def = { register_key: 'procurement', fields: [{ code: 'remarks', label_en: 'Remarks', type: 'text', read_only: false, locked: false }] } as unknown as RegisterDefinition;
const rec = (id: string, v: string, edit = true) => ({ id, version: 1, site_code: id.toUpperCase(), data: { remarks: v }, allowed_actions: edit ? ['edit'] : [], locked: false }) as unknown as RegisterRecord;

describe('FindReplaceDialog (N-058)', () => {
  it('previews the changes, applies them through the record update, and undoes them', async () => {
    await signIn('pm');
    const sent: { id: string; v: unknown }[] = [];
    server.use(http.patch(`${API_BASE}/registers/procurement/records/:id`, async ({ params, request }) => {
      const b = (await request.json()) as { data: { remarks: string } };
      sent.push({ id: String(params.id), v: b.data.remarks });
      return HttpResponse.json({ ...rec(String(params.id), b.data.remarks), version: 2 });
    }));
    renderApp(<FindReplaceDialog open onClose={() => undefined} registerKey="procurement" def={def} admin={false}
      rows={[rec('a', 'old name'), rec('b', 'nothing'), rec('c', 'old again', false)]} />);
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('fr-find'), 'old');
    await u.type(screen.getByTestId('fr-replace'), 'new');
    expect(screen.getByTestId('fr-summary')).toHaveTextContent('1 will change. 1 cannot be edited');
    expect(screen.getByTestId('fr-preview')).toHaveTextContent('old name');
    await u.click(screen.getByRole('button', { name: /Replace in 1 records/ }));
    await screen.findByTestId('fr-done');
    expect(sent).toEqual([{ id: 'a', v: 'new name' }]);
    await u.click(screen.getByTestId('fr-undo'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ id: 'a', v: 'old name' });
  });
});
