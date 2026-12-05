import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SiteTaskGantt } from './SiteTaskGantt';
import { siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';

describe('SiteTaskGantt (ENG-11)', () => {
  it('draws a bar per task and a line from each predecessor, with the today line', async () => {
    await signIn('pm');
    const id = siteMeta(0).id;
    renderApp(<SiteTaskGantt siteId={id} canCritical today="2026-10-25" />);
    expect(await screen.findByTestId('site-task-gantt')).toBeInTheDocument();
    const rows = await screen.findAllByTestId(/^tgantt-row-/);
    expect(rows.length).toBeGreaterThan(2);
    expect(document.querySelectorAll('[data-testid^="tgantt-bar-"]').length).toBeGreaterThan(2);
    expect(document.querySelectorAll('[data-testid^="tgantt-dep-"]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('tgantt-today')).toBeInTheDocument();
  });

  it('draws a dashed suggested bar from the SLA days, never written (item 28)', async () => {
    await signIn('pm');
    renderApp(<SiteTaskGantt siteId={siteMeta(0).id} canCritical={false} today="2026-10-25" />);
    await screen.findByTestId('site-task-gantt');
    const n = document.querySelectorAll('[data-testid^="tgantt-sla-"]').length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(document.querySelectorAll('[data-testid^="tgantt-bar-"]').length);
  });

  it('links a task bar to the register record it reads from (item 28)', async () => {
    await signIn('pm');
    renderApp(<SiteTaskGantt siteId={siteMeta(0).id} canCritical={false} today="2026-10-25" />);
    await screen.findByTestId('site-task-gantt');
    const links = await screen.findAllByTestId(/^tgantt-src-/);
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) expect(a.getAttribute('href')).toMatch(/^\/registers\/[a-z_]+\?record=.+/);
    expect(screen.getByTestId('tgantt-src-B1').getAttribute('href')).toMatch(/^\/registers\/procurement\?record=/);
  });

  it('the Critical path switch marks the chain, and is absent when the setting leaves it out', async () => {
    await signIn('pm');
    const id = siteMeta(0).id;
    const { unmount } = renderApp(<SiteTaskGantt siteId={id} canCritical={false} today="2026-10-25" />);
    await screen.findByTestId('site-task-gantt');
    expect(screen.queryByTestId('tgantt-critical')).toBeNull();
    unmount();
    renderApp(<SiteTaskGantt siteId={id} canCritical today="2026-10-25" />);
    const sw = await screen.findByTestId('tgantt-critical');
    expect(screen.queryByTestId('tgantt-critical-note')).toBeNull();
    await userEvent.click(sw);
    expect(await screen.findByTestId('tgantt-critical-note')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-critical="true"]').length).toBeGreaterThan(0);
  });
});
