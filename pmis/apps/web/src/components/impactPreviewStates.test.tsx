import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';

/** SL-7: the loading, unavailable and empty states of the affected-preview components (the query is mocked, no server). */
const h = vi.hoisted(() => ({ q: { isPending: true, isError: false, data: undefined } as Record<string, unknown> }));
vi.mock('@/api/settingImpact', () => ({ useImpactPreview: () => h.q }));
import { ContractorImpact, IdleImpact, ProgressRagImpact, WipImpact } from './ImpactPreview';

const ui = {
  idle: () => <IdleImpact enabled days={3} />,
  wip: () => <WipImpact limits={{ todo: 3 }} />,
  contractor: () => <ContractorImpact thresholds={{ min_sample: 5 }} />,
  rag: () => <ProgressRagImpact items={{ spi: { enabled: true, green: 0.9, amber: 0.7 } }} />,
};

beforeEach(() => { h.q = { isPending: true, isError: false, data: undefined }; });

describe.each(Object.entries(ui))('%s impact preview states', (_name, make) => {
  it('shows a loading line while the preview is read', async () => {
    renderApp(make());
    expect(await screen.findByTestId('impact-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-unavailable')).toBeNull();
  });
  it('says the preview is unavailable when the read fails, and shows no counts', async () => {
    h.q = { isPending: false, isError: true, data: undefined };
    renderApp(make());
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-loading')).toBeNull();
  });
  it('says the preview is unavailable when the read returns nothing', async () => {
    h.q = { isPending: false, isError: false, data: undefined };
    renderApp(make());
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
  });
});

describe('idle impact with no samples', () => {
  it('shows the counts and no sample list', async () => {
    h.q = { isPending: false, isError: false, data: { key: 'tasks.idle_alert', open_tasks: 10, idle_now: 2, idle_after: 2, newly_idle: 0, no_longer_idle: 0, samples: [] } };
    renderApp(ui.idle());
    expect(await screen.findByTestId('impact-idle-summary')).toBeInTheDocument();
    expect(screen.getByTestId('impact-idle-change')).toBeInTheDocument();
    expect(screen.queryByTestId('impact-idle-samples')).toBeNull();
  });
});
