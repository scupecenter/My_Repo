import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMyDayPushPrefs, useSaveMyDayPushPrefs, type MyDayPushBoxes } from '@/api/myDayPush';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const BOXES = ['late', 'due_today', 'awaiting_my_approval', 'mentions'] as const;

/**
 * C5-15 (0.15.10562): push notifications specific to the My Day page, in Settings >
 * Notifications. One switch per box, all off by default; a push opens the My Day page.
 * Quiet hours are not duplicated here — they follow the do-not-disturb on this same page.
 */
export function MyDayPushPrefs() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMyDayPushPrefs();
  const save = useSaveMyDayPushPrefs();
  const [draft, setDraft] = useState<Partial<MyDayPushBoxes> | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="mdp-loading" />;
  const boxes: MyDayPushBoxes = { ...q.data.boxes, ...(draft ?? {}) };
  const dirty = draft !== null;
  return (
    <section className="card space-y-3 p-4" data-testid="my-day-push-prefs">
      <div>
        <h2 className="font-bold">{t('np.myday_push_title')}</h2>
        <p className="text-sm text-mute">{t('np.myday_push_note')}</p>
      </div>
      {BOXES.map((b) => (
        <label key={b} className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" data-testid={`mdp-${b}`} checked={boxes[b]} onChange={(e) => setDraft({ ...boxes, [b]: e.target.checked })} />
          {t(`np.myday_push_${b}`)}
        </label>
      ))}
      <p className="text-xs text-mute">{t('np.myday_push_quiet')}</p>
      {dirty && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="mdp-save" disabled={save.isPending}
            onClick={() => save.mutate({ boxes, version: q.data.version }, { onSuccess: () => { toast(t('np.myday_push_saved')); setDraft(null); } })}>
            {t('common.save')}
          </button>
          <button type="button" className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      )}
    </section>
  );
}
