import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useProjectRecordDefault, useProjectRecordDefaultOps, useRecordTemplateOps, useRecordTemplates } from '@/api/recordTemplates';
import { useUiFeatures } from '@/api/uiFeatures';
import { useRegisterRecords } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { copyableData, recordName } from '@/lib/recordTemplate';
import { useToast } from './Toast';

/**
 * Item 8, on the record form. A new record: "Start from" a saved template of yours or a previous record of the register; it fills plain values (text, number, list,
 * yes/no) and the record type, nothing else, and nothing is saved until the person submits, so every right and rule of the normal create still applies. An existing
 * record: "Save as template" keeps those values under a name for this register. Templates are personal.
 *
 * Migration 10031 (M5-3): one of my templates can be the default for the register (the default is marked in the list and fills a new form on its own, unless the
 * feature is switched off in Settings > Screens > Interface). An explicit choice always wins over the default, and the default never overwrites what I already
 * typed: the fill only touches fields that are still empty. A System Admin can also set the program-level default of the register from one of their templates.
 */
export function RecordTemplateBar({ def, record, onApply, onApplyDefault }: { def: RegisterDefinition; record: RegisterRecord | null; onApply: (data: Record<string, unknown>, recordType: string | null) => void; onApplyDefault?: (data: Record<string, unknown>, recordType: string | null) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const key = def.register_key;
  const isNew = !record;
  const tpls = useRecordTemplates(key, isNew);
  const prev = useRegisterRecords(key, { q: '', region_id: '', state: '', record_type: '' }, isNew);
  const ops = useRecordTemplateOps(key);
  const proj = useProjectRecordDefault(key, isNew);
  const projOps = useProjectRecordDefaultOps(key);
  const features = useUiFeatures();
  const me = useMe(true).data;
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [selected, setSelected] = useState('');
  const [projMode, setProjMode] = useState<'set' | 'clear' | null>(null);
  const [projReason, setProjReason] = useState('');
  const explicitChosen = useRef(false);
  const autoFilled = useRef(false);
  const defaultsOn = features.field_defaults?.enabled !== false;
  const myDefault = tpls.data?.find((x) => x.is_default);
  const selectedTpl = tpls.data?.find((x) => `t:${x.id}` === selected);
  useEffect(() => {
    if (!isNew || !defaultsOn || autoFilled.current || explicitChosen.current || !onApplyDefault) return;
    if (tpls.data === undefined || proj.data === undefined) return;
    autoFilled.current = true;
    if (myDefault) onApplyDefault(myDefault.data, myDefault.record_type);
    else if (proj.data) onApplyDefault(proj.data.data, proj.data.record_type);
  }, [isNew, defaultsOn, tpls.data, proj.data, myDefault, onApplyDefault]);
  if (isNew) {
    const recs = (prev.data?.pages.flatMap((p) => p.items) ?? []).slice(0, 20);
    if (!tpls.data?.length && !recs.length) return null;
    return (
      <div className="space-y-2 text-sm" data-testid="start-from">
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-mute">{t('recTpl.start_from')}</span>
          <select className="input w-auto py-1" value={selected} data-testid="start-from-select" aria-label={t('recTpl.start_from')}
            onChange={(e) => {
              const v = e.target.value; if (!v) return;
              setSelected(v);
              explicitChosen.current = true;
              const tp = tpls.data?.find((x) => `t:${x.id}` === v);
              if (tp) { onApply(tp.data, tp.record_type); return; }
              const r = recs.find((x) => `r:${x.id}` === v);
              if (r) onApply(copyableData(def, r.data), r.record_type ?? null);
            }}>
            <option value="">—</option>
            {!!tpls.data?.length && <optgroup label={t('recTpl.mine')}>{tpls.data.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}{x.is_default ? ` — ${t('recTpl.my_default')}` : ''}</option>)}</optgroup>}
            {!!recs.length && <optgroup label={t('recTpl.previous')}>{recs.map((r) => <option key={r.id} value={`r:${r.id}`}>{recordName(def, r)}</option>)}</optgroup>}
          </select>
        </label>
        {!!tpls.data?.length && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-default">
            <span className="text-mute">{t('recTpl.my_default')}: {myDefault ? myDefault.name : t('recTpl.no_default')}</span>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-set-default" disabled={!selectedTpl || selectedTpl.is_default || ops.setDefault.isPending}
              onClick={() => selectedTpl && ops.setDefault.mutate(selectedTpl.id, { onSuccess: () => toast(t('recTpl.default_set'), 'ok'), onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.set_default')}</button>
            {myDefault && <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-clear-default" disabled={ops.clearDefault.isPending}
              onClick={() => ops.clearDefault.mutate(undefined, { onSuccess: () => toast(t('recTpl.default_cleared'), 'ok'), onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.clear_default')}</button>}
          </p>
        )}
        {me?.is_system_admin && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-project-default">
            <span className="text-mute">{t('recTpl.project_default')}: {proj.data ? t('recTpl.project_default_set') : t('recTpl.project_default_none')}</span>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-set-project-default" disabled={!selectedTpl || projOps.set.isPending}
              onClick={() => setProjMode('set')}>{t('recTpl.set_project_default')}</button>
            {proj.data && <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-clear-project-default" disabled={projOps.clear.isPending}
              onClick={() => setProjMode('clear')}>{t('recTpl.clear_project_default')}</button>}
          </p>
        )}
        {projMode && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-project-default-reason">
            <input className="input w-64 py-1 text-xs" value={projReason} placeholder={t('recTpl.default_reason')} aria-label={t('recTpl.default_reason')} data-testid="record-project-default-reason-input"
              onChange={(e) => setProjReason(e.target.value)} />
            <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="record-project-default-confirm" disabled={projReason.trim().length < 3 || (projMode === 'set' && !selectedTpl)}
              onClick={() => {
                if (projMode === 'set' && selectedTpl) projOps.set.mutate({ record_type: selectedTpl.record_type, data: selectedTpl.data, reason: projReason.trim() }, { onSuccess: () => { setProjMode(null); setProjReason(''); toast(t('recTpl.project_default_saved'), 'ok'); }, onError: () => toast(t('common.error'), 'err') });
                else projOps.clear.mutate(projReason.trim(), { onSuccess: () => { setProjMode(null); setProjReason(''); toast(t('recTpl.project_default_cleared'), 'ok'); }, onError: () => toast(t('common.error'), 'err') });
              }}>{t('common.save')}</button>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => { setProjMode(null); setProjReason(''); }}>{t('common.cancel')}</button>
          </p>
        )}
      </div>
    );
  }
  const save = () => {
    const n = name.trim();
    if (!n) return;
    ops.save.mutate({ register_key: key, name: n, record_type: record.record_type ?? null, data: copyableData(def, record.data) }, {
      onSuccess: () => { setName(''); setNaming(false); toast(t('recTpl.saved'), 'ok'); },
      onError: (e) => toast(e.status === 409 ? t('recTpl.exists') : t('common.error'), 'err'),
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="save-template">
      {!naming ? <button type="button" className="btn px-2 py-1 text-xs" data-testid="save-template-open" onClick={() => setNaming(true)}>{t('recTpl.save_as')}</button> : (
        <>
          <input className="input w-48 py-1 text-xs" maxLength={60} value={name} placeholder={t('recTpl.name')} aria-label={t('recTpl.name')} data-testid="save-template-name"
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="save-template-go" disabled={!name.trim() || ops.save.isPending} onClick={save}>{t('recTpl.save')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" onClick={() => { setNaming(false); setName(''); }}>{t('common.cancel')}</button>
        </>
      )}
    </div>
  );
}
