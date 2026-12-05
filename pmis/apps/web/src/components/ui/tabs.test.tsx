import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Tabs } from './Tabs';

const tabs = [{ key: 'a', label: 'A', testid: 't-a' }, { key: 'b', label: 'B', testid: 't-b', disabled: true, title: 'empty' }, { key: 'c', label: 'C', testid: 't-c' }];
const Host = ({ variant }: { variant?: 'underline' | 'pill' }) => { const [v, setV] = useState('a'); return <Tabs tabs={tabs} value={v} onChange={setV} label="Sections" testid="strip" variant={variant} idPrefix="x" />; };

describe('Tabs', () => {
  it('is a tablist with the chosen tab selected and the only one in the tab order', () => {
    render(<Host />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument();
    expect(screen.getByTestId('t-a')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('t-a')).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('t-c')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByTestId('t-a')).toHaveAttribute('aria-controls', 'x-panel-a');
  });
  it('chooses on click, but not a disabled tab', async () => {
    const u = userEvent.setup();
    render(<Host />);
    await u.click(screen.getByTestId('t-b'));
    expect(screen.getByTestId('t-a')).toHaveAttribute('aria-selected', 'true');
    await u.click(screen.getByTestId('t-c'));
    expect(screen.getByTestId('t-c')).toHaveAttribute('aria-selected', 'true');
  });
  it('arrow keys skip the disabled tab, wrap around, and Home and End jump', () => {
    render(<Host />);
    fireEvent.keyDown(screen.getByTestId('t-a'), { key: 'ArrowRight' });
    expect(screen.getByTestId('t-c')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByTestId('t-c'), { key: 'ArrowRight' });
    expect(screen.getByTestId('t-a')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByTestId('t-a'), { key: 'End' });
    expect(screen.getByTestId('t-c')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByTestId('t-c'), { key: 'Home' });
    expect(screen.getByTestId('t-a')).toHaveAttribute('aria-selected', 'true');
  });
  it('the pill look fills the chosen tab', () => {
    render(<Host variant="pill" />);
    expect(screen.getByTestId('t-a').className).toContain('btn-accent');
    expect(screen.getByTestId('t-c').className).not.toContain('btn-accent');
  });
});
