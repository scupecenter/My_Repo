import { Lock, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgramLockState, useSetProgramLock, useSetViewLock, useViewLocks, type ProgramKind, type ViewKind } from '@/api/structuralLocks';
import { FormDialog, errText } from './FormDialog';

/** The structure-lock badge in a list or view header: the structure is frozen, its records are not. */
export function ViewLockBadge({ kind, viewKey, testid }: { kind: ViewKind; viewKey: string; testid: string }) {
  const { t } = useTranslation();
  const locks = useViewLocks(kind);
  const locked = (locks.data ?? []).find((l) => l.key === viewKey);
  if (!locked) return null;
  const parts = Object.entries(locked.scope).filter(([, v]) => v).map(([k]) => k).join(', ');
  return (
    <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`} title={locked.reason}>
      <Lock size={14} /> {t('structural_locks.view_locked_badge', { parts })}
    </span>
  );
}

/** Lock or unlock the structure of one list or view. Records stay editable while the structure is frozen. */
export function ViewLockButton({ kind, viewKey, testid }: { kind: ViewKind; viewKey: string; testid: string }) {
  const { t } = useTranslation();
  const locks = useViewLocks(kind);
  const set = useSetViewLock(kind, viewKey);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const locked = (locks.data ?? []).some((l) => l.key === viewKey);
  return (
    <>
      <ViewLockBadge kind={kind} viewKey={viewKey} testid={testid} />
      <button className="btn" data-testid={testid} onClick={() => { setErr(null); setOpen(true); }}>{locked ? <Unlock size={14} /> : <Lock size={14} />}{' '}{t(locked ? 'structural_locks.unlock_view' : 'structural_locks.lock_view')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(locked ? 'structural_locks.unlock_view_title' : 'structural_locks.lock_view_title')}
          onSubmit={(reason) => set.mutate({ locked: !locked, reason, scope: { columns: true, order: true, filters: true } }, { onSuccess: () => setOpen(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t('structural_locks.view_lock_note')}</p>
        </FormDialog>
      )}
    </>
  );
}

const COUNTDOWN_SECONDS = 10;

/**
 * Freeze (or lift) a whole program or portfolio. A high-risk action: the dialog counts down before the freeze can be
 * confirmed, and the freeze flows down to the projects, gates and baselines under it while the cascade is on.
 */
export function ProgramLockButton({ kind, id, testid }: { kind: ProgramKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const state = useProgramLockState(kind, id);
  const set = useSetProgramLock(kind, id);
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(COUNTDOWN_SECONDS);
  const [err, setErr] = useState<string | null>(null);
  const locked = state.data?.locked ?? false;
  useEffect(() => {
    if (!open || locked) return;
    setLeft(COUNTDOWN_SECONDS);
    const timer = window.setInterval(() => setLeft((v) => (v <= 1 ? 0 : v - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [open, locked]);
  return (
    <>
      {locked && <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`}><Lock size={14} /> {t('structural_locks.program_frozen_badge')}</span>}
      <button className="btn" data-testid={testid} onClick={() => { setErr(null); setOpen(true); }}>{locked ? <Unlock size={14} /> : <Lock size={14} />}{' '}{t(locked ? 'structural_locks.unfreeze_program' : 'structural_locks.freeze_program')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(locked ? 'structural_locks.unfreeze_program_title' : 'structural_locks.freeze_program_title')}
          onSubmit={(reason) => set.mutate({ locked: !locked, reason }, { onSuccess: () => setOpen(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t(locked ? 'structural_locks.unfreeze_note' : 'structural_locks.freeze_note')}</p>
          {!locked && left > 0 && <p className="mt-2 text-sm" data-testid={`${testid}-countdown`}>{t('structural_locks.countdown', { seconds: left })}</p>}
          {!locked && left === 0 && <p className="mt-2 text-sm" data-testid={`${testid}-countdown-done`}>{t('structural_locks.countdown_done')}</p>}
        </FormDialog>
      )}
    </>
  );
}
