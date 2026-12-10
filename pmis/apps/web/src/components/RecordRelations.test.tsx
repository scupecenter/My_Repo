import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RecordRelation } from '@/api/p4c';
import type { RegisterRecord } from '@/api/types';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RecordRelations } from './RecordRelations';

const errs = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${JSON.stringify(e.problem?.errors ?? [])}`);

describe('I-3 stage 1: typed record relations', () => {
  it('adds a relation from the panel, shows it on both records, refuses self, other site, duplicate and a loop of blocks, and removes it', async () => {
    await signIn('pm');
    const g = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(5), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-REL1', pr_date: '2026-09-20', order_status: 'Open' } } });
    const h = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(5), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-REL2', pr_date: '2026-09-20', order_status: 'Open' } } });
    const far = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(6), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-REL3', pr_date: '2026-09-20', order_status: 'Open' } } });
    renderApp(<RecordRelations registerKey="procurement" entityId={g.entity_id as string} canEdit />);
    const u = userEvent.setup();
    await screen.findByTestId('rel-none');
    await u.type(screen.getByTestId('rel-entity'), h.entity_id as string);
    await u.click(screen.getByTestId('rel-go'));
    const row = await screen.findByTestId(/^rel-(?!none|list|add|remove|go|type|register|entity|error)/);
    expect(row).toHaveTextContent('Blocks');
    const back = await api.get<{ items: RecordRelation[] }>(`/registers/procurement/records/${h.entity_id}/relations`);
    expect(back.items).toHaveLength(1);
    expect(back.items[0]).toMatchObject({ direction: 'from', relation_type: 'blocks', register_key: 'procurement' });
    const post = (from: RegisterRecord, to: RegisterRecord, key: string, type: string) => api.post(`/registers/${key}/records/${from.entity_id}/relations`, { body: { to_register_key: to.register_key, to_entity_id: to.entity_id, relation_type: type } });
    expect(await errs(post(g, g, 'procurement', 'relates'))).toContain('self_relation');
    expect(await errs(post(g, far, 'procurement', 'relates'))).toContain('other_site');
    expect(await errs(post(g, h, 'procurement', 'blocks'))).toContain('duplicate');
    expect(await errs(post(h, g, 'procurement', 'blocks'))).toContain('cycle');
    await u.click(screen.getByTestId(`rel-remove-${back.items[0]!.id}`));
    await waitFor(async () => expect((await api.get<{ items: RecordRelation[] }>(`/registers/procurement/records/${g.entity_id}/relations`)).items).toHaveLength(0));
  });
});
