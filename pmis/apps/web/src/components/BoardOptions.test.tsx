import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { intoLanes, useBoardFields, useBoardLane } from './BoardOptions';
import { DailyPlanBoard } from './DailyPlanBoard';

const OPTS = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }];

function Demo() {
  const f = useBoardFields('demo-board', OPTS, ['a']);
  const l = useBoardLane('demo-board', OPTS);
  return <div>{f.menu}{l.menu}<span data-testid="on">{[...f.on].join(',')}</span><span data-testid="lane">{l.lane}</span></div>;
}

describe('BoardOptions (card fields and lanes for every board)', () => {
  beforeEach(() => localStorage.clear());
  it('starts with the screen defaults, switches a field on and back to the defaults', () => {
    render(<Demo />);
    expect(screen.getByTestId('on').textContent).toBe('a');
    fireEvent.click(screen.getByTestId('demo-board-card-fields-b'));
    expect(screen.getByTestId('on').textContent).toBe('a,b');
    fireEvent.click(screen.getByTestId('demo-board-card-fields-a'));
    expect(screen.getByTestId('on').textContent).toBe('b');
    fireEvent.click(screen.getByTestId('demo-board-card-fields-reset'));
    expect(screen.getByTestId('on').textContent).toBe('a');
  });
  it('keeps the choices per screen on this device', () => {
    const { unmount } = render(<Demo />);
    fireEvent.click(screen.getByTestId('demo-board-card-fields-b'));
    fireEvent.change(screen.getByTestId('demo-board-lane'), { target: { value: 'b' } });
    unmount();
    render(<Demo />);
    expect(screen.getByTestId('on').textContent).toBe('a,b');
    expect(screen.getByTestId('lane').textContent).toBe('b');
  });
  it('splits cards into lanes by first appearance, or keeps one lane', () => {
    expect(intoLanes([1, 2, 3, 4], (n) => (n % 2 ? 'odd' : 'even')).map((l) => [l.name, l.cards])).toEqual([['odd', [1, 3]], ['even', [2, 4]]]);
    expect(intoLanes([1, 2], null)).toEqual([{ name: '', cards: [1, 2] }]);
  });
});

describe('Daily Plan board with card fields and lanes', () => {
  const rows = [
    { site_id: 's1', site_code: 'TRP-1', region_id: 1, values: { planned_work: 'Install', actual_work: 'Done', contractor: 'Acme' }, reason_missing: false, overridden: [], auto: {} },
    { site_id: 's2', site_code: 'TRP-2', region_id: 1, values: { planned_work: 'Test', actual_work: '', contractor: 'Beta' }, reason_missing: false, overridden: [], auto: {} },
  ] as never[];
  const plans = [{ region_id: 1, region_name_en: 'West', row_count: 2 }] as never[];
  const go = (props: { fields?: string[]; lane?: string }) => render(
    <MemoryRouter><DailyPlanBoard rows={rows} plans={plans} regionName={() => 'West'} canEdit={() => false} onEdit={() => undefined} {...props} /></MemoryRouter>,
  );
  it('draws the chosen lines of a card', () => {
    go({ fields: ['contractor'] });
    expect(screen.getByTestId('daily-plan-board-line-TRP-1-contractor')).toBeTruthy();
    expect(screen.queryByTestId('daily-plan-board-line-TRP-1-planned_work')).toBeNull();
  });
  it('splits a region column into lanes by a column', () => {
    go({ lane: 'contractor' });
    expect(screen.getByTestId('daily-plan-board-lane-1-Acme')).toBeTruthy();
    expect(screen.getByTestId('daily-plan-board-lane-1-Beta')).toBeTruthy();
  });
});
