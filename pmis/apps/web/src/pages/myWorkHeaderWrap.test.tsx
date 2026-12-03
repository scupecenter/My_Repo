import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

/** The header row of My Work holds the title and four actions; on a 390 px phone it must wrap, or it widens the page (visual gate). */
describe('My Work header on a phone', () => {
  it('lets the title block and the actions wrap, and keeps the timesheet link', async () => {
    await signIn('pm');
    renderApp(<MyWork />);
    const approvals = await screen.findByTestId('my-work-go-approvals');
    const row = approvals.parentElement as HTMLElement;
    expect(row.className).toContain('flex-wrap');
    expect(row.contains(screen.getByTestId('my-work-timesheet'))).toBe(true);
    expect(row.contains(screen.getByTestId('my-work-ics'))).toBe(true);
  });
});
