import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { guard, problem } from './handlers';

/**
 * AI record reader mock (contract 0.15.9586): GET /ai/records/{kind}/{id}. The real server reads the record as the
 * caller behind the `ai` right and the kind's `ai_read.<scope>` scope (9592), with row security and masked fields
 * applied and a hidden record answering 404; the mock answers one synthetic record of the asked kind so the web
 * consumer can be exercised offline. An unknown kind is a 422, as on the server.
 */
const KINDS = ['register-record', 'task', 'document', 'company', 'warehouse-item'] as const;

export const aiHandlers = [
  http.get(`${B}/ai/records/:kind/:id`, ({ params }) => {
    const denied = guard();
    if (denied) return denied;
    const kind = String(params.kind);
    const id = String(params.id);
    if (!(KINDS as readonly string[]).includes(kind)) return problem(422, 'validation_failed', 'Validation failed');
    return HttpResponse.json({
      kind,
      id,
      display: `Mock ${kind}`,
      fields: [
        { code: 'name', value: `Mock ${kind}` },
        { code: 'state', value: 'open' },
      ],
    });
  }),
];
