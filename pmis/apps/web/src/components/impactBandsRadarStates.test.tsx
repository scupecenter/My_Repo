/** SL-7 (4101): loading, unavailable and empty states of the health bands and expiry radar previews (query mocked, no server). */
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';

const h = vi.hoisted(() => ({ q: { isPending: true, isError: false, data: undefined } as Record<string, unknown> }));
vi.mock('@/api/settingImpact', () => ({ useImpactPreview: () => h.q }));
beforeEach(() => { h.q = { isPending: true, isError: false, data: undefined }; });
import { ExpiryRadarImpact, HealthBandsImpact } from './ImpactPreview';

const ui = { bands: () => <HealthBandsImpact green={70} amber={40} />, radar: () => <ExpiryRadarImpact enabled registers={[]} /> };

describe.each(Object.entries(ui))('%s preview states', (_n, make) => {
  it('shows a loading line, then unavailable on an error or an empty read', async () => {
    const a = renderApp(make());
    expect(await screen.findByTestId('impact-loading')).toBeInTheDocument();
    a.unmount();
    h.q = { isPending: false, isError: true, data: undefined };
    const b = renderApp(make());
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
    b.unmount();
    h.q = { isPending: false, isError: false, data: undefined };
    renderApp(make());
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-loading')).toBeNull();
  });
});

describe('health bands preview with no snapshot', () => {
  it('says there is no snapshot and shows no counts', async () => {
    h.q = { isPending: false, isError: false, data: { key: 'dashboard.health_bands', snapshot_date: null, regions: 0, changed: 0, now: { green: 0, amber: 0, red: 0 }, after: { green: 0, amber: 0, red: 0 }, global: null, samples: [] } };
    renderApp(ui.bands());
    expect(await screen.findByTestId('impact-bands-none')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-bands-summary')).toBeNull();
  });
  it('shows the counts and no sample list or global line when there are none', async () => {
    h.q = { isPending: false, isError: false, data: { key: 'dashboard.health_bands', snapshot_date: '2026-12-01', regions: 3, changed: 0, now: { green: 1, amber: 1, red: 1 }, after: { green: 1, amber: 1, red: 1 }, global: null, samples: [] } };
    renderApp(ui.bands());
    expect(await screen.findByTestId('impact-bands-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-bands-samples')).toBeNull();
    expect(screen.queryByTestId('impact-bands-global')).toBeNull();
  });
});

describe('expiry radar preview with no change', () => {
  it('shows the summary and no item list when nothing changes', async () => {
    h.q = { isPending: false, isError: false, data: { key: 'expiry.radar', now: 4, after: 4, items: [{ register_key: 'hr', field: 'expiry', now: 4, after: 4, newly: 0, left: 0 }] } };
    renderApp(ui.radar());
    expect(await screen.findByTestId('impact-radar-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-radar-items')).toBeNull();
  });
  it('lists only the registers that change', async () => {
    h.q = { isPending: false, isError: false, data: { key: 'expiry.radar', now: 4, after: 6, items: [{ register_key: 'hr', field: 'expiry', now: 4, after: 4, newly: 0, left: 0 }, { register_key: 'plant', field: 'cert', now: 0, after: 2, newly: 2, left: 0 }] } };
    renderApp(ui.radar());
    const list = await screen.findByTestId('impact-radar-items');
    expect(list.querySelectorAll('li')).toHaveLength(1);
    expect(list).toHaveTextContent('plant.cert');
  });
});
