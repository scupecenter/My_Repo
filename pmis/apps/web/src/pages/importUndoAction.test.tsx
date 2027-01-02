import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { useUndoImportBatch } from '../api/registers';
import { signIn } from '@/test/utils';

/** DI-14 step 2: the undo door needs a reason and an existing batch. */
const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};

describe('useUndoImportBatch', () => {
  it('fails for an unknown batch', async () => {
    await signIn('pm');
    const h = renderHook(() => useUndoImportBatch('00000000-0000-4000-8000-000000000009'), { wrapper: wrap() });
    h.result.current.mutate('Wrong file');
    await waitFor(() => expect(h.result.current.isError).toBe(true));
  });

  it('runs the undo and returns what was done and what was left', async () => {
    await signIn('pm');
    const id = '00000000-0000-4000-8000-0000000000aa';
    server.use(http.post(`${API_BASE}/import-batches/:id/undo`, () =>
      HttpResponse.json({ batch_id: id, discarded: false, voided: 2, restore_submitted: 1, left: [{ row_no: 7, sheet: 'Sheet1', reason: 'Changed after the import.' }] })));
    const h = renderHook(() => useUndoImportBatch(id), { wrapper: wrap() });
    h.result.current.mutate('Wrong file, sent back');
    await waitFor(() => expect(h.result.current.isSuccess).toBe(true));
    expect(h.result.current.data?.voided).toBe(2);
    expect(h.result.current.data?.restore_submitted).toBe(1);
    expect(h.result.current.data?.left).toHaveLength(1);
  });
});
