import { describe, expect, it } from 'vitest';
import { applyClientBranding, brandedName, clientPrimaryInk, CLIENT_BRANDING_DEFAULTS } from './clientBranding';

/** Client branding (migrations 10860 + 12612): name/colour/font/theme only on the surfaces switched on; off removes every trace. */
describe('clientBranding', () => {
  const on = { enabled: true, client_name: 'Acme Telecom', primary_color: '#123456', accent_color: '#abcdef', show_on_login: true, show_in_app: false, show_in_reports: true, version: 2 };
  it('shows the client name only on switched-on surfaces', () => {
    expect(brandedName(on, 'login', 'Telecom Asset Lifecycle Management (ALM) Platform')).toBe('Acme Telecom');
    expect(brandedName(on, 'app', 'Telecom Asset Lifecycle Management (ALM) Platform')).toBe('Telecom Asset Lifecycle Management (ALM) Platform');
    expect(brandedName(on, 'reports', 'Telecom Asset Lifecycle Management (ALM) Platform')).toBe('Acme Telecom');
    expect(brandedName({ enabled: false, version: 1 }, 'login', 'Telecom Asset Lifecycle Management (ALM) Platform')).toBe('Telecom Asset Lifecycle Management (ALM) Platform');
    expect(brandedName(null, 'app', 'Telecom Asset Lifecycle Management (ALM) Platform')).toBe('Telecom Asset Lifecycle Management (ALM) Platform');
  });
  it('applies the colour variables only on a switched-on surface and removes them otherwise', () => {
    applyClientBranding(on, 'app'); // show_in_app is off: no trace inside the app
    expect(document.documentElement.getAttribute('data-client-branding')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--client-primary')).toBe('');
    applyClientBranding(on, 'login');
    expect(document.documentElement.getAttribute('data-client-branding')).toBe('on');
    expect(document.documentElement.style.getPropertyValue('--client-primary')).toBe('#123456');
    expect(document.documentElement.style.getPropertyValue('--client-accent')).toBe('#abcdef');
    applyClientBranding({ enabled: false, version: 3 }, 'login');
    expect(document.documentElement.getAttribute('data-client-branding')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--client-primary')).toBe('');
  });

  it('the primary colour rides the semantic accent tokens, with a readable ink, and clears when off', () => {
    const root = document.documentElement;
    applyClientBranding({ ...on, show_in_app: true }, 'app');
    expect(root.style.getPropertyValue('--accent')).toBe('#123456');
    expect(root.style.getPropertyValue('--primary')).toBe('#123456');
    expect(root.style.getPropertyValue('--accentInk')).toBe('#ffffff');
    expect(root.style.getPropertyValue('--accentSoft')).toContain('color-mix');
    applyClientBranding({ ...on, show_in_app: true, primary_color: '#f5d90a' }, 'app');
    expect(root.style.getPropertyValue('--accentInk')).toBe('#161616'); // light primary: dark ink, not white
    expect(clientPrimaryInk('#000000')).toBe('#ffffff');
    applyClientBranding({ enabled: false, version: 3 }, 'app');
    expect(root.style.getPropertyValue('--accent')).toBe('');
    expect(root.style.getPropertyValue('--accentSoft')).toBe('');
  });
  it('applies the client font stack and removes it for the default font or when off', () => {
    const root = document.documentElement;
    applyClientBranding({ ...on, show_in_app: true, font_family: 'arabic_first' as const }, 'app');
    expect(root.getAttribute('data-client-font')).toBe('arabic_first');
    expect(root.style.getPropertyValue('--font')).toContain('IBM Plex Sans Arabic');
    applyClientBranding({ ...on, show_in_app: true, font_family: 'default' as const }, 'app');
    expect(root.getAttribute('data-client-font')).toBeNull();
    expect(root.style.getPropertyValue('--font')).toBe('');
    applyClientBranding({ ...on, show_in_app: true, font_family: 'serif' as const }, 'app');
    expect(root.style.getPropertyValue('--font')).toContain('Georgia');
    applyClientBranding({ enabled: false, version: 3 }, 'app');
    expect(root.style.getPropertyValue('--font')).toBe('');
  });
  it('the client default theme paints only with no personal choice, and never stores a choice', () => {
    const root = document.documentElement;
    localStorage.removeItem('sham.theme'); localStorage.removeItem('sham.theme.system');
    applyClientBranding({ ...on, show_in_app: true, default_theme: 'dark' as const }, 'app');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-client-theme')).toBe('dark');
    expect(localStorage.getItem('sham.theme')).toBeNull(); // painted, not stored as the person's choice
    applyClientBranding({ enabled: false, version: 3 }, 'app');
    expect(root.getAttribute('data-theme')).toBeNull();
    expect(root.getAttribute('data-client-theme')).toBeNull();
    // A personal choice always wins over the client default.
    localStorage.setItem('sham.theme', 'light');
    applyClientBranding({ ...on, show_in_app: true, default_theme: 'dark' as const }, 'app');
    expect(root.getAttribute('data-theme')).toBeNull();
    expect(root.getAttribute('data-client-theme')).toBeNull();
    localStorage.removeItem('sham.theme');
    applyClientBranding({ enabled: false, version: 3 }, 'app');
  });
  it('the reset defaults are the built-in look: off, empty, default font, user theme', () => {
    expect(CLIENT_BRANDING_DEFAULTS).toMatchObject({ enabled: false, client_name: '', primary_color: '', font_family: 'default', default_theme: 'user' });
  });
});
