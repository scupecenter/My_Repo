import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { BottomTabBar } from './BottomTabBar';

const ITEMS = [
  { key: 'sites', to: '/sites', icon: 'site', group: 'excel_workbook' },
  { key: 'my_work', to: '/my-work', icon: 'home', group: 'work' },
  { key: 'workload', to: '/workload', icon: 'workload', group: 'work' },
] as never;

describe('BottomTabBar', () => {
  it('shows only the main screens the menu already has, in order, and More opens the menu', () => {
    const more = vi.fn();
    render(<MemoryRouter initialEntries={['/sites']}><BottomTabBar items={ITEMS} onMore={more} middle={<button type="button" data-testid="plus">+</button>} /></MemoryRouter>);
    expect(screen.getByTestId('tabbar-my_work')).toBeTruthy();
    expect(screen.getByTestId('tabbar-sites')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByTestId('tabbar-approvals')).toBeNull();
    expect(screen.queryByTestId('tabbar-workload')).toBeNull();
    expect(screen.getByTestId('tabbar-middle')).toContainElement(screen.getByTestId('plus'));
    fireEvent.click(screen.getByTestId('tabbar-more'));
    expect(more).toHaveBeenCalled();
  });
  it('renders a resolved role interface tab order over the legacy set', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <BottomTabBar items={ITEMS} onMore={() => {}} tabs={[
          { key: 'dashboard', to: '/dashboard', icon: 'dashboard', labelKey: 'nav.dashboard' },
          { key: 'steering_committee', to: '/steering-committee', icon: 'approval', labelKey: 'nav.steering_committee' },
          { key: 'approvals', to: '/approvals', icon: 'approval', labelKey: 'nav.approvals' },
        ]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('tabbar-dashboard')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('tabbar-steering_committee')).toBeTruthy();
    expect(screen.queryByTestId('tabbar-my_work')).toBeNull();
    expect(screen.queryByTestId('tabbar-sites')).toBeNull();
  });
  it('renders nothing when none of the main screens is available', () => {
    const { container } = render(<MemoryRouter><BottomTabBar items={[] as never} onMore={() => {}} /></MemoryRouter>);
    expect(container.querySelector('[data-testid="tabbar"]')).toBeNull();
  });
});
