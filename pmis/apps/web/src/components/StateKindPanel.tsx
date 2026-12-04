import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUpdateListValue } from '@/api/lists';
import type { ListCatalogue } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { statesWithoutKind, suggestKind, type StateKind } from '@/lib/stateKind';

/** A list that holds states (its name or code says status, state or stage). Other lists are left alone. */
export const isStateList = (l: Pick<ListCatalogue, 'code' | 'name_en'>): boolean => /status|state|stage/i.test(`${l.code} ${l.name_en}`);

/**
 * WH-25 follow-up: the values of a status list that have no kind yet, each with the kind suggested from its name. Nothing is applied by itself: the admin
 * clicks Apply on a row (a reason is required, as for every list change) and the existing list value writer saves it.
 */
export function StateKindPanel({ list }: { list: ListCatalogue }) {
  const { t } = useTranslation();
  const toast = useToast();
  const upd = useUpdateListValue();
  const [reason, setReason] = useState('');
  if (!isStateList(list)) return null;
  const active = list.values.filter((v) => v.is_active);
  const missing = new Set(statesWithoutKind(active.map((v) => ({ key: v.id, kind: v.kind as StateKind | null | undefined }))));
  const rows = active.filter((v) => missing.has(v.id));
  if (rows.length === 0) return null;
  const ok = reason.trim().length >= 3;
  return (
    <div className="rounded-md border border-line bg-card2 p-3 text-sm" data-testid="state-kind-panel">
      <p className="font-semibold">{t('stateKindPanel.title', { n: rows.length })}</p>
      <p className="text-mute">{t('stateKindPanel.note')}</p>
      <input className="input mt-2 w-full font-normal" data-testid="state-kind-reason" aria-label={t('stateKindPanel.reason')} placeholder={t('stateKindPanel.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <ul className="mt-2 space-y-1">
        {rows.map((v) => {
          const sug = suggestKind(v.label_en);
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-2" data-testid={`state-kind-row-${v.code}`}>
              <span className="font-semibold">{v.label_en}</span>
              {sug ? <span className="text-mute">{t('stateKindPanel.suggest', { kind: t(`stateKind.${sug}`) })}</span> : <span className="text-mute">{t('stateKindPanel.no_suggestion')}</span>}
              {sug && (
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`state-kind-apply-${v.code}`} disabled={!ok || upd.isPending}
                  title={ok ? t('stateKindPanel.apply_hint') : t('stateKindPanel.need_reason')}
                  onClick={() => upd.mutate({ code: list.code, id: v.id, version: v.version, body: { kind: sug, reason: reason.trim() } }, { onSuccess: () => toast(t('stateKindPanel.applied')), onError: (e) => toast(errText(e, t), 'err') })}>
                  {t('stateKindPanel.apply')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
