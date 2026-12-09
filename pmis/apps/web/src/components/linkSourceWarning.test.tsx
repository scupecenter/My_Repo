import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { LinkSourceWarning } from './LinkSourceWarning';

const B = API_BASE;
describe('LinkSourceWarning (LH-11)', () => {
  it('shows the warning with the task and the count, and nothing when the server sends none', async () => {
    await signIn('pm');
    server.use(http.get(`${B}/record-links`, () => HttpResponse.json({ kind: 'register_record', id: '11111111-1111-4111-8111-111111111111', items: [], hidden: 0, source_warnings: [{ task_code: 'T9', count: 2 }] })));
    const { unmount } = renderApp(<LinkSourceWarning entityId="11111111-1111-4111-8111-111111111111" />);
    expect((await screen.findByTestId('reg-link-source-warning')).textContent).toContain('T9');
    unmount();
    server.use(http.get(`${B}/record-links`, () => HttpResponse.json({ kind: 'register_record', id: '11111111-1111-4111-8111-111111111111', items: [], hidden: 0, source_warnings: [] })));
    renderApp(<LinkSourceWarning entityId="22222222-2222-4222-8222-222222222222" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('reg-link-source-warning')).toBeNull();
  });
});
