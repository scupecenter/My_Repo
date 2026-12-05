import { fireEvent, render, screen } from '@testing-library/react';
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

describe('SiteGantt stream and view filters (item 28 stage 3)', () => {
  it('a stream narrows every layout over the same stage grouping', async () => {
    const { signIn, renderApp } = await import('@/test/utils');
    const { siteMeta, pipelineOf, gridOf } = await import('@/mocks/sites');
    await signIn('pm');
    const site = { id: siteMeta(0).id, pipeline: pipelineOf(0) } as never;
    const { unmount } = renderApp(<SiteGantt site={site} tasks={{ critical: true }} stream="CW" today="2026-10-25" />);
    await screen.findByTestId('site-gantt');
    await userEvent.click(screen.getByTestId('gantt-view-tasks'));
    await screen.findByTestId('site-task-gantt');
    const cw = gridOf(0, 'CW').stages.flatMap((s) => s.tasks.map((x) => x.task_code));
    const others = gridOf(0).stages.flatMap((s) => s.tasks.map((x) => x.task_code)).filter((c) => !cw.includes(c));
    const rows = document.querySelectorAll('[data-testid^="tgantt-row-"]').length;
    expect(rows).toBeGreaterThan(0);
    for (const c of others) expect(screen.queryByTestId(`tgantt-row-${c}`)).toBeNull();
    unmount();
    renderApp(<SiteGantt site={site} tasks={{ critical: true }} today="2026-10-25" />);
    await screen.findByTestId('site-gantt');
    await userEvent.click(screen.getByTestId('gantt-view-tasks'));
    await screen.findByTestId('site-task-gantt');
    expect(document.querySelectorAll('[data-testid^="tgantt-row-"]').length).toBeGreaterThan(rows);
  });
  it('a view narrows the tasks the same way', async () => {
    const { signIn, renderApp } = await import('@/test/utils');
    const { siteMeta, pipelineOf, gridOf } = await import('@/mocks/sites');
    await signIn('pm');
    const site = { id: siteMeta(0).id, pipeline: pipelineOf(0) } as never;
    renderApp(<SiteGantt site={site} tasks={{ critical: true }} view="OM" today="2026-10-25" />);
    await screen.findByTestId('site-gantt');
    await userEvent.click(screen.getByTestId('gantt-view-tasks'));
    await screen.findByTestId('site-task-gantt');
    const om = gridOf(0, undefined, 'OM').stages.flatMap((s) => s.tasks.map((x) => x.task_code));
    expect(om).toContain('B14');
    expect(screen.getByTestId('tgantt-row-B14')).toBeTruthy();
    expect(screen.queryByTestId('tgantt-row-B15')).toBeNull(); // B15 is CW-view only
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
