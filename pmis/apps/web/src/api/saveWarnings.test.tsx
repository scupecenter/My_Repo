import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { useRegisterSaveWarnings } from './p4c';

function Probe({ enabled }: { enabled: boolean }) {
  const q = useRegisterSaveWarnings('procurement', 's1', { scope: 'Civil', team_id: 't1' }, enabled);
  return <ul>{q.data?.map((w) => <li key={w.kind}>{w.message}</li>)}</ul>;
}

describe('useRegisterSaveWarnings (L7)', () => {
  it('sends the draft and the site and lists the warnings returned', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/procurement/save-warnings`, ({ request }) => {
      const u = new URL(request.url);
      expect(u.searchParams.get('site_id')).toBe('s1');
      expect(JSON.parse(u.searchParams.get('data') ?? '{}')).toEqual({ scope: 'Civil', team_id: 't1' });
      return HttpResponse.json({ warnings: [{ kind: 'no_contract', message: 'No active contract covers Civil.' }] });
    }));
    renderApp(<Probe enabled />);
    expect(await screen.findByText('No active contract covers Civil.')).toBeInTheDocument();
  });

  it('does not ask while disabled', async () => {
    await signIn('pm');
    let hit = 0;
    server.use(http.get(`${API_BASE}/registers/procurement/save-warnings`, () => { hit += 1; return HttpResponse.json({ warnings: [] }); }));
    renderApp(<Probe enabled={false} />);
    await new Promise((r) => setTimeout(r, 100));
    expect(hit).toBe(0);
  });
});
