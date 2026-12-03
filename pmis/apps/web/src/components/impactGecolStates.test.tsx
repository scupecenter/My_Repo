/** SL-7 (3823): loading, unavailable and empty states of the GECOL order warnings preview (query mocked, no server). */
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';

const h = vi.hoisted(() => ({ q: { isPending: true, isError: false, data: undefined } as Record<string, unknown> }));
vi.mock('@/api/settingImpact', () => ({ useImpactPreview: () => h.q }));
beforeEach(() => { h.q = { isPending: true, isError: false, data: undefined }; });
import { GecolImpact } from './ImpactPreview';

const cfg = { enabled: true, chains: [['order_date', 'delivery_date']], billing_after: null };
const data = (over: Record<string, unknown> = {}) => ({ key: 'gecol.order_warnings', records: 12, warn_now: 2, warn_after: 3, newly_warned: 1, cleared: 0, samples: [], ...over });

describe('GECOL order warnings preview states', () => {
  it('shows a loading line, then unavailable on an error or an empty read', async () => {
    const a = renderApp(<GecolImpact cfg={cfg} />);
    expect(await screen.findByTestId('impact-loading')).toBeInTheDocument();
    a.unmount();
    h.q = { isPending: false, isError: true, data: undefined };
    const b = renderApp(<GecolImpact cfg={cfg} />);
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
    b.unmount();
    h.q = { isPending: false, isError: false, data: undefined };
    renderApp(<GecolImpact cfg={cfg} />);
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
  });
  it('shows the counts and no sample list when there are no samples', async () => {
    h.q = { isPending: false, isError: false, data: data() };
    renderApp(<GecolImpact cfg={cfg} />);
    expect(await screen.findByTestId('impact-gecol-summary')).toBeInTheDocument();
    expect(screen.getByTestId('impact-gecol-change')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-gecol-samples')).toBeNull();
  });
  it('shows zero records without breaking', async () => {
    h.q = { isPending: false, isError: false, data: data({ records: 0, warn_now: 0, warn_after: 0, newly_warned: 0 }) };
    renderApp(<GecolImpact cfg={{ ...cfg, enabled: false }} />);
    expect(await screen.findByTestId('impact-gecol-summary')).toHaveTextContent('0');
  });
  it('lists the samples when there are some', async () => {
    h.q = { isPending: false, isError: false, data: data({ samples: [{ record_id: 'r1', label: 'PO-1', before: 0, after: 1 }, { record_id: 'r2', label: 'PO-2', before: 1, after: 2 }] }) };
    renderApp(<GecolImpact cfg={cfg} />);
    expect((await screen.findByTestId('impact-gecol-samples')).querySelectorAll('li')).toHaveLength(2);
  });
});
