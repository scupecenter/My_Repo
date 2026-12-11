import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { SiteCancelImpact } from './SiteCancelImpact';
import { SiteIdRestoreWarning } from './SiteIdRestoreWarning';

const impact = { open_tasks: 4, open_snags: 2, registers: [{ register_key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', count: 3 }, { register_key: 'quality', name_en: 'Quality', name_ar: 'الجودة', count: 0 }] };

describe('SC-1 warnings', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: counts per kind, registers with none left out, empty state`, () => {
      const { unmount } = renderApp(<SiteCancelImpact impact={impact} siteCode="TR101" />, { locale });
      expect(screen.getByTestId('cancel-impact-tasks')).toHaveTextContent('4');
      expect(screen.getByTestId('cancel-impact-snags')).toHaveTextContent('2');
      expect(screen.getByTestId('cancel-impact-reg-procurement')).toHaveTextContent(locale === 'ar' ? 'المشتريات' : 'Procurement');
      expect(screen.queryByTestId('cancel-impact-reg-quality')).toBeNull();
      unmount();
      renderApp(<SiteCancelImpact impact={{ open_tasks: 0, open_snags: 0, registers: [] }} />, { locale });
      expect(screen.getByTestId('cancel-impact-empty')).toBeInTheDocument();
    });
    it(`${locale}: restore warning names both ways out; the button only with the permission`, () => {
      const { unmount } = renderApp(<SiteIdRestoreWarning code="TR101" canChangeCode onChangeCode={() => undefined} />, { locale });
      expect(screen.getByTestId('restore-change-code')).toBeInTheDocument();
      unmount();
      renderApp(<SiteIdRestoreWarning code="TR101" canChangeCode={false} />, { locale });
      expect(screen.queryByTestId('restore-change-code')).toBeNull();
      expect(screen.getByTestId('restore-change-code-denied')).toBeInTheDocument();
    });
  }
});
