import { Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntityLocks, useRecordLock, useRequestUnlock, useSetEntityColumnLock, useSetEntityLock, useSetRecordLock, type EntityColumnKind, type EntityLockKind, type RecordLock, type RecordLockKind } from '@/api/entityLocks';
import { useMe } from '@/api/hooks';
import { hasGrant, isAdmin } from '@/lib/perm';
import { FormDialog, errText } from './FormDialog';

/** Lock or unlock one target (an item, a movement, a plan or a row). Reason and step-up as the register locks; the database decides the right. */
export function EntityLockButton({ kind, id, testid }: { kind: EntityLockKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const locks = useEntityLocks(kind);
  const set = useSetEntityLock(kind);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const locked = (locks.data?.records ?? []).some((l) => l.target_id === id);
  return (
    <>
      {locked && <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`}>{t('entity_locks.locked_badge')}</span>}
      <button className="btn" data-testid={testid} onClick={() => { setErr(null); setOpen(true); }}>{locked ? <Unlock size={14} /> : <Lock size={14} />}{' '}{t(locked ? 'entity_locks.unlock' : 'entity_locks.lock')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(locked ? 'entity_locks.unlock_title' : 'entity_locks.lock_title')}
          onSubmit={(reason) => set.mutate({ id, locked: !locked, reason }, { onSuccess: () => setOpen(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t(locked ? 'entity_locks.unlock_note' : 'entity_locks.lock_note')}</p>
        </FormDialog>
      )}
    </>
  );
}

/** The column locks of one kind: the open ones with Unlock, and a picker to lock one more. Every column listed is shared by all regions. */
export function EntityColumnLocks({ kind, options, testid }: { kind: EntityColumnKind; options: { code: string; label: string }[]; testid: string }) {
  const { t } = useTranslation();
  const locks = useEntityLocks(kind);
  const set = useSetEntityColumnLock(kind);
  const [pick, setPick] = useState('');
  const [dlg, setDlg] = useState<{ field: string; locked: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const open = (locks.data?.columns ?? []).filter((c) => c.kind === kind);
  const label = (code: string) => options.find((o) => o.code === code)?.label ?? code;
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('entity_locks.columns_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('entity_locks.columns_title')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input max-w-64" aria-label={t('entity_locks.column_select')} data-testid={`${testid}-select`} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t('entity_locks.column_select')}</option>
          {options.filter((o) => !open.some((c) => c.field === o.code)).map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
        </select>
        <button className="btn" data-testid={`${testid}-lock`} disabled={!pick} onClick={() => { setErr(null); setDlg({ field: pick, locked: true }); }}><Lock size={14} /> {t('entity_locks.lock_column')}</button>
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {open.map((c) => (
          <li key={c.id} data-testid={`${testid}-open-${c.field}`} className="flex items-center gap-2">
            <span className="chip bg-lockBg text-lockInk">{label(c.field)}</span><span className="text-mute">{c.reason}</span>
            <button className="btn ms-auto" onClick={() => { setErr(null); setDlg({ field: c.field, locked: false }); }}><Unlock size={14} /> {t('entity_locks.unlock')}</button>
          </li>
        ))}
        {!open.length && <li className="text-mute">{t('entity_locks.none')}</li>}
      </ul>
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(dlg.locked ? 'entity_locks.lock_column' : 'entity_locks.unlock_column')}
          onSubmit={(reason) => set.mutate({ field: dlg.field, locked: dlg.locked, reason }, { onSuccess: () => { setDlg(null); setPick(''); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{label(dlg.field)}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** Migration 10200: the badge of one open record lock (م-16). Visible to everyone: a lock must be seen. */
export function RecordLockBadge({ lock, testid }: { lock: RecordLock; testid: string }) {
  const { t } = useTranslation();
  return (
    <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={testid}
      title={t('record_locks.badge_title', { by: lock.locked_by ?? '', at: lock.locked_at.slice(0, 10), reason: lock.reason })}>
      <Lock size={12} aria-hidden /> {t('entity_locks.locked_badge')}
    </span>
  );
}

/**
 * Migration 10200: lock or unlock one record (site, company, task, snag, document) or one PMO object (project, baseline, gate, benefit,
 * contract, risk). The button shows for a System Admin or anyone holding an administer grant; the database decides the exact scope-admin
 * right and answers 403 otherwise. A locked record also offers the break-glass: ask a System Admin to unlock it. The badge shows for everyone.
 */
export function RecordLockButton({ kind, id, testid }: { kind: RecordLockKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const lock = useRecordLock(kind, id);
  const set = useSetRecordLock(kind);
  const req = useRequestUnlock();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const locked = lock.data ?? null;
  const mayManage = isAdmin(me) || hasGrant(me, 'administer');
  if (!mayManage) return locked ? <RecordLockBadge lock={locked} testid={`${testid}-badge`} /> : null;
  return (
    <>
      {locked && <RecordLockBadge lock={locked} testid={`${testid}-badge`} />}
      <button className="btn" data-testid={testid} onClick={() => { setErr(null); setOpen(true); }}>{locked ? <Unlock size={14} /> : <Lock size={14} />}{' '}{t(locked ? 'entity_locks.unlock' : 'entity_locks.lock')}</button>
      {locked && !isAdmin(me) && <button className="btn" data-testid={`${testid}-request`} onClick={() => { setErr(null); setAsk(true); }}>{t('record_locks.request_unlock')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(locked ? 'entity_locks.unlock_title' : 'entity_locks.lock_title')}
          onSubmit={(reason) => set.mutate({ id, locked: !locked, reason }, {
            onSuccess: () => setOpen(false),
            onError: (e) => { if (locked && e.status === 403) { setOpen(false); setAsk(true); } else setErr(errText(e, t)); },
          })}>
          <p className="text-sm text-mute">{t(locked ? 'entity_locks.unlock_note' : 'entity_locks.lock_note')}</p>
        </FormDialog>
      )}
      {ask && locked && (
        <FormDialog open onClose={() => setAsk(false)} testid={`${testid}-request-dialog`} busy={req.isPending} error={err} title={t('record_locks.request_title')}
          onSubmit={(reason) => req.mutate({ kind, id, reason }, { onSuccess: () => setAsk(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t('record_locks.request_note')}</p>
        </FormDialog>
      )}
    </>
  );
}

/** Migration 10200: the lock banner of an edit that opens on a locked record (م-8). The save re-checks; on a 403 the edit keeps its draft. */
export function RecordLockBanner({ kind, id, testid }: { kind: RecordLockKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const lock = useRecordLock(kind, id);
  const l = lock.data;
  if (!l) return null;
  return (
    <div className="rounded-md bg-lockBg p-3 text-sm text-lockInk" data-testid={testid} role="alert">
      {t('record_locks.banner', { by: l.locked_by ?? '', at: l.locked_at.slice(0, 10), reason: l.reason })}
    </div>
  );
}

/** P4-5 (migration 10200): the lock indicator on a PMO board — the portfolio board and the project board read it for their project and baseline rows. */
export function PmoLockBadge({ kind, id, testid }: { kind: RecordLockKind; id: string; testid: string }) {
  const lock = useRecordLock(kind, id);
  if (!lock.data) return null;
  return <RecordLockBadge lock={lock.data} testid={testid} />;
}
