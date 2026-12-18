import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ParentProgress } from './ParentProgress';

const features = (pp: { enabled: boolean; tasks: boolean; records: boolean }) =>
  http.get(`${API_BASE}/settings/ui-features`, () => {
    return HttpResponse.json({ version: 1, sections: { parent_progress: pp } });
  });

const rollup = (r: { total: number; done: number; progress: number }) =>
  http.get(`${API_BASE}/sub-tasks/:kind/:parentId`, () => HttpResponse.json({ items: [], rollup: r }));

describe('ParentProgress', () => {
  it('shows nothing while the setting is off (the default)', async () => {
    await signIn('pm');
    renderApp(<ParentProgress kind="task" parentId="t1" onOpen={() => undefined} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('parent-progress')).toBeNull();
    expect(screen.queryByTestId('parent-progress-empty')).toBeNull();
  });

  it('shows the derived percentage and counts when on', async () => {
    await signIn('pm');
    server.use(features({ enabled: true, tasks: true, records: true }), rollup({ total: 4, done: 1, progress: 25 }));
    renderApp(<ParentProgress kind="task" parentId="t1" onOpen={() => undefined} />);
    expect(await screen.findByTestId('parent-progress')).toHaveTextContent('25%');
  });

  it('stays hidden for records when only tasks are switched on', async () => {
    await signIn('pm');
    server.use(features({ enabled: true, tasks: true, records: false }), rollup({ total: 4, done: 1, progress: 25 }));
    renderApp(<ParentProgress kind="record" parentId="r1" onOpen={() => undefined} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('parent-progress')).toBeNull();
  });
});
