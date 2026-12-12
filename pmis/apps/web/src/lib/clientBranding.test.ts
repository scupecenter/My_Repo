import { describe, expect, it } from 'vitest';
import { applyClientBranding, brandedName } from './clientBranding';

/** Client branding (migration 10860): the client name only on the surfaces switched on; off removes every trace. */
describe('clientBranding', () => {
  const on = { enabled: true, client_name: 'Acme Telecom', primary_color: '#123456', accent_color: '#abcdef', show_on_login: true, show_in_app: false, show_in_reports: true, version: 2 };
  it('shows the client name only on switched-on surfaces', () => {
    expect(brandedName(on, 'login', 'Sham PMIS')).toBe('Acme Telecom');
    expect(brandedName(on, 'app', 'Sham PMIS')).toBe('Sham PMIS');
    expect(brandedName(on, 'reports', 'Sham PMIS')).toBe('Acme Telecom');
    expect(brandedName({ enabled: false, version: 1 }, 'login', 'Sham PMIS')).toBe('Sham PMIS');
    expect(brandedName(null, 'app', 'Sham PMIS')).toBe('Sham PMIS');
  });
  it('applies and removes the colour variables', () => {
    applyClientBranding(on);
    expect(document.documentElement.getAttribute('data-client-branding')).toBe('on');
    expect(document.documentElement.style.getPropertyValue('--client-primary')).toBe('#123456');
    applyClientBranding({ enabled: false, version: 3 });
    expect(document.documentElement.getAttribute('data-client-branding')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--client-primary')).toBe('');
  });
});
