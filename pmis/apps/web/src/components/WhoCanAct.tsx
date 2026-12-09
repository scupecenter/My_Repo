import { Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useLevelResolve, type LevelResolveKind } from '@/api/levels';
import { isAdmin } from '@/lib/perm';

/** One level: the rule that decides, where the deciding cell comes from, and the people who may act. */
function LevelAnswer({ kind, refId, level }: { kind: LevelResolveKind; refId: string; level: 'L1' | 'L2' }) {
  const { t } = useTranslation();
  const q = useLevelResolve(kind, refId, level, true);
  const d = q.data;
  return (
    <div className="space-y-1" data-testid={`who-can-act-${level}`}>
      <div className="font-semibold">{t(level === 'L1' ? 'levelsOv.entry' : 'levelsOv.approve')}</div>
      {q.isError && <p className="text-mute" data-testid={`who-can-act-error-${level}`}>{t('whoCanAct.failed')}</p>}
      {!d && !q.isError && <p className="text-mute">{t('common.loading')}</p>}
      {d && (
        <>
          <p className="text-xs text-mute" data-testid={`who-can-act-rule-${level}`}>
            {d.rule ? `${t(`levelsOv.${d.rule}`)} · ` : ''}{t(`whoCanAct.source_${d.source}`)}{d.task_specific ? ` · ${t('whoCanAct.task_specific')}` : ''}
          </p>
          {d.people.length === 0
            ? <p className="text-mute" data-testid={`who-can-act-nobody-${level}`}>{t('whoCanAct.nobody')}</p>
            : (
              <ul className="flex flex-wrap gap-1" data-testid={`who-can-act-people-${level}`}>
                {d.people.map((p) => <li key={p.user_id} className="chip bg-card2" data-testid={`who-can-act-person-${p.user_id}`}>{p.name ?? p.email ?? p.user_id}</li>)}
              </ul>
            )}
          {d.excluded_user_ids.length > 0 && level === 'L2' && <p className="text-xs text-mute" data-testid="who-can-act-excluded">{t('whoCanAct.excluded', { n: d.excluded_user_ids.length })}</p>}
        </>
      )}
    </div>
  );
}

/**
 * "Who can act on this" (FR-7 phases 2 and 3, contract 0.15.9520). Read only and shown to System Admins only (the API answers 403 to anybody else): a closed panel
 * that asks the server when it is opened, for the task, register record or snag it sits on. It does not change who may approve.
 */
export function WhoCanAct({ kind, refId }: { kind: LevelResolveKind; refId: string }) {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const [open, setOpen] = useState(false);
  if (!isAdmin(me)) return null;
  return (
    <section aria-label={t('whoCanAct.title')} className="text-sm" data-testid={`who-can-act-${kind}`}>
      <button type="button" className="btn px-2 py-1 text-xs" aria-expanded={open} data-testid="who-can-act-toggle" onClick={() => setOpen((v) => !v)}>
        <Users size={12} aria-hidden />{t('whoCanAct.title')}
      </button>
      {open && (
        <div className="mt-2 space-y-3 rounded-md border border-line p-3" data-testid="who-can-act-body">
          <LevelAnswer kind={kind} refId={refId} level="L1" />
          <LevelAnswer kind={kind} refId={refId} level="L2" />
        </div>
      )}
    </section>
  );
}
