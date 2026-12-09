import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { SiteDocuments } from './SiteDocuments';

const item = (n: number) => ({
  slot_id: `s${n}`, slot_status: 'approved', doc_name_en: `Doc ${n}`, doc_name_ar: null, site_code: 'S1', stage_code: null, task_code: null, candidate_label: null,
  file: { id: `f${n}`, original_name: `f${n}.pdf`, download_name: `f${n}.pdf`, version: 1, is_current: true, uploaded_at: '2026-12-01T00:00:00Z', uploaded_by: { display_name: 'A' }, approved_date: null },
});

/** A list longer than one page is not cut off silently: the count says so and "Show more" fetches the next page by cursor. */
describe('Site documents paging', () => {
  beforeEach(async () => { await signIn('pm'); });
  it('shows N of total and Show more adds the next page', async () => {
    const seen: (string | null)[] = [];
    server.use(http.get(`${API_BASE}/documents`, ({ request }) => {
      const c = new URL(request.url).searchParams.get('cursor');
      seen.push(c);
      return HttpResponse.json(c
        ? { items: [item(3)], page: { limit: 200, next_cursor: null, total: 3 } }
        : { items: [item(1), item(2)], page: { limit: 200, next_cursor: 'abc', total: 3 } });
    }));
    const u = userEvent.setup();
    renderApp(<SiteDocuments siteId={siteIdOf(0)} stages={[]} />);
    await waitFor(() => expect(screen.getByTestId('docs-count')).toHaveTextContent('2 of 3 documents shown'));
    await u.click(screen.getByTestId('docs-more'));
    expect(await screen.findByTestId('doc-row-f3')).toBeInTheDocument();
    expect(screen.queryByTestId('docs-more')).toBeNull();
    expect(seen).toEqual([null, 'abc']);
  });
});
