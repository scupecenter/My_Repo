// MSW handlers of the photo fields (decision 32, 0473): the Daily Plan and Status Update photo slots. The document types behind
// them are off in these mocks, so the field hides; the answer is the shape of `ScreenPhotos` with no slots.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';

const B = API_BASE;
const empty = { enabled: false, can_upload: false, items: [] };

export const photoSlotHandlers = [
  http.get(`${B}/photo-slots/daily-plan`, () => HttpResponse.json(empty)),
  http.get(`${B}/photo-slots/status-update`, () => HttpResponse.json(empty)),
];
