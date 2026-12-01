import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SiteGantt } from './SiteGantt';

const node = (code: string, planned?: string, actual?: string) => ({ code, kind: 'milestone', name_en: code, state: 'planned', planned_date: planned, actual_date: actual });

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
  it('renders nothing without dates', () => {
    const { container } = render(<SiteGantt site={{ pipeline: [node('A')] } as never} />);
    expect(container.innerHTML).toBe('');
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
});

describe('SiteGantt with the task graph (item 28)', () => {
  it('rolls the task graph up to stages: the network follows the real edges and marks the critical stages', async () => {
    const { signIn, renderApp } = await import('@/test/utils');
    const { siteMeta, pipelineOf } = await import('@/mocks/sites');
    await signIn('pm');
    const site = { id: siteMeta(0).id, pipeline: pipelineOf(0) } as never;
    renderApp(<SiteGantt site={site} tasks={{ critical: true }} today="2026-10-25" />);
    await screen.findByTestId('site-gantt');
    await userEvent.click(screen.getByTestId('gantt-view-network'));
    // the rolled-up edges: an arrow per real cross-stage dependency, every stage box marked critical or not
    await screen.findAllByTestId(/^net-edge-/);
    const stages = await screen.findAllByTestId(/^net-stage-/);
    expect(stages.length).toBeGreaterThan(0);
    for (const s of stages) expect(['true', 'false']).toContain(s.getAttribute('data-critical'));
    expect(stages.some((s) => s.getAttribute('data-critical') === 'true')).toBe(true);
  });
});

describe('SiteGantt record dependency lines (item 28, switch site_gantt.record_lines)', () => {
  it('is absent by default and, when switched on, draws a line per link: red where the waiting record is dated earlier', async () => {
    const { signIn, renderApp } = await import('@/test/utils');
    const { siteMeta, pipelineOf } = await import('@/mocks/sites');
    await signIn('pm');
    const site = { id: siteMeta(0).id, pipeline: pipelineOf(0) } as never;
    const off = renderApp(<SiteGantt site={site} today="2026-10-25" />);
    await screen.findByTestId('site-gantt');
    expect(screen.queryByTestId('gantt-records')).toBeNull();
    off.unmount();
    renderApp(<SiteGantt site={site} today="2026-10-25" recordLines />);
    await screen.findByTestId('gantt-records');
    const ok = await screen.findAllByTestId('gantt-rec-dep-00000000-0000-4000-8000-000000000a02');
    expect(ok[0]!.getAttribute('data-conflict')).toBe('false');
    const bad = await screen.findAllByTestId('gantt-rec-dep-00000000-0000-4000-8000-000000000a03');
    expect(bad[0]!.getAttribute('data-conflict')).toBe('true');
  });
});
