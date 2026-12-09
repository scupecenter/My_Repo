import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { BottomTabBar } from './BottomTabBar';

const ITEMS = [
  { key: 'sites', to: '/sites', icon: 'site', group: 'site_register' },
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
  it('renders nothing when none of the main screens is available', () => {
    const { container } = render(<MemoryRouter><BottomTabBar items={[] as never} onMore={() => {}} /></MemoryRouter>);
    expect(container.querySelector('[data-testid="tabbar"]')).toBeNull();
  });
});
