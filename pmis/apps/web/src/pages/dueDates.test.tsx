import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DUE_DATES_SEED } from '@/api/dueDates';
import { renderApp, signIn } from '@/test/utils';
import { DueDatesTab, parseLeadDays } from './settings/DueDatesTab';

/** R3 Due dates (migration 9885): off by default, the days are checked before saving. */
describe('Due dates tab', () => {
  it('is off by default', () => {
    expect(DUE_DATES_SEED.enabled).toBe(false);
  });

  it('reads the lead days and rejects bad ones', () => {
    expect(parseLeadDays('7, 3,1')).toEqual([7, 3, 1]);
    expect(parseLeadDays('')).toEqual([]);
    expect(parseLeadDays('7,x')).toBeNull();
    expect(parseLeadDays('91')).toBeNull();
    expect(parseLeadDays('1,2,3,4,5,6,7')).toBeNull();
  });

  it('shows the switch off, turning it on opens the days, a bad value blocks the save', async () => {
    await signIn('pm');
    renderApp(<DueDatesTab />);
    expect(await screen.findByTestId('page-due-dates')).toBeInTheDocument();
    expect(screen.getByTestId('due-enabled')).not.toBeChecked();
    expect(screen.getByTestId('due-lead')).toBeDisabled();
    expect(screen.getByTestId('due-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('due-enabled'));
    expect(screen.getByTestId('due-lead')).toHaveValue('7, 3, 1, 0');
    expect(screen.getByTestId('due-save')).toBeEnabled();
    fireEvent.change(screen.getByTestId('due-lead'), { target: { value: '7, abc' } });
    expect(screen.getByTestId('due-lead-bad')).toBeInTheDocument();
    expect(screen.getByTestId('due-save')).toBeDisabled();
  });
});
