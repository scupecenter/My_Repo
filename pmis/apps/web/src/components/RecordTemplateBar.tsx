import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRecordTemplateOps, useRecordTemplates, useSharedTemplateOps, useSharedTemplates, type SharedRecordTemplate } from '@/api/recordTemplates';
import { useUiFeaturesSetting } from '@/api/uiFeatures';
import { useRegisterRecords } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { canEditDisplayDefaults } from './TableStandard';
import { copyableData, recordName } from '@/lib/recordTemplate';
import { useToast } from './Toast';

/**
 * Item 8, on the record form. A new record: "Start from" a saved template of yours or a previous record of the register; it fills plain values (text, number, list,
 * yes/no) and the record type, nothing else, and nothing is saved until the person submits, so every right and rule of the normal create still applies. An existing
 * record: "Save as template" keeps those values under a name for this register. Templates are personal.
 */
export function RecordTemplateBar({ def, record, onApply }: { def: RegisterDefinition; record: RegisterRecord | null; onApply: (data: Record<string, unknown>, recordType: string | null) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const key = def.register_key;
  const isNew = !record;
  const tpls = useRecordTemplates(key, isNew);
  const prev = useRegisterRecords(key, { q: '', region_id: '', state: '', record_type: '' }, isNew);
  const ops = useRecordTemplateOps(key);
  const shared = useSharedTemplates(key);
  const sharedOps = useSharedTemplateOps(key);
  const me = useMe(true).data;
  const sharedOn = useUiFeaturesSetting().data?.sections?.shared_templates?.enabled === true;
  const admin = sharedOn && canEditDisplayDefaults(me);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<SharedRecordTemplate | null>(null);
  const [sharing, setSharing] = useState(false);
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  if (isNew) {
    const recs = (prev.data?.pages.flatMap((p) => p.items) ?? []).slice(0, 20);
    if (!tpls.data?.length && !shared.data?.length && !recs.length) return null;
    return (
      <span className="flex flex-wrap items-center gap-2">
      <label className="flex flex-wrap items-center gap-2 text-sm" data-testid="start-from">
        <span className="text-mute">{t('recTpl.start_from')}</span>
        <select className="input w-auto py-1" value="" data-testid="start-from-select" aria-label={t('recTpl.start_from')}
          onChange={(e) => {
            const v = e.target.value; if (!v) return;
            const tp = tpls.data?.find((x) => `t:${x.id}` === v) ?? shared.data?.find((x) => `s:${x.id}` === v);
            if (tp) { onApply(tp.data, tp.record_type); setPicked(v.startsWith('s:') ? (shared.data?.find((x) => `s:${x.id}` === v) ?? null) : null); return; }
            const r = recs.find((x) => `r:${x.id}` === v);
            if (r) onApply(copyableData(def, r.data), r.record_type ?? null);
          }}>
          <option value="">—</option>
          {!!shared.data?.length && <optgroup label={t('recTpl.shared')} data-testid="start-from-shared">{shared.data.map((x) => <option key={x.id} value={`s:${x.id}`}>{x.name}</option>)}</optgroup>}
          {!!tpls.data?.length && <optgroup label={t('recTpl.mine')}>{tpls.data.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}</option>)}</optgroup>}
          {!!recs.length && <optgroup label={t('recTpl.previous')}>{recs.map((r) => <option key={r.id} value={`r:${r.id}`}>{recordName(def, r)}</option>)}</optgroup>}
        </select>
      </label>
        {picked && (
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="copy-to-mine" title={t('recTpl.copy_to_mine_hint')} disabled={ops.save.isPending}
            onClick={() => ops.save.mutate({ register_key: key, name: picked.name, record_type: picked.record_type ?? null, data: picked.data }, {
              onSuccess: () => { setPicked(null); toast(t('recTpl.copied'), 'ok'); },
              onError: (e) => toast(e.status === 409 ? t('recTpl.exists') : t('common.error'), 'err') })}>{t('recTpl.copy_to_mine')}</button>
        )}
      </span>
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
  const saveShared = () => {
    const n = name.trim(), r = reason.trim();
    if (!n || r.length < 3) return;
    sharedOps.save.mutate({ register_key: key, name: n, record_type: record.record_type ?? null, data: copyableData(def, record.data), reason: r }, {
      onSuccess: () => { setName(''); setReason(''); setSharing(false); toast(t('recTpl.shared_saved'), 'ok'); },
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
      {admin && (!sharing ? <button type="button" className="btn px-2 py-1 text-xs" data-testid="share-template-open" title={t('recTpl.share_hint')} onClick={() => setSharing(true)}>{t('recTpl.share_as')}</button> : (
        <>
          <input className="input w-44 py-1 text-xs" maxLength={60} value={name} placeholder={t('recTpl.name')} aria-label={t('recTpl.name')} data-testid="share-template-name" onChange={(e) => setName(e.target.value)} />
          <input className="input w-44 py-1 text-xs" maxLength={500} value={reason} placeholder={t('recTpl.reason')} aria-label={t('recTpl.reason')} data-testid="share-template-reason" onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="share-template-go" disabled={!name.trim() || reason.trim().length < 3 || sharedOps.save.isPending} onClick={saveShared}>{t('recTpl.share_save')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" onClick={() => { setSharing(false); setName(''); setReason(''); }}>{t('common.cancel')}</button>
        </>
      ))}
      {admin && !!shared.data?.length && (
        <span className="flex flex-wrap items-center gap-1" data-testid="shared-list">
          {shared.data.map((x) => (
            <button key={x.id} type="button" className="btn px-2 py-0.5 text-xs" data-testid={`shared-hide-${x.name}`} title={t('recTpl.hide_hint')} disabled={reason.trim().length < 3 || sharedOps.archive.isPending}
              onClick={() => sharedOps.archive.mutate({ id: x.id, reason: reason.trim() }, { onSuccess: () => { setReason(''); toast(t('recTpl.shared_hidden'), 'ok'); }, onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.hide_shared', { name: x.name })}</button>
          ))}
        </span>
      )}
    </div>
  );
}
