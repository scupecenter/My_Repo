import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P6: the dashboard asks for the first screen, then for the rest. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard loads in two steps and every card ends with its data`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    const parts: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.endsWith('/dashboard') && !u.pathname.includes('/settings/')) parts.push(u.searchParams.get('parts') ?? ''); });
    await login(page, 'pm');
    await page.goto('/dashboard');
    await expect(page.getByTestId('dash-progress-value')).toBeVisible();
    await expect(page.getByTestId('dash-sla')).toBeVisible();
    await expect(page.locator('[data-testid^="dash-pending-"]')).toHaveCount(0);
    expect(parts[0]).toBe('headline,pipeline,streams');
    expect(parts).toContain('sla,gates,issues,health,delay,regions');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
