import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRecordTemplateOps, useRecordTemplates } from '@/api/recordTemplates';
import { useRegisterRecords } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { copyableData, recordName } from '@/lib/recordTemplate';
import { useToast } from './Toast';

/**
 * Item 8, on the record form. A new record: "Start from" a saved template (yours, a shared one of the team, or a previous record of the register);
 * it fills plain values (text, number, list, yes/no) and the record type, nothing else, and nothing is saved until the person submits, so every
 * right and rule of the normal create still applies. The default template of the register (FT-19, named by a System Admin) fills the new record
 * on its own. An existing record: "Save as template" keeps those values under a name for this register, shared with the team when asked.
 */
export function RecordTemplateBar({ def, record, onApply }: { def: RegisterDefinition; record: RegisterRecord | null; onApply: (data: Record<string, unknown>, recordType: string | null) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const key = def.register_key;
  const isNew = !record;
  const tpls = useRecordTemplates(key, isNew);
  const prev = useRegisterRecords(key, { q: '', region_id: '', state: '', record_type: '' }, isNew);
  const ops = useRecordTemplateOps(key);
  const me = useMe(isNew).data;
  const admin = !!me?.is_system_admin;
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [shared, setShared] = useState(false);
  const appliedDefault = useRef(false);
  // FT-19: a new record starts from the default template of its register, once per form.
  useEffect(() => {
    if (!isNew || appliedDefault.current) return;
    const d = tpls.data?.find((x) => x.is_default);
    if (d) { appliedDefault.current = true; onApply(d.data, d.record_type); }
  }, [isNew, tpls.data, onApply]);
  if (isNew) {
    const recs = (prev.data?.pages.flatMap((p) => p.items) ?? []).slice(0, 20);
    const all = tpls.data ?? [];
    const mine = all.filter((x) => !x.shared);
    const sharedTpls = all.filter((x) => x.shared);
    const own = all.filter((x) => me && x.owner_id === me.user.id);
    if (!all.length && !recs.length) return null;
    return (
      <div className="space-y-1 text-sm">
        <label className="flex flex-wrap items-center gap-2" data-testid="start-from">
          <span className="text-mute">{t('recTpl.start_from')}</span>
          <select className="input w-auto py-1" value="" data-testid="start-from-select" aria-label={t('recTpl.start_from')}
            onChange={(e) => {
              const v = e.target.value; if (!v) return;
              const tp = all.find((x) => `t:${x.id}` === v);
              if (tp) { onApply(tp.data, tp.record_type); return; }
              const r = recs.find((x) => `r:${x.id}` === v);
              if (r) onApply(copyableData(def, r.data), r.record_type ?? null);
            }}>
            <option value="">—</option>
            {!!mine.length && <optgroup label={t('recTpl.mine')}>{mine.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}{x.is_default ? ' ★' : ''}</option>)}</optgroup>}
            {!!sharedTpls.length && <optgroup label={t('recTpl.shared')}>{sharedTpls.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}{x.is_default ? ' ★' : ''}{x.owner_name ? ` (${x.owner_name})` : ''}</option>)}</optgroup>}
            {!!recs.length && <optgroup label={t('recTpl.previous')}>{recs.map((r) => <option key={r.id} value={`r:${r.id}`}>{recordName(def, r)}</option>)}</optgroup>}
          </select>
        </label>
        {!!own.length && (
          <div className="space-y-1" data-testid="my-templates">
            {own.map((x) => (
              <div key={x.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span>{x.name}{x.is_default ? ` (${t('recTpl.is_default')})` : ''}{x.shared ? ` (${t('recTpl.shared')})` : ''}</span>
                <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`tpl-share-${x.id}`} disabled={ops.share.isPending}
                  onClick={() => ops.share.mutate({ id: x.id, shared: !x.shared })}>{x.shared ? t('recTpl.unshare') : t('recTpl.share')}</button>
                {admin && !x.is_default && x.shared && (
                  <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`tpl-default-${x.id}`} disabled={ops.setDefault.isPending}
                    onClick={() => ops.setDefault.mutate(x.id)}>{t('recTpl.make_default')}</button>
                )}
                <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`tpl-hide-${x.id}`} disabled={ops.archive.isPending}
                  onClick={() => ops.archive.mutate(x.id)}>{t('recTpl.hide')}</button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  const save = () => {
    const n = name.trim();
    if (!n) return;
    ops.save.mutate({ register_key: key, name: n, record_type: record.record_type ?? null, data: copyableData(def, record.data), shared }, {
      onSuccess: () => { setName(''); setNaming(false); setShared(false); toast(t('recTpl.saved'), 'ok'); },
      onError: (e) => toast(e.status === 409 ? t('recTpl.exists') : t('common.error'), 'err'),
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="save-template">
      {!naming ? <button type="button" className="btn px-2 py-1 text-xs" data-testid="save-template-open" onClick={() => setNaming(true)}>{t('recTpl.save_as')}</button> : (
        <>
          <input className="input w-48 py-1 text-xs" maxLength={60} value={name} placeholder={t('recTpl.name')} aria-label={t('recTpl.name')} data-testid="save-template-name"
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />{t('recTpl.shared_with_team')}</label>
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="save-template-go" disabled={!name.trim() || ops.save.isPending} onClick={save}>{t('recTpl.save')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" onClick={() => { setNaming(false); setName(''); setShared(false); }}>{t('common.cancel')}</button>
        </>
      )}
    </div>
  );
}
