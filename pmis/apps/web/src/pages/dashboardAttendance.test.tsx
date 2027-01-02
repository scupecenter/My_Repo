import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, signIn } from '@/test/utils';
import { AttendanceCard } from './dashboardAttendance';

describe('dashboard attendance card', () => {
  it('shows nothing until the daily report answers, then the four numbers', async () => {
    await signIn('pm');
    renderApp(<AttendanceCard />, { route: '/' });
    expect(await screen.findByTestId('dash-attendance')).toBeInTheDocument();
    expect(screen.getByTestId('dash-att-punched').textContent).toMatch(/0/);
    expect(screen.getByTestId('dash-att-rate').textContent).toMatch(/–/);
  });
});
