import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText } from '@/components/FormDialog';

interface DraftRow {
  id: string; status: string; target_place: string; target_ref: string;
  initiation_card_ref: string; project_ref: string; row_version: number;
  updated_at: string; official: false;
}

/**
 * Saved initiation AI drafts for one domain: the usage surface of the
 * persisted lifecycle (draft -> in_review -> approved/rejected, undo).
 * A draft is never official; a permitted human decides here, and the
 * server re-checks the current permission on every transition.
 */
export function InitiationDraftsPanel({ endpoint, titleAr, titleEn, testid }: {
  endpoint: string; titleAr: string; titleEn: string; testid: string;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const qc = useQueryClient();
  const [cardRef, setCardRef] = useState('');
  const q = useQuery({
    queryKey: [testid, cardRef],
    queryFn: () => api.get<{ items: DraftRow[] }>(endpoint, {
      query: { initiation_card_ref: cardRef || undefined },
    }),
    retry: false,
  });
  const move = useMutation<unknown, ApiError, { id: string; action: string }>({
    mutationFn: ({ id, action }) => api.post(`${endpoint}/${id}/transition`, { body: { action } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: [testid] }),
  });
  const items = q.data?.items ?? [];
  const actions: Record<string, string[]> = {
    draft: ['submit_review', 'reject'],
    in_review: ['approve', 'reject'],
    approved: ['undo'],
    rejected: [], undone: [],
  };
  const label: Record<string, [string, string]> = {
    submit_review: ['إرسال للمراجعة', 'Submit for review'],
    approve: ['اعتماد', 'Approve'], reject: ['رفض', 'Reject'], undo: ['تراجع', 'Undo'],
  };
  return (
    <section className="card space-y-3 p-4" data-testid={testid}>
      <h2 className="font-bold">{ar ? titleAr : titleEn}</h2>
      <p className="text-sm text-mute">{ar
        ? 'مسودات محفوظة فقط، ليست رسمية أبداً؛ يراجعها ويعتمدها إنسان مخول، ولا يرسل الذكاء الاصطناعي ولا يلتزم ولا يفعّل.'
        : 'Saved drafts only, never official; a permitted human reviews and approves. AI never sends, commits or activates.'}</p>
      <label className="block text-sm">{ar ? 'مرجع بطاقة التأسيس' : 'Initiation card reference'}
        <input className="input mt-1 block" data-testid={`${testid}-card`} value={cardRef}
          onChange={(e) => setCardRef(e.target.value)} />
      </label>
      {q.isError ? <p role="alert" className="text-sm text-lateInk">{errText(q.error, t)}</p> : null}
      {move.isError ? <p role="alert" className="text-sm text-lateInk">{errText(move.error, t)}</p> : null}
      {items.length === 0 && !q.isLoading ? (
        <p className="text-sm text-mute" data-testid={`${testid}-empty`}>
          {ar ? 'لا مسودات محفوظة في نطاقك.' : 'No saved drafts in your scope.'}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((d) => (
            <li key={d.id} className="rounded-md border border-line p-3 text-sm" data-testid={`${testid}-row`}>
              <div className="flex flex-wrap items-center gap-2">
                <strong>{d.initiation_card_ref}</strong>
                <span>{d.project_ref}</span>
                <span data-testid={`${testid}-status`}>{d.status}</span>
                <span className="text-mute">{d.target_place}:{d.target_ref}</span>
              </div>
              <div className="mt-2 flex gap-2">
                {(actions[d.status] ?? []).map((a) => (
                  <button key={a} type="button" className="btn" disabled={move.isPending}
                    data-testid={`${testid}-${a}`}
                    onClick={() => move.mutate({ id: d.id, action: a })}>
                    {ar ? label[a]?.[0] : label[a]?.[1]}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
