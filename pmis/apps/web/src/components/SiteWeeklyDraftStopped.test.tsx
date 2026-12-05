import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { SiteWeeklyStatusDraft } from '@/api/types';
import { SiteWeeklyDraft } from '@/components/SiteWeeklyDraft';

const SITE = '50000000-0000-4000-8000-000000000001';

/** A draft whose site IS stopped, so the stopped-at row renders (the MSW draft never is). */
const state = vi.hoisted(() => ({ data: null as SiteWeeklyStatusDraft | null }));
vi.mock('@/api/sites', () => ({ useSiteWeeklyDraft: () => ({ data: state.data }) }));

const stoppedDraft: SiteWeeklyStatusDraft = {
  site: { id: SITE, site_code: 'TST101', name: 'Test site', name_ar: null, region_id: 1 },
  week_start: '2026-11-22',
  week_end: '2026-11-28',
  milestone_current: { code: 'MS2', name_en: 'Civil works', name_ar: 'الأعمال المدنية', stream_code: null },
  milestone_next: null,
  progress: { done_tasks: 5, total_tasks: 10, progress_pct: 50 },
  open_issues: [],
  stopped_at: {
    task_code: 'B12', task_name_en: 'Foundation pour', task_name_ar: null, stage_name: 'Civil',
    why: 'late', working_days_elapsed: 6, category: 'Other', blocker_reason: 'Awaiting concrete', open_blocking_tasks: 3,
  },
  text_en: 'DRAFT weekly status - TST101 Test site',
  text_ar: 'مسودة التقرير الأسبوعي - TST101',
};

/**
 * AT-01 (deep review 2026-12-05): the stopped-at row links to the stopped task, and a missing next milestone reads as none.
 * The stopped-at row carries no task instance id, so the link filters the site task grid by the task code (`?tq=`), which the
 * grid matches on the code (taskMatches) — it does not pretend to open the task drawer (`?task=` needs the instance id).
 */
describe('AT-01: the stopped-at row of the weekly draft', () => {
  it('links the stopped task to the site task grid filtered by its code, with the reason and the blocking count', () => {
    state.data = stoppedDraft;
    renderApp(<SiteWeeklyDraft siteId={SITE} />);
    const link = screen.getByRole('link', { name: /B12 Foundation pour/ });
    expect(link).toHaveAttribute('href', `/sites/${SITE}?tq=B12`);
    expect(link).toHaveTextContent('(late, Awaiting concrete)');
    expect(link).toHaveTextContent('3 blocking task(s)');
    expect(screen.getByTestId('weekly-draft-milestone-next')).toHaveTextContent('Next milestone: none');
    expect(screen.getByTestId('weekly-draft-issues')).toHaveTextContent('Open issues: No open issues.');
  });

  it('shows the Arabic task name and reason when the interface is Arabic', () => {
    state.data = {
      ...stoppedDraft,
      stopped_at: { ...stoppedDraft.stopped_at!, task_name_ar: 'صب الأساسات' },
    };
    renderApp(<SiteWeeklyDraft siteId={SITE} />, { locale: 'ar' });
    const link = screen.getByRole('link', { name: /B12 صب الأساسات/ });
    expect(link).toHaveAttribute('href', `/sites/${SITE}?tq=B12`);
    expect(link).toHaveTextContent('(متأخرة, Awaiting concrete)');
  });
});
