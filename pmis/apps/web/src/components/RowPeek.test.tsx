import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { RowPeek } from './RowPeek';

let subs: unknown;
let comments: unknown;
vi.mock('@/api/x', () => ({
  useSubTasks: () => ({ isLoading: false, data: subs }),
  useRegisterComments: () => ({ isLoading: false, data: comments }),
}));

const c = (id: string, at: string, body: string) => ({ id, body, created_at: at, author: { id: 'u', display_name: 'Sara' } });

describe('RowPeek', () => {
  it('shows the sub-tasks and only the last three comments, newest first', () => {
    subs = { items: [{ id: 's1', title: 'Check the cable', state: 'doing', progress: 40 }], rollup: { total: 1, done: 0, progress: 40 }, can_edit: true };
    comments = { items: [c('1', '2026-01-01T10:00:00Z', 'one'), c('2', '2026-01-02T10:00:00Z', 'two'), c('3', '2026-01-03T10:00:00Z', 'three'), c('4', '2026-01-04T10:00:00Z', 'four')] };
    render(<RowPeek registerKey="issues" recordId="r1" entityId="e1" hasRegion />);
    expect(screen.getByTestId('row-peek-subtasks-r1').textContent).toContain('Check the cable');
    const text = screen.getByTestId('row-peek-comments-r1').textContent ?? '';
    expect(text).toContain('four');
    expect(text).not.toContain(': one');
    expect(text.indexOf('four')).toBeLessThan(text.indexOf('two'));
  });
  it('says so for a global record and for no comments', () => {
    subs = undefined; comments = { items: [] };
    render(<RowPeek registerKey="issues" recordId="r2" hasRegion={false} />);
    expect(screen.getByTestId('row-peek-subtasks-r2').textContent).toContain('no region');
    expect(screen.getByTestId('row-peek-comments-r2').textContent).toContain('No comments yet');
  });
});
