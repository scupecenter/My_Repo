import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { ChangeDiff } from '@/components/logs/ChangeDiff';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

describe('States batch 13: change diff', () => {
  it('shows the shared error state when the field history read fails', async () => {
    await signIn('auditor');
    server.use(http.get(`${API_BASE}/audit-log/field-history`, () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 })));
    renderApp(<ChangeDiff entityType="site" entityId="50000000-0000-4000-8000-000000000001" />);
    expect(await screen.findByTestId('change-diff-error')).toBeInTheDocument();
  });
});
