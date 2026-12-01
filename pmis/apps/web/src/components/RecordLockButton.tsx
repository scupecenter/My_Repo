import { Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordLock, useSetRecordLock } from '@/api/recordLocks';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';

/**
 * FR-6 step 3 (1116): lock or unlock one record of a catalogue kind (site, company, task, snag, document). Shown only to a System Admin while the switch is on (the server
 * answers 403 or 409 otherwise and nothing is shown). Reason and step-up as the register locks; the database decides.
 */
export function RecordLockButton({ kind, id, testid }: { kind: string; id: string; testid: string }) {
  const { t } = useTranslation();
  const q = useRecordLock(kind, id);
  const set = useSetRecordLock(kind, id);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const s = q.data;
  if (!s) return null;
  if (!s.enabled && !s.locked) return null;
  const label = t(s.locked ? 'recordLocks.unlock' : 'recordLocks.lock');
  return (
    <>
      {s.locked && <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`} title={s.reason}>{t('recordLocks.locked_badge')}</span>}
      {s.enabled && (
        <Tip text={label}>
          <button className="btn" aria-label={label} data-testid={testid} onClick={() => { setErr(null); setOpen(true); }}>{s.locked ? <Unlock size={14} /> : <Lock size={14} />}</button>
        </Tip>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(s.locked ? 'recordLocks.unlock_title' : 'recordLocks.lock_title')}
          onSubmit={(reason) => set.mutate({ locked: !s.locked, reason }, { onSuccess: () => setOpen(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t(s.locked ? 'recordLocks.unlock_note' : 'recordLocks.lock_note')}</p>
        </FormDialog>
      )}
    </>
  );
}
