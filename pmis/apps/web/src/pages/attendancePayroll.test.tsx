import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { attendanceCsvUrl } from '@/api/attendance';
import { renderApp, signIn } from '@/test/utils';

describe('M10 Attendance payroll file', () => {
  it('builds the file address from the options, and leaves the defaults out', () => {
    expect(attendanceCsvUrl('/api', '2026-11')).toBe('/api/admin/attendance/payroll.csv?month=2026-11');
    expect(attendanceCsvUrl('/api', '2026-11', { siteCode: ' TRP-001 ', lang: 'ar', unit: 'minutes', totals: true })).toBe('/api/admin/attendance/payroll.csv?month=2026-11&site_code=TRP-001&lang=ar&unit=minutes&totals=1');
  });

  it('the download link follows the options; a bad site code or month hides it', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    const link = (await screen.findByTestId('atts-csv')) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toMatch(/month=\d{4}-\d{2}&lang=en&unit=hours$/);
    await u.click(screen.getByTestId('atts-csv-totals'));
    fireEvent.change(screen.getByTestId('atts-csv-unit'), { target: { value: 'minutes' } });
    fireEvent.change(screen.getByTestId('atts-csv-lang'), { target: { value: 'ar' } });
    fireEvent.change(screen.getByTestId('atts-csv-site'), { target: { value: 'TRP-001' } });
    expect((screen.getByTestId('atts-csv') as HTMLAnchorElement).getAttribute('href')).toMatch(/site_code=TRP-001&lang=ar&unit=minutes&totals=1$/);
    fireEvent.change(screen.getByTestId('atts-csv-site'), { target: { value: 'a;b' } });
    expect(screen.queryByTestId('atts-csv')).toBeNull();
    expect(screen.getByTestId('atts-csv-bad')).toBeTruthy();
  });
});
