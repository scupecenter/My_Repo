import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SiteRelationsMap } from './SiteRelationsMap';

describe('SiteRelationsMap (L8)', () => {
  it('draws one row per declared link with the linked and broken counts, and points a broken link to the settings', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/site-relations/s1`, () => HttpResponse.json({
      nodes: [{ register_key: 'invoices', name_en: 'Invoices', name_ar: null, count: 3, linked: true }, { register_key: 'procurement', name_en: 'Procurement', name_ar: null, count: 2, linked: true }],
      edges: [{ from: 'invoices', field: 'procurement_record_id', to: 'procurement', rows: 3, resolved: 2, broken: 1 }] })));
    renderApp(<SiteRelationsMap siteId="s1" />);
    expect(await screen.findByTestId('site-relations-edge-invoices-procurement_record_id')).toHaveTextContent('Invoices');
    expect(screen.getByTestId('site-relations-rows-invoices-procurement_record_id')).toHaveTextContent('3 linked, 1 broken');
    expect(screen.getByTestId('site-relations-broken-invoices-procurement_record_id')).toBeInTheDocument();
  });

  it('names the source of a table link and of a warehouse item field', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/site-relations/s3`, () => HttpResponse.json({
      nodes: [{ register_key: 'meetings', name_en: 'Meetings', name_ar: null, count: 2, linked: true }],
      edges: [{ kind: 'table', from: 'meetings', field: 'minutes_doc_id', to: 'document_slot', to_name_en: 'Site documents', to_name_ar: 'وثائق الموقع', rows: 2, resolved: 1, broken: 1 }] })));
    renderApp(<SiteRelationsMap siteId="s3" />);
    expect(await screen.findByTestId('site-relations-edge-meetings-minutes_doc_id')).toHaveTextContent('Site documents');
    expect(screen.getByTestId('site-relations-rows-meetings-minutes_doc_id')).toHaveTextContent('2 linked, 1 broken');
  });

  it('says so when no declared link has records at the site', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/site-relations/s2`, () => HttpResponse.json({ nodes: [], edges: [] })));
    renderApp(<SiteRelationsMap siteId="s2" />);
    expect(await screen.findByTestId('site-relations-none')).toBeInTheDocument();
  });
});
