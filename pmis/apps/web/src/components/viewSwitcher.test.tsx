import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SiteListItem } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { DatedCalendar, DatedTimeline } from './DatedViews';
import { SitesChart, SitesGallery, SitesPivot } from './SitesInsights';

const site = (n: number, st: string, region: number): SiteListItem => ({ id: `s${n}`, site_code: `S-${n}`, name: `Site ${n}`, region_id: region, overall_status: st, rail: [] } as unknown as SiteListItem);
const SITES = [site(1, 'completed', 1), site(2, 'in_progress', 1), site(3, 'in_progress', 2)];
const today = new Date().toISOString().slice(0, 10);

describe('Item 7: the shared dated views and the Site list gallery, chart and pivot', () => {
  it('the calendar draws the dated rows and the timeline one line per row', async () => {
    await signIn('pm');
    const items = [{ id: 'a', label: 'DN-1', date: today }, { id: 'b', label: 'DN-2', date: today, late: true }];
    renderApp(<><DatedCalendar testid="x" items={items} onOpen={() => undefined} /><DatedTimeline testid="x" items={items} onOpen={() => undefined} /></>);
    expect((await screen.findAllByTestId('x-calendar-item')).length).toBe(2);
    expect(screen.getByTestId('x-timeline-rows').children.length).toBe(2);
  });
  it('the Site chart counts sites per status and the pivot totals them', async () => {
    await signIn('pm');
    renderApp(<><SitesChart items={SITES} regionName={(id) => `R${id}`} /><SitesPivot items={SITES} regionName={(id) => `R${id}`} /><SitesGallery items={SITES} regionName={(id) => `R${id}`} statusTone={() => ''} /></>);
    expect((await screen.findByTestId('sites-chart-bar-in_progress')).textContent).toContain('2');
    expect(screen.getByTestId('sites-pivot-total').textContent).toBe('3');
    expect(screen.getByTestId('sites-gallery-card-S-3')).toBeInTheDocument();
  });
});
