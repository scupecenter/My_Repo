import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as plainRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SiteGantt } from './SiteGantt';

const render = (ui: ReactElement) => plainRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const node = (code: string, planned?: string, actual?: string) => ({ code, kind: 'milestone', name_en: code, state: 'planned', planned_date: planned, actual_date: actual });
const stage = (code: string, planned?: string, actual?: string) => ({ ...node(code, planned, actual), kind: 'stage' });

describe('SiteGantt', () => {
  it('draws the dependency lines, flags an order conflict and shows the today line', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-02-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-dep-B').getAttribute('data-conflict')).toBe('false');
    expect(screen.getByTestId('gantt-dep-C').getAttribute('data-conflict')).toBe('true');
    expect(screen.queryByTestId('gantt-dep-A')).toBeNull();
    expect(screen.getByTestId('gantt-conflicts')).toBeTruthy();
    expect(screen.getByTestId('gantt-today')).toBeTruthy();
  });
  it('draws a bar for the duration of a stage, and the viewer can switch the bars off', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-02-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-bar-A')).toBeNull();
    expect(screen.getByTestId('gantt-bar-B')).toBeTruthy();
    expect(screen.queryByTestId('gantt-bar-C')).toBeNull();
    fireEvent.click(screen.getByTestId('gantt-bars-toggle'));
    expect(screen.queryByTestId('gantt-bar-B')).toBeNull();
    fireEvent.click(screen.getByTestId('gantt-bars-toggle'));
  });
  it('renders nothing without dates', () => {
    const { container } = render(<SiteGantt site={{ pipeline: [node('A')] } as never} />);
    expect(container.innerHTML).toBe('');
  });
  it('marks the open stages as the critical path and says which one added the most delay', () => {
    const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-01' }, { ...node('C', '2026-04-01'), baseline_date: '2026-03-25' }] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-row-A').getAttribute('data-critical')).toBe('false');
    expect(screen.getByTestId('gantt-row-B').getAttribute('data-critical')).toBe('true');
    expect(screen.getByTestId('gantt-row-C').getAttribute('data-critical')).toBe('true');
    expect(screen.getByTestId('gantt-critical-summary')).toBeTruthy();
  });
  it('what-if draws ghosts for the stages that would move and nothing is saved', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-03-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-whatif-result')).toBeNull();
    fireEvent.change(screen.getByTestId('gantt-whatif-stage'), { target: { value: 'B' } });
    fireEvent.change(screen.getByTestId('gantt-whatif-days'), { target: { value: '10' } });
    expect(screen.getByTestId('gantt-whatif-result')).toBeTruthy();
    expect(screen.getByTestId('gantt-ghost-B')).toBeTruthy();
    expect(screen.getByTestId('gantt-ghost-C')).toBeTruthy();
    expect(screen.queryByTestId('gantt-ghost-A')).toBeNull();
    fireEvent.click(screen.getByTestId('gantt-whatif-reset'));
    expect(screen.queryByTestId('gantt-ghost-B')).toBeNull();
  });
  it('a milestone date is proposed through the change flow, not written (needs a reason)', async () => {
    const calls: unknown[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { calls.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ record_id: 'r', change_id: 'GDC-1', stage_code: 'B', new_date: '2026-03-10' }), { status: 201, headers: { 'content-type': 'application/json' } }); }) as typeof fetch;
    try {
      const site = { id: 's1', pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01')] } as never;
      render(<SiteGantt site={site} today="2026-02-25" />);
      expect(screen.getByTestId('gantt-drag-B')).toBeTruthy();
      expect(screen.queryByTestId('gantt-drag-A')).toBeNull();
      fireEvent.change(screen.getByTestId('gantt-move-stage'), { target: { value: 'B' } });
      expect((screen.getByTestId('gantt-move-date') as HTMLInputElement).value).toBe('2026-03-01');
      fireEvent.change(screen.getByTestId('gantt-move-date'), { target: { value: '2026-03-10' } });
      expect((screen.getByTestId('gantt-move-send') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByTestId('gantt-move-reason'), { target: { value: 'permit delay' } });
      fireEvent.click(screen.getByTestId('gantt-move-send'));
      expect(await screen.findByTestId('gantt-move-sent')).toBeTruthy();
      expect(calls).toEqual([{ stage_code: 'B', new_date: '2026-03-10', reason: 'permit delay' }]);
    } finally { globalThis.fetch = orig; }
  });
  it('N-057 (2nd part): a plain stage offers the drag, and the bar edges propose the stage and the previous stage', () => {
    const site = { pipeline: [stage('A', undefined, '2026-02-10'), stage('B', '2026-03-01'), stage('C', '2026-03-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    // every open stage with a planned date is draggable, milestone or not
    expect(screen.getByTestId('gantt-drag-B')).toBeTruthy();
    expect(screen.getByTestId('gantt-drag-C')).toBeTruthy();
    expect(screen.queryByTestId('gantt-drag-A')).toBeNull();
    // the bar's right edge proposes the stage's own date; the left edge the previous stage's date
    expect(screen.getByTestId('gantt-resize-right-B')).toBeTruthy();
    expect(screen.getByTestId('gantt-resize-left-C')).toBeTruthy();
    // B's left edge would propose A, which is done, so there is no handle
    expect(screen.queryByTestId('gantt-resize-left-B')).toBeNull();
    fireEvent.pointerDown(screen.getByTestId('gantt-resize-right-B'));
    fireEvent.pointerMove(window, { clientX: 10 });
    expect((screen.getByTestId('gantt-move-stage') as HTMLSelectElement).value).toBe('B');
    fireEvent.pointerDown(screen.getByTestId('gantt-resize-left-C'));
    fireEvent.pointerMove(window, { clientX: 10 });
    expect((screen.getByTestId('gantt-move-stage') as HTMLSelectElement).value).toBe('B');
    // the proposal form offers the plain stages too
    expect([...(screen.getByTestId('gantt-move-stage') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'B', 'C']);
  });
  it('N-057 (3rd part): link two stages through the change flow; an approved link is listed, and one set the wrong way round is flagged', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const orig = globalThis.fetch;
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = (async (u: unknown, init?: RequestInit) => {
      const url = String(u);
      if (!init?.method || init.method === 'GET') return json({ items: [{ from_code: 'B', to_code: 'C' }, { from_code: 'C', to_code: 'D' }] });
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return json({ record_id: 'r', change_id: 'GLC-1', from_code: 'A', to_code: 'B', action: 'add' }, 201);
    }) as typeof fetch;
    try {
      const site = { id: 's1', pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-03-10'), node('D', '2026-03-05')] } as never;
      render(<SiteGantt site={site} today="2026-02-25" />);
      expect(await screen.findByTestId('gantt-link-B-C')).toBeTruthy();
      expect(screen.getByTestId('gantt-link-B-C').getAttribute('data-conflict')).toBe('false');
      expect(screen.getByTestId('gantt-link-C-D').getAttribute('data-conflict')).toBe('true');
      expect(screen.queryByTestId('gantt-link-pick-A')).toBeNull();
      await userEvent.click(screen.getByTestId('gantt-link-mode'));
      await userEvent.click(screen.getByTestId('gantt-link-pick-A'));
      await userEvent.click(screen.getByTestId('gantt-link-pick-B'));
      expect(screen.getByTestId('gantt-link-pair').textContent).toContain('A → B');
      expect((screen.getByTestId('gantt-link-send') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByTestId('gantt-link-reason'), { target: { value: 'B needs A cleared first' } });
      fireEvent.click(screen.getByTestId('gantt-link-send'));
      expect(await screen.findByTestId('gantt-link-sent')).toBeTruthy();
      expect(calls).toEqual([{ url: expect.stringContaining('/sites/s1/stage-link-proposals'), body: { from_code: 'A', to_code: 'B', action: 'add', reason: 'B needs A cleared first' } }]);
      // an existing link is proposed for removal; picking the later stage first swaps the pair
      await userEvent.click(screen.getByTestId('gantt-link-pick-B'));
      await userEvent.click(screen.getByTestId('gantt-link-pick-C'));
      expect(screen.getByTestId('gantt-link-pair').textContent).toContain('remove');
      await userEvent.click(screen.getByTestId('gantt-link-pick-A'));
      expect(screen.queryByTestId('gantt-link-pair')).toBeNull();
    } finally { globalThis.fetch = orig; }
  });
  it('switches to the network layout: the same stages as boxes, a red arrow where the order is broken (C-092)', async () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-02-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    await userEvent.click(screen.getByTestId('gantt-view-network'));
    expect(screen.getByTestId('net-node-A')).toBeTruthy();
    expect(screen.getByTestId('net-edge-B').getAttribute('data-conflict')).toBe('false');
    expect(screen.getByTestId('net-edge-C').getAttribute('data-conflict')).toBe('true');
    expect(screen.queryByTestId('gantt-row-A')).toBeNull();
  });
  it('shows the float of each open stage, marks it near critical or critical, and hides it when switched off (GAP2-03)', () => {
    const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-25' }, { ...node('C', '2026-04-01'), baseline_date: '2026-03-27' }] } as never;
    const { unmount } = render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-float-A')).toBeNull();
    expect(screen.getByTestId('gantt-float-C').getAttribute('data-float-state')).toBe('critical');
    expect(screen.getByTestId('gantt-cpm-summary')).toBeTruthy();
    expect(screen.getByTestId('gantt-cpm-negative')).toBeTruthy();
    unmount();
    render(<SiteGantt site={site} today="2026-02-25" cpm={{ show_float: false }} />);
    expect(screen.queryByTestId('gantt-float-C')).toBeNull();
  });

  it('shows the CPM total and free float of each dated stage (migration 9476)', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-03-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    // main's engine chains the dated stages one after the other, so each stage sits on the critical path: both floats are 0 and are exposed for the link types to build on
    for (const c of ['B', 'C']) {
      expect(screen.getByTestId(`gantt-float-${c}`).getAttribute('data-total-float')).toBe('0');
      expect(screen.getByTestId(`gantt-float-${c}`).getAttribute('data-free-float')).toBe('0');
    }
  });
});
