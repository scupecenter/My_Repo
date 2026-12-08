import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { SecurityLogEntry } from '@/api/types';
import { SecurityLogListDetail } from './SecurityLogListDetail';

vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ list_detail: { width: 'medium', open_first: false }, avatars: { style: 'initials', shape: 'circle', palette: 'varied', in_lists: true } }) }));

const row = (id: number, ip: string): SecurityLogEntry =>
  ({ id, at: '2026-12-01T10:00:00Z', event: 'sign_in_succeeded', outcome: 'success', user: { display_name: 'Mona', employee_id: 'E1' }, identifier_masked: 'm***@x', ip, session_id: 'abcdef123456', request_id: `req-${id}` }) as unknown as SecurityLogEntry;

describe('SecurityLogListDetail (V-3 people slice)', () => {
  it('opens the chosen entry beside the list with the table columns', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SecurityLogListDetail rows={[row(1, '10.0.0.1'), row(2, '10.0.0.2')]} admin /></MemoryRouter></QueryClientProvider>);
    fireEvent.keyDown(screen.getByTestId('seclog-ld-list'), { key: 'j' });
    expect(screen.getByTestId('seclog-ld-detail').textContent).toContain('Mona');
    expect(screen.getByTestId('seclog-ld-ip-1').textContent).toBe('10.0.0.1');
    fireEvent.keyDown(screen.getByTestId('seclog-ld-list'), { key: 'Escape' });
    expect(screen.queryByTestId('seclog-ld-pane')).toBeNull();
  });
  it('hides the IP from a person who is not an admin, like the table', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SecurityLogListDetail rows={[row(1, '10.0.0.1')]} admin={false} /></MemoryRouter></QueryClientProvider>);
    fireEvent.keyDown(screen.getByTestId('seclog-ld-list'), { key: 'j' });
    expect(screen.queryByTestId('seclog-ld-ip-1')).toBeNull();
    expect(screen.getByTestId('seclog-ld-detail').textContent).not.toContain('10.0.0.1');
  });
});
