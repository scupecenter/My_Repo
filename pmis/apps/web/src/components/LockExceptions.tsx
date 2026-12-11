import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCopyLockState, useLockExceptionFields, useLockExceptions, useSetLockException, type ExceptionKind } from '@/api/lockExceptions';
import { FormDialog, errText } from './FormDialog';

/** The badge an excepted editor sees on a locked record: which fields they may edit. An empty field list means every field. */
export function ExceptionBadge({ kind, id, testid }: { kind: ExceptionKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const fields = useLockExceptionFields(kind, id);
  const f = fields.data;
  if (!f?.locked || !f.excepted) return null;
  return (
    <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`}>
      <ShieldCheck size={14} /> {f.fields === 'all' ? t('lock_exceptions.excepted_all') : t('lock_exceptions.excepted_fields', { fields: (f.fields as string[]).join(', ') })}
    </span>
  );
}

/**
 * The copy note, shown in every copy dialog of a locked record (contract 0.15.10460): a copy of a locked record is unlocked.
 * No lock row, column lock or exception is ever copied; the original keeps its lock.
 */
export function CopyLockNote({ kind, id, testid }: { kind: ExceptionKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const copy = useCopyLockState(kind, id);
  if (!copy.data?.source_locked) return null;
  return (
    <p className="text-sm text-mute" data-testid={`${testid}-copy-note`}>
      <ShieldOff size={14} /> {t('lock_exceptions.copy_note')}
    </p>
  );
}

/** Manage the exceptions of one locked record, from the lock dialog itself: person or role, the exempted fields, a reason. */
export function LockExceptionManager({ kind, id, testid }: { kind: ExceptionKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const list = useLockExceptions(kind, id);
  const set = useSetLockException(kind, id);
  const [subjectKind, setSubjectKind] = useState<'person' | 'role'>('person');
  const [subjectId, setSubjectId] = useState('');
  const [fields, setFields] = useState('');
  const [dlg, setDlg] = useState<{ locked: boolean; subject_kind: 'person' | 'role'; subject_id: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const open = list.data ?? [];
  const fieldList = fields.split(',').map((f) => f.trim()).filter(Boolean);
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('lock_exceptions.title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('lock_exceptions.title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('lock_exceptions.manager_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input max-w-40" aria-label={t('lock_exceptions.subject_kind')} data-testid={`${testid}-subject-kind`} value={subjectKind} onChange={(e) => setSubjectKind(e.target.value as 'person' | 'role')}>
          <option value="person">{t('lock_exceptions.person')}</option>
          <option value="role">{t('lock_exceptions.role')}</option>
        </select>
        <input className="input max-w-64" aria-label={t('lock_exceptions.subject_id')} data-testid={`${testid}-subject-id`} value={subjectId} onChange={(e) => setSubjectId(e.target.value)} placeholder={t('lock_exceptions.subject_placeholder')} />
        <input className="input max-w-64" aria-label={t('lock_exceptions.fields')} data-testid={`${testid}-fields`} value={fields} onChange={(e) => setFields(e.target.value)} placeholder={t('lock_exceptions.fields_placeholder')} />
        <button className="btn" data-testid={`${testid}-add`} disabled={!subjectId} onClick={() => { setErr(null); setDlg({ locked: true, subject_kind: subjectKind, subject_id: subjectId }); }}>{t('lock_exceptions.add')}</button>
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {open.map((e) => (
          <li key={e.id} data-testid={`${testid}-open-${e.id}`} className="flex items-center gap-2">
            <span className="chip bg-lockBg text-lockInk">{e.subject_kind === 'person' ? t('lock_exceptions.person') : t('lock_exceptions.role')}: {e.subject_name ?? e.subject_id}</span>
            <span className="text-mute">{e.fields.length ? e.fields.join(', ') : t('lock_exceptions.all_fields')}</span>
            <span className="text-mute">{e.reason}</span>
            <button className="btn ms-auto" onClick={() => { setErr(null); setDlg({ locked: false, subject_kind: e.subject_kind, subject_id: e.subject_id }); }}>{t('lock_exceptions.remove')}</button>
          </li>
        ))}
        {!open.length && <li className="text-mute">{t('lock_exceptions.none')}</li>}
      </ul>
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(dlg.locked ? 'lock_exceptions.add_title' : 'lock_exceptions.remove_title')}
          onSubmit={(reason) => set.mutate({ subject_kind: dlg.subject_kind, subject_id: dlg.subject_id, fields: dlg.locked ? fieldList : [], reason, locked: dlg.locked }, { onSuccess: () => { setDlg(null); setSubjectId(''); setFields(''); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('lock_exceptions.never_delete_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
