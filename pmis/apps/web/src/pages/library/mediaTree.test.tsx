import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MediaItem, MediaSettings } from '@/api/media';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { UI_TREE_SEED } from '@/api/uiTree';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { LibraryMedia } from './Media';

/** L-Tree batch 1b (spec docs/plans/specs/library-tree-view.md): the Media side tree site > year > month, built from the items
 *  already listed; a site filters through site_id (contract 0.15.292), a month through uploaded_from/uploaded_to; hidden in map mode. */
const item = (id: string, over: Partial<MediaItem> = {}): MediaItem => ({
  kind: 'snag_photo', id, uploaded_at: '2026-11-20T10:00:00Z', state: 'current', mime_type: 'image/png', size_bytes: 100, shot_type: null,
  type: { code: 'S1', name_en: 'Cable snag', name_ar: 'ملاحظة كابل', kind: 'photo' }, site: { id: 's1', code: 'GS-1' } as never, link: { kind: 'snag', snag_id: 'x', site_id: 's1' } as never,
  has_thumbnail: false, download_url: `/files/${id}/download`, ...over,
});
const settings = (): MediaSettings => ({
  enabled: true, snag_photos: true, document_kinds: ['photo'], register_keys: [], include_site_documents: true, exclude_doc_codes: [], image_only: true, show_withdrawn: false, page_size: 60, export_max_mb: 500, notify_new_photo: true, notify_min_photos: true, notify_export_ready: true, min_photos_after_hours: 24, min_photos_repeat_days: 7,
  thumbnails: { enabled: true, small_px: 320, medium_px: 960, quality: 78, format: 'webp', max_source_mb: 25 }, version: 3, can_edit: true, thumbnails_available: true,
});
const ITEMS = [
  item('a1', { uploaded_at: '2026-11-20T10:00:00Z' }),
  item('a2', { uploaded_at: '2026-10-05T10:00:00Z' }),
  item('b1', { uploaded_at: '2026-11-02T10:00:00Z', site: { id: 's2', code: 'GS-2' } as never }),
];

const page = (seen?: string[], route = '/library/media') => {
  server.use(
    http.get(`${API_BASE}/media/items`, ({ request }) => { seen?.push(new URL(request.url).search); return HttpResponse.json({ enabled: true, items: ITEMS, page: { limit: 60, next_cursor: null } }); }),
    http.get(`${API_BASE}/media/facets`, () => HttpResponse.json({ document_types: [], snag_types: [], registers: [] })),
    http.get(`${API_BASE}/media/settings`, () => HttpResponse.json(settings())),
  );
  return renderApp(<Routes><Route path="/library/media" element={<LibraryMedia />} /></Routes>, { route });
};

describe('the Media side tree', () => {
  beforeEach(() => localStorage.clear());
  it('lists site > year > month from the listed items, with counts', async () => {
    await signIn('pm'); page();
    expect(await screen.findByTestId('media-tree-node-s:s1')).toHaveTextContent('GS-1');
    expect(screen.getByTestId('media-tree-count-s:s1')).toHaveTextContent('2');
    expect(screen.getByTestId('media-tree-node-s:s2')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('media-tree-node-s:s1'));
    expect(await screen.findByTestId('media-tree-node-y:s1:2026')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('media-tree-node-y:s1:2026'));
    expect(await screen.findByTestId('media-tree-node-m:s1:2026-11')).toBeInTheDocument();
    expect(screen.getByTestId('media-tree-node-m:s1:2026-10')).toBeInTheDocument();
  });
  it('a site filters through site_id, a month through the upload dates; All clears', async () => {
    await signIn('pm');
    const seen: string[] = [];
    page(seen);
    await screen.findByTestId('media-tree-node-s:s1');
    await userEvent.click(screen.getByTestId('media-tree-node-s:s1'));
    await waitFor(() => expect(seen.some((s) => s.includes('site_id=s1'))).toBe(true));
    await userEvent.click(screen.getByTestId('media-tree-node-y:s1:2026'));
    await userEvent.click(screen.getByTestId('media-tree-node-m:s1:2026-11'));
    await waitFor(() => expect(seen.some((s) => s.includes('uploaded_from=2026-11-01') && s.includes('uploaded_to=2026-11-30'))).toBe(true));
    await userEvent.click(screen.getByTestId('media-tree-all'));
    await waitFor(() => expect(seen.some((s) => !s.includes('site_id') && !s.includes('uploaded_from'))).toBe(true));
  });
  it('stays hidden when the screen switch of Settings > Screens is off (batch 1c)', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ sections: { ...UI_FEATURES_SEED, tree: { ...UI_TREE_SEED, media: false } }, version: 0 })));
    page();
    await screen.findByTestId('media-card-a1');
    await waitFor(() => expect(screen.queryByTestId('media-tree')).toBeNull());
  });
  it('stays hidden in the map mode', async () => {
    await signIn('pm'); page(undefined, '/library/media?layout=map');
    await screen.findByTestId('media-by-map');
    expect(screen.queryByTestId('media-tree')).toBeNull();
  });
});
