import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useRecordColumnLocks, useRecordLocksSetting, useSetRecordColumnLock, useSetRecordLocks } from '@/api/recordLocks';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

interface Draft { enabled: boolean; excluded_kinds: string[] }

/**
 * Settings, Registers (migration 1116, contract 0.15.1116): locks on records of the catalogue kinds. A switch, off by default (nothing is refused while it is off), and the
 * kinds left out. System Admin only; saving needs a reason and step-up. Register records and warehouse items keep their own locks.
 */
export function RecordLocksSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRecordLocksSetting(), set = useSetRecordLocks();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="record-locks-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, excluded_kinds: cur.excluded_kinds };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const toggle = (kind: string, on: boolean) => setDraft({ ...d, excluded_kinds: on ? d.excluded_kinds.filter((x) => x !== kind) : [...d.excluded_kinds.filter((x) => x !== kind), kind] });
  return (
    <section className="card space-y-3 p-4" data-testid="page-record-locks">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('recordLocks.title')}
        onSave={(reason) => new Promise<boolean>((res) => {
          set.mutate({ version: cur.version, reason, enabled: d.enabled, excluded_kinds: d.excluded_kinds }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) });
        })} />
      <h2 className="font-bold">{t('recordLocks.title')}</h2>
      <p className="text-sm text-mute">{t('recordLocks.note')}</p>
      <p className="mono text-xs text-mute" data-testid="record-locks-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="record-locks-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('recordLocks.enabled')}</label>
      <fieldset className="space-y-1" data-testid="record-locks-kinds"><legend className="text-sm font-semibold">{t('recordLocks.kinds')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {cur.kinds.map((k) => (
            <label key={k} className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`record-locks-kind-${k}`} checked={!d.excluded_kinds.includes(k)} onChange={(e) => toggle(k, e.target.checked)} />{t(`recordLocks.kind_${k}`, { defaultValue: k })}</label>
          ))}
        </div>
      </fieldset>
      <button className="btn btn-accent" data-testid="record-locks-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="record-locks-dialog" title={t('recordLocks.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d.enabled, excluded_kinds: d.excluded_kinds }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('recordLocks.confirm_note')}</p>
        </FormDialog>
      )}
      <ColumnLocks kinds={cur.kinds} />
    </section>
  );
}

/** Column locks (migration 1117, contract 0.15.1117): lock one column of a kind for every record of it. Same switch, same reason and step-up. */
function ColumnLocks({ kinds }: { kinds: string[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRecordColumnLocks(), set = useSetRecordColumnLock();
  const [add, setAdd] = useState<{ kind: string; column: string } | null>(null);
  const [unlock, setUnlock] = useState<{ kind: string; column: string } | null>(null);
  if (!q.data) return null;
  const cols = q.data.columns;
  const done = (close: () => void) => ({ onSuccess: () => { toast(t('settings.audited')); close(); } });
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="record-column-locks">
      <h3 className="text-sm font-semibold">{t('recordLocks.columns_title')}</h3>
      <p className="text-sm text-mute">{t('recordLocks.columns_note')}</p>
      {q.data.locks.length === 0 ? <p className="text-sm text-mute" data-testid="record-column-locks-none">{t('recordLocks.columns_none')}</p> : (
        <ul className="space-y-1">
          {q.data.locks.map((l) => (
            <li key={`${l.kind}:${l.column}`} className="flex items-center gap-2 text-sm" data-testid={`record-column-lock-${l.kind}-${l.column}`}>
              <span className="chip">{t(`recordLocks.kind_${l.kind}`, { defaultValue: l.kind })}</span><span className="mono">{l.column}</span><span className="text-mute" title={l.reason}>{l.reason}</span>
              <Tip text={t('recordLocks.column_unlock')}>
                <button className="btn" aria-label={t('recordLocks.column_unlock')} data-testid={`record-column-unlock-${l.kind}-${l.column}`} onClick={() => setUnlock({ kind: l.kind, column: l.column })}>{t('recordLocks.unlock')}</button>
              </Tip>
            </li>
          ))}
        </ul>
      )}
      <button className="btn" data-testid="record-column-add" onClick={() => setAdd({ kind: kinds[0] ?? '', column: '' })}>{t('recordLocks.column_add')}</button>
      {add && (
        <FormDialog open onClose={() => setAdd(null)} testid="record-column-dialog" title={t('recordLocks.column_lock_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => { if (add.column) set.mutate({ ...add, locked: true, reason }, done(() => setAdd(null))); }}>
          <p className="text-sm text-mute">{t('recordLocks.column_lock_note')}</p>
          <label className="block text-sm">{t('recordLocks.column_kind')}
            <select className="input" data-testid="record-column-kind" value={add.kind} onChange={(e) => setAdd({ kind: e.target.value, column: '' })}>
              {kinds.map((k) => <option key={k} value={k}>{t(`recordLocks.kind_${k}`, { defaultValue: k })}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t('recordLocks.column_name')}
            <select className="input" data-testid="record-column-name" value={add.column} onChange={(e) => setAdd({ ...add, column: e.target.value })}>
              <option value="">{t('recordLocks.column_pick')}</option>
              {(cols[add.kind] ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </FormDialog>
      )}
      {unlock && (
        <FormDialog open onClose={() => setUnlock(null)} testid="record-column-unlock-dialog" title={t('recordLocks.column_unlock_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ ...unlock, locked: false, reason }, done(() => setUnlock(null)))}>
          <p className="text-sm text-mute">{t('recordLocks.column_lock_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}
