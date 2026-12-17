import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { STATUSES, workCounts } from './settings/WorkStatus';
import snapshot from './settings/workStatusSnapshot.json';

const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/work-status' });

describe('Work status (Settings > Data)', () => {
  it('counts the snapshot rows: merged plus unmerged is the total, and the unmerged split adds up', () => {
    const c = workCounts([['A', 'done', 'merged', [1]], ['B', 'progress', 'open', [2, 3]], ['C', 'progress', 'closed', [4]], ['D', 'carried', 'none', []], ['E', 'incomplete', 'none', [3]]]);
    expect(c).toMatchObject({ total: 5, merged: 1, unmerged: 4, open: 1, closed: 1, none: 2, request: 1, withPr: 4, prs: 4 });
    expect(c.byStatus).toEqual({ done: 1, carried: 1, progress: 2, incomplete: 1, unbuilt: 0 });
    const s = workCounts(snapshot.items as never);
    expect(s.total).toBe(snapshot.items.length);
    expect(s.merged + s.open + s.closed + s.none).toBe(s.total);
    expect(s.withPr + s.request).toBe(s.total);
    expect(new Set(snapshot.items.map((r) => r[0])).size).toBe(s.total);
    expect(Object.values(s.byStatus).reduce((a, b) => a + b, 0)).toBe(s.total);
  });

  it('the snapshot carries the export date and no title or note text', () => {
    expect(snapshot.exported_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(JSON.stringify(snapshot)).not.toMatch(new RegExp([['GS', 'DN'], ['PM', 'IS'], ['GE', 'COL'], ['HL', 'C'], ['AL-', 'JEEL']].map((p) => p.join('')).join('|'), 'i'));
    for (const r of snapshot.items) { expect(r).toHaveLength(4); expect(STATUSES).toContain(r[1]); expect(['merged', 'open', 'closed', 'none']).toContain(r[2]); }
  });

  it('shows the export date and the counts, filters by a count, and finds an item by its number', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const c = workCounts(snapshot.items as never);
    expect(await screen.findByTestId('ws-stamp')).toHaveTextContent(snapshot.exported_at);
    expect(screen.getByTestId('settings-section-data-work-status')).toHaveTextContent(/Work status|حالة العمل/);
    expect(screen.getByTestId('ws-count-all')).toHaveTextContent(String(c.total));
    const cards = within(screen.getByTestId('ws-status-cards'));
    let sum = 0;
    for (const k of STATUSES) {
      const n = Number(cards.getByTestId(`ws-count-${k}`).textContent);
      expect(n, k).toBe(snapshot.items.filter((r) => r[1] === k).length);
      sum += n;
    }
    expect(sum).toBe(c.total);
    expect(Number(cards.getByTestId('ws-count-all').textContent)).toBe(c.total);
    expect(screen.getByTestId('ws-count-merged')).toHaveTextContent(String(c.merged));
    expect(screen.getByTestId('ws-count-unmerged')).toHaveTextContent(String(c.unmerged));
    expect(screen.getByTestId('ws-count-request')).toHaveTextContent(String(c.request));
    expect(screen.getByTestId('ws-split')).toHaveTextContent(String(c.prs));
    await u.click(screen.getByTestId('ws-stat-request'));
    const rows = within(screen.getByTestId('ws-table')).getAllByTestId(/^ws-row-/);
    expect(rows.length).toBe(Math.min(100, c.request));
    const withPr = snapshot.items.find((r) => (r[3] as number[]).length > 0)!;
    await u.click(screen.getByTestId('ws-stat-all'));
    await u.type(screen.getByTestId('ws-search'), `#${(withPr[3] as number[])[0]}`);
    expect(await screen.findByTestId(`ws-row-${withPr[0]}`)).toHaveTextContent(`#${(withPr[3] as number[])[0]}`);
  });

  it('has Arabic text for every key it uses', () => {
    const s = (ar as unknown as { settings: Record<string, string> }).settings;
    for (const k of ['section_data_work-status', 'ws_stamp', 'ws_all', 'ws_merged', 'ws_unmerged', 'ws_open', 'ws_closed', 'ws_none', 'ws_request', 'ws_split', 'ws_search', 'ws_col_item', 'ws_col_state', 'ws_col_count', 'ws_col_prs', 'ws_state_merged', 'ws_state_open', 'ws_state_closed', 'ws_state_none', 'ws_none_found', 'ws_more', 'ws_error', 'ws_status_title', 'ws_status_hint', 'ws_status_done', 'ws_status_carried', 'ws_status_progress', 'ws_status_incomplete', 'ws_status_unbuilt', 'ws_build_title', 'ws_build_hint', 'ws_col_status']) expect(s[k], k).toBeTruthy();
  });
});
