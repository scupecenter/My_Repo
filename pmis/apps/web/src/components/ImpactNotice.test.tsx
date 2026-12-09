import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImpactNotice } from './ImpactNotice';
import * as client from '@/api/client';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: { count?: number; defaultValue?: string }) => (o?.count !== undefined ? `${k}:${o.count}` : (o?.defaultValue ?? k)) }) }));
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('ImpactNotice', () => {
  it('lists the groups and the total', async () => {
    vi.spyOn(client.api, 'get').mockResolvedValue({ total: 3, truncated: false, has_dependents: true, groups: [{ group: 'task', register_key: null, direction: null, count: 3, truncated: false, items: [] }] });
    wrap(<ImpactNotice kind="site" id="s1" />);
    expect(await screen.findByTestId('impact-group-task')).toBeTruthy();
    expect(client.api.get).toHaveBeenCalledWith('/entities/site/s1/impact');
  });
  it('says so when nothing depends on the record', async () => {
    vi.spyOn(client.api, 'get').mockResolvedValue({ total: 0, truncated: false, has_dependents: false, groups: [] });
    wrap(<ImpactNotice registerKey="snags" id="r1" />);
    expect(await screen.findByTestId('impact-none')).toBeTruthy();
    expect(client.api.get).toHaveBeenCalledWith('/registers/snags/records/r1/impact');
  });
});
