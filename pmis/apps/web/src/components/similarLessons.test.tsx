import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SimilarLessons } from './SimilarLessons';

describe('SimilarLessons (GR-10)', () => {
  it('lists the lessons of sites of the same type and marks the ones of this site', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/lessons-similar/s1`, () => HttpResponse.json({ items: [
      { entity_id: 'e1', same_site: true, title: 'Rebar delay', category: 'Schedule', lesson: 'Order rebar early.', recommendation: 'Order at gate 2.', applied_to: 'Checklist' },
      { entity_id: 'e2', same_site: false, site_code: 'TRP-102', reason: 'contractor', title: 'Crane access', lesson: 'Check the road.' }] })));
    renderApp(<SimilarLessons siteId="s1" />);
    expect(await screen.findByTestId('similar-lesson-e1')).toHaveTextContent('This site');
    expect(screen.getByTestId('similar-lesson-e1')).toHaveTextContent('Applied to: Checklist');
    expect(screen.getByTestId('similar-lesson-e2')).toHaveTextContent('TRP-102 (same contractor)');
  });

  it('shows nothing when there is no similar lesson', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/lessons-similar/s2`, () => HttpResponse.json({ items: [] })));
    renderApp(<SimilarLessons siteId="s2" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('similar-lessons')).toBeNull();
  });
});
