import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { GroupHead, useFlat, useGroupBy } from './GroupBy';

type R = { id: string; site: string };
const ROWS: R[] = [{ id: '1', site: 'A' }, { id: '2', site: 'B' }, { id: '3', site: 'A' }];

function Demo() {
  const gb = useGroupBy<R>('demo-gb', [{ id: 'site', label: 'Site', of: (r) => r.site }], 'demo');
  const flat = useFlat(gb.group(ROWS), ROWS, gb.folded);
  return (
    <div>
      {gb.picker}
      <ul>
        {flat.map((e) => 'head' in e
          ? <GroupHead key={`g:${e.head}`} as="li" testid="demo" name={e.head} count={e.count} folded={gb.folded.has(e.head)} onToggle={() => gb.toggle(e.head)} />
          : <li key={e.row.id} data-testid={`row-${e.row.id}`}>{e.row.site}</li>)}
      </ul>
    </div>
  );
}

describe('GroupBy (uniformity: the table standard group-by for the other lists)', () => {
  beforeEach(() => localStorage.clear());
  it('shows the plain list until a grouping is chosen, then headers with counts', () => {
    render(<Demo />);
    expect(screen.getAllByTestId(/^row-/)).toHaveLength(3);
    expect(screen.queryByTestId('demo-group-A')).toBeNull();
    fireEvent.change(screen.getByTestId('demo-group'), { target: { value: 'site' } });
    expect(screen.getByTestId('demo-group-count-A').textContent).toBe('2');
    expect(screen.getByTestId('demo-group-count-B').textContent).toBe('1');
    expect(screen.getAllByTestId(/^row-/)).toHaveLength(3);
  });
  it('folds a group and keeps the choice per screen on this device', () => {
    const { unmount } = render(<Demo />);
    fireEvent.change(screen.getByTestId('demo-group'), { target: { value: 'site' } });
    fireEvent.click(screen.getByTestId('demo-group-toggle-A'));
    expect(screen.queryByTestId('row-1')).toBeNull();
    expect(screen.getByTestId('row-2')).toBeTruthy();
    unmount();
    render(<Demo />);
    expect((screen.getByTestId('demo-group') as HTMLSelectElement).value).toBe('site');
    expect(screen.getByTestId('demo-group-count-A').textContent).toBe('2');
  });
});
