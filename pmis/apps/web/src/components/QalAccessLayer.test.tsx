import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { QalAccessLayer } from './QalAccessLayer';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));
// 143: the QAL settings link is specialist-only, so the layer reads the signed-in user.
vi.mock('@/api/hooks', () => ({
  useMe: () => ({ data: { is_system_admin: true } }),
}));

describe('QalAccessLayer', () => {
  it('one header entry opens the panel with a visible removable context bar', () => {
    render(<MemoryRouter><QalAccessLayer contextLabel="Report Center" /></MemoryRouter>);
    const btn = screen.getByTestId('qal-header-ask');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('qal-panel')).toBeTruthy();
    expect(screen.getByTestId('qal-context-bar').textContent).toContain('Report Center');
    expect(screen.getByText('qal.settings').getAttribute('href')).toBe('/ai/qal'); // System Admin sees the specialist link
    fireEvent.click(screen.getByTestId('qal-close'));
    expect(screen.queryByTestId('qal-panel')).toBeNull();
  });
  it('Ctrl+Shift+K opens and Escape closes the top layer', () => {
    render(<MemoryRouter><QalAccessLayer /></MemoryRouter>);
    fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('qal-panel')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('qal-panel')).toBeNull();
  });
});
