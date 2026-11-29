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

describe('SiteGantt options (V-4)', () => {
  const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01')] } as never;
  it('draws a ghost bar from the baseline to the current date and an elbow connector', () => {
    const withBase = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-05' }, { ...node('B', '2026-02-20'), baseline_date: '2026-02-25' }] } as never;
    render(<SiteGantt site={withBase} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-ghost-A').getAttribute('data-slip')).toBe('late');
    expect(screen.getByTestId('gantt-ghost-B').getAttribute('data-slip')).toBe('early');
    expect(screen.getByTestId('gantt-dep-v-B')).toBeTruthy();
  });
  it('hides the connectors and the ghost bars when the settings are off', () => {
    const withBase = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-05' }, node('B', '2026-03-01')] } as never;
    render(<SiteGantt site={withBase} today="2026-02-25" showDeps={false} showGhost={false} />);
    expect(screen.queryByTestId('gantt-ghost-A')).toBeNull();
    expect(screen.queryByTestId('gantt-dep-B')).toBeNull();
    expect(screen.queryByTestId('gantt-dep-v-B')).toBeNull();
    expect(screen.queryByTestId('gantt-conflicts')).toBeNull();
  });
  it('no ghost bar without a baseline or when the date is the baseline', () => {
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId(/^gantt-ghost-/)).toBeNull();
  });
});

describe('SiteGantt critical path (UX-8)', () => {
  const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-03-11')] } as never;
  it('marks the chain of dated stages, with its length and longest wait, only when the setting is on', () => {
    const { unmount } = render(<SiteGantt site={site} today="2026-02-25" showCritical />);
    expect(screen.getByTestId('gantt-critical').getAttribute('data-days')).toBe('29');
    expect(screen.getByTestId('gantt-critical').getAttribute('data-longest')).toBe('19');
    expect(screen.getByTestId('gantt-row-B').querySelector('[data-critical="true"]')).toBeTruthy();
    unmount();
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-critical')).toBeNull();
  });
  it('shows nothing with a single dated stage', () => {
    render(<SiteGantt site={{ pipeline: [node('A', undefined, '2026-02-10')] } as never} showCritical />);
    expect(screen.queryByTestId('gantt-critical')).toBeNull();
  });
});
