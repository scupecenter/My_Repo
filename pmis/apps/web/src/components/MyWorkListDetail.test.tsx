import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { TaskSummary } from '@/api/types';
import { MyWorkListDetail } from './MyWorkListDetail';

vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ list_detail: { width: 'medium', open_first: false } }) }));

const task = (id: string, code: string, colour: 'red' | 'green'): TaskSummary =>
  ({ id, site_code: 'S1', task_code: code, name_en: `Task ${code}`, sla: { colour, elapsed_wd: 1, max_wd: 5 }, ball_in_court: { holders: [] } }) as unknown as TaskSummary;

function host(onOpen: (id: string) => void) {
  const buckets = [
    { id: 'late' as const, items: [task('t1', 'A-1', 'red')] },
    { id: 'do_now' as const, items: [task('t2', 'B-1', 'green')] },
    { id: 'waiting' as const, items: [] },
  ];
  return render(<MemoryRouter><MyWorkListDetail buckets={buckets} slaPick={null} onOpen={onOpen} /></MemoryRouter>);
}

describe('MyWorkListDetail (V-3 tasks)', () => {
  it('lists the buckets flat, opens the chosen task pane and the drawer', () => {
    const opened: string[] = [];
    host((id) => opened.push(id));
    const list = screen.getByTestId('my-work-ld-list');
    expect(screen.queryByTestId('my-work-ld-pane')).toBeNull();
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('my-work-ld-detail').textContent).toContain('A-1');
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('my-work-ld-detail').textContent).toContain('B-1');
    fireEvent.click(screen.getByTestId('my-work-ld-open'));
    expect(opened).toEqual(['t2']);
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByTestId('my-work-ld-pane')).toBeNull();
  });
  it('the SLA pick narrows the rows like the list view', () => {
    render(<MemoryRouter><MyWorkListDetail buckets={[{ id: 'late' as const, items: [task('t1', 'A-1', 'red'), task('t3', 'A-2', 'green')] }, { id: 'do_now' as const, items: [] }, { id: 'waiting' as const, items: [] }]} slaPick="red" onOpen={() => undefined} /></MemoryRouter>);
    expect(screen.getByTestId('my-work-ld-row-t1')).toBeTruthy();
    expect(screen.queryByTestId('my-work-ld-row-t3')).toBeNull();
  });
});
