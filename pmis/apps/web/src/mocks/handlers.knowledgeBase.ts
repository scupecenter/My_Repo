// MSW handlers of the Knowledge Base (N-135): the module is off by default, so the screens that ask for its switch (the menu, the Help button) get "off"
// and an empty list. The real rules live in the database (migrations 2730 to 2732).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';

const B = API_BASE;
export const knowledgeBaseHandlers = [
  http.get(`${B}/settings/knowledge-base`, () => HttpResponse.json(
    { enabled: false, help_button: true, default_enabled: false, default_help_button: true, version: 1, can_edit: false, updated_at: null, updated_by: null }, { headers: { ETag: '"1"' } })),
  http.get(`${B}/knowledge-base/articles`, () => HttpResponse.json({ enabled: false, can_edit: false, categories: [], items: [] })),
];
