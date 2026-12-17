import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import i18n from 'i18next';
import '@/i18n';
import { ApiError } from '@/api/client';
import { EmptyState, LoadingSkeleton, NoPermission, QueryError } from './States';

describe('shared states in English and Arabic (UX-3)', () => {
  for (const lng of ['en', 'ar']) {
    it(`draw the same states with text in ${lng}`, async () => {
      await i18n.changeLanguage(lng);
      document.documentElement.dir = lng === 'ar' ? 'rtl' : 'ltr';
      render(<><LoadingSkeleton /><EmptyState title="x" /><NoPermission /><QueryError error={new ApiError(403, { type: 'about:blank', title: 'x', status: 403, code: 'forbidden' } as never)} /></>);
      expect(screen.getByTestId('state-loading')).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('state-loading').getAttribute('aria-label')).toBeTruthy();
      expect(screen.getByTestId('state-empty')).toBeInTheDocument();
      expect(screen.getByTestId('state-no-permission').textContent).toMatch(/\S/);
      expect(screen.getByTestId('state-error-forbidden')).toHaveAttribute('role', 'alert');
      expect(document.documentElement.dir).toBe(lng === 'ar' ? 'rtl' : 'ltr');
      await i18n.changeLanguage('en');
      document.documentElement.dir = 'ltr';
    });
  }
});
