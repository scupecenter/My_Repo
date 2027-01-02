import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { usePortfolioRecordDefault, usePortfolioRecordDefaultOps, useProjectRecordDefault, useProjectRecordDefaultOps, useRecordTemplateOps, useRecordTemplates, useResolvedRecordDefault, type RecordTemplate } from '@/api/recordTemplates';
import { useUiFeatures } from '@/api/uiFeatures';
import { useRegisterRecords } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { copyableData, recordName } from '@/lib/recordTemplate';
import { useToast } from './Toast';
import { Select } from '@/components/ui/Select';

/** Which level of the inheritance chain filled the form (migration 10501, C5-3). */
export interface DefaultFillMeta { source: string; templateId: string | null; name: string | null }

/**
 * Item 8, on the record form. A new record: "Start from" a saved template of yours or a previous record of the register; it fills plain values (text, number, list,
 * yes/no) and the record type, nothing else, and nothing is saved until the person submits, so every right and rule of the normal create still applies. An existing
 * record: "Save as template" keeps those values under a name for this register. Templates are personal.
 *
 * Migration 10031 (M5-3): one of my templates can be the default for the register (the default is marked in the list and fills a new form on its own, unless the
 * feature is switched off in Settings > Screens > Interface). An explicit choice always wins over the default, and the default never overwrites what I already
 * typed: the fill only touches fields that are still empty. A System Admin can also set the program-level default of the register from one of their templates.
 *
 * Migration 10501 (C5-3): a default has a scope — one record type of the register, or the whole register — and the form resolves the chain, most specific first:
 * explicit template > my default for this record type > my register-wide default > the project default > the portfolio default (inherited) > empty. The per-type,
 * suggestion, portfolio and applied-audit behaviours are the field_defaults settings, off by default. Hiding a default suggests an alternative for the same scope
 * (same type first, then most used, then newest) with a one-click "set as default", or says plainly that there is none. The same bar serves the phone layout:
 * every row wraps, so the controls stay reachable on a narrow screen.
 */
export function RecordTemplateBar({ def, record, recordType, onApply, onApplyDefault }: { def: RegisterDefinition; record: RegisterRecord | null; recordType?: string; onApply: (data: Record<string, unknown>, recordType: string | null) => void; onApplyDefault?: (data: Record<string, unknown>, recordType: string | null, meta: DefaultFillMeta) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const key = def.register_key;
  const isNew = !record;
  const tpls = useRecordTemplates(key, isNew);
  const prev = useRegisterRecords(key, { q: '', region_id: '', state: '', record_type: '' }, isNew);
  const ops = useRecordTemplateOps(key);
  const proj = useProjectRecordDefault(key, isNew);
  const projOps = useProjectRecordDefaultOps(key);
  const port = usePortfolioRecordDefault(key, recordType || null, isNew);
  const portOps = usePortfolioRecordDefaultOps(key);
  const features = useUiFeatures();
  const me = useMe(true).data;
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [selected, setSelected] = useState('');
  const [scopeSel, setScopeSel] = useState('');
  const [mode, setMode] = useState<'project-set' | 'project-clear' | 'portfolio-set' | 'portfolio-clear' | null>(null);
  const [reason, setReason] = useState('');
  const [suggestion, setSuggestion] = useState<{ tpl: RecordTemplate | null; scope: string | null } | null>(null);
  const explicitChosen = useRef(false);
  const filledFor = useRef<Set<string>>(new Set());
  const fd = features.field_defaults;
  const defaultsOn = fd?.enabled !== false;
  const perType = fd?.per_record_type === true;
  const suggestOn = fd?.suggest_alternative === true;
  const portfolioOn = fd?.portfolio_inheritance === true;
  const auditApplied = fd?.audit_applied === true;
  const resolved = useResolvedRecordDefault(key, perType ? (recordType || null) : null, isNew && defaultsOn);
  const chain = (resolved.data?.chain ?? []).filter((e) =>
    (e.source !== 'user_type' || perType) && (e.source !== 'portfolio' || portfolioOn));
  const entry = chain[0];
  const myDefaults = (tpls.data ?? []).filter((x) => x.is_default);
  const selectedTpl = tpls.data?.find((x) => `t:${x.id}` === selected);
  const types = def.record_types ?? [];
  const typeLabel = (x: string | null | undefined) => (x ? t(`regTypes.${key}.${x}`, { defaultValue: x.toUpperCase() }) : t('recTpl.whole_register'));
  useEffect(() => { setScopeSel(selectedTpl?.record_type ?? ''); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!isNew || !defaultsOn || explicitChosen.current || !onApplyDefault || !entry) return;
    const fillKey = `${recordType ?? ''}|${entry.source}|${entry.template_id ?? ''}|${entry.record_type ?? ''}`;
    if (filledFor.current.has(fillKey)) return;
    filledFor.current.add(fillKey);
    onApplyDefault(entry.data, entry.record_type, { source: entry.source, templateId: entry.template_id, name: entry.name });
    if (auditApplied) ops.markApplied.mutate({ record_type: recordType || entry.record_type, source: entry.source, template_id: entry.template_id });
  }, [isNew, defaultsOn, entry, recordType, onApplyDefault]); // eslint-disable-line react-hooks/exhaustive-deps
  if (isNew) {
    const recs = (prev.data?.pages.flatMap((p) => p.items) ?? []).slice(0, 20);
    if (!tpls.data?.length && !recs.length && !entry) return null;
    const registerFallback = perType && !!recordType && chain.some((e) => e.source === 'user_register') && !chain.some((e) => e.source === 'user_type');
    return (
      <label className="flex flex-wrap items-center gap-2 text-sm" data-testid="start-from">
        <span className="text-mute">{t('recTpl.start_from')}</span>
        <Select className="input w-auto py-1" value="" data-testid="start-from-select" aria-label={t('recTpl.start_from')}
          onChange={(e) => {
            const v = e.target.value; if (!v) return;
            const tp = tpls.data?.find((x) => `t:${x.id}` === v);
            if (tp) { onApply(tp.data, tp.record_type); return; }
            const r = recs.find((x) => `r:${x.id}` === v);
            if (r) onApply(copyableData(def, r.data), r.record_type ?? null);
          }}>
          <option value="">—</option>
          {!!tpls.data?.length && <optgroup label={t('recTpl.mine')}>{tpls.data.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}</option>)}</optgroup>}
          {!!recs.length && <optgroup label={t('recTpl.previous')}>{recs.map((r) => <option key={r.id} value={`r:${r.id}`}>{recordName(def, r)}</option>)}</optgroup>}
        </Select>
      </label>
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
            {!!tpls.data?.length && <optgroup label={t('recTpl.mine')}>{tpls.data.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name}{x.is_default ? ` — ${t('recTpl.my_default')} (${typeLabel(x.default_record_type)})` : ''}</option>)}</optgroup>}
            {!!recs.length && <optgroup label={t('recTpl.previous')}>{recs.map((r) => <option key={r.id} value={`r:${r.id}`}>{recordName(def, r)}</option>)}</optgroup>}
          </select>
        </label>
        {entry?.source === 'portfolio' && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-inherited-portfolio">
            <span className="chip bg-lockBg text-lockInk">{t('recTpl.inherited_portfolio')}</span>
            <span className="text-mute">{t('recTpl.inherited_portfolio_hint')}</span>
          </p>
        )}
        {registerFallback && <p className="text-xs text-mute" data-testid="record-register-fallback">{t('recTpl.register_fallback_hint')}</p>}
        {!!tpls.data?.length && (
          <div className="space-y-1" data-testid="record-default">
            {myDefaults.length === 0 && <p className="text-mute">{t('recTpl.my_default')}: {t('recTpl.no_default')}</p>}
            {myDefaults.map((d) => (
              <p key={d.id} className="flex flex-wrap items-center gap-2" data-testid={`record-default-${d.default_record_type ?? 'register'}`}>
                <span className="text-mute">{t('recTpl.my_default')} ({typeLabel(d.default_record_type)}): {d.name}</span>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-clear-default" disabled={ops.clearDefault.isPending}
                  onClick={() => ops.clearDefault.mutate(d.default_record_type ?? null, { onSuccess: () => toast(t('recTpl.default_cleared'), 'ok'), onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.clear_default')}</button>
              </p>
            ))}
            <p className="flex flex-wrap items-center gap-2">
              {perType && types.length > 0 && (
                <select className="input w-auto py-1 text-xs" value={scopeSel} data-testid="record-default-scope" aria-label={t('recTpl.default_scope')}
                  onChange={(e) => setScopeSel(e.target.value)}>
                  <option value="">{t('recTpl.whole_register')}</option>
                  {types.map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
                </select>
              )}
              <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-set-default" disabled={!selectedTpl || ops.setDefault.isPending}
                onClick={() => selectedTpl && ops.setDefault.mutate({ id: selectedTpl.id, record_type: perType ? (scopeSel || null) : null }, { onSuccess: () => toast(t('recTpl.default_set'), 'ok'), onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.set_default')}</button>
              <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-archive-template" disabled={!selectedTpl || ops.archive.isPending}
                onClick={() => selectedTpl && ops.archive.mutate(selectedTpl.id, {
                  onSuccess: (r) => {
                    setSelected('');
                    toast(t('recTpl.archived'), 'ok');
                    if (suggestOn && r.was_default) setSuggestion({ tpl: r.suggested_alternative ?? null, scope: r.default_record_type ?? null });
                  },
                  onError: () => toast(t('common.error'), 'err'),
                })}>{t('recTpl.archive')}</button>
            </p>
            <p className="text-xs text-mute">{t('recTpl.chain_hint')}</p>
          </div>
        {suggestion && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-line p-2" role="status" data-testid="record-default-suggestion">
            {suggestion.tpl ? (
              <>
                <span>{t('recTpl.suggest_alternative', { name: suggestion.tpl.name, scope: typeLabel(suggestion.scope) })}</span>
                <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="record-accept-suggestion" disabled={ops.setDefault.isPending}
                  onClick={() => ops.setDefault.mutate({ id: suggestion.tpl!.id, record_type: suggestion.scope }, { onSuccess: () => { setSuggestion(null); toast(t('recTpl.default_set'), 'ok'); }, onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.set_default')}</button>
              </>
            ) : <span>{t('recTpl.no_alternative')}</span>}
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-dismiss-suggestion" onClick={() => setSuggestion(null)}>{t('common.cancel')}</button>
        {me?.is_system_admin && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-project-default">
            <span className="text-mute">{t('recTpl.project_default')}: {proj.data ? t('recTpl.project_default_set') : t('recTpl.project_default_none')}</span>
            {proj.data && port.data && <span className="chip bg-lockBg text-lockInk" data-testid="record-project-overrides">{t('recTpl.overrides_portfolio')}</span>}
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-set-project-default" disabled={!selectedTpl || projOps.set.isPending}
              onClick={() => setMode('project-set')}>{t('recTpl.set_project_default')}</button>
            {proj.data && <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-clear-project-default" disabled={projOps.clear.isPending}
              onClick={() => setMode('project-clear')}>{port.data ? t('recTpl.restore_inherited') : t('recTpl.clear_project_default')}</button>}
          <p className="flex flex-wrap items-center gap-2" data-testid="record-portfolio-default">
            <span className="text-mute">{t('recTpl.portfolio_default')}: {port.data ? `${t('recTpl.portfolio_default_set')} (${typeLabel(port.data.record_type)})` : t('recTpl.portfolio_default_none')}</span>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-set-portfolio-default" disabled={!selectedTpl || portOps.set.isPending}
              onClick={() => setMode('portfolio-set')}>{t('recTpl.set_portfolio_default')}</button>
            {port.data && <button type="button" className="btn px-2 py-1 text-xs" data-testid="record-clear-portfolio-default" disabled={portOps.clear.isPending}
              onClick={() => setMode('portfolio-clear')}>{t('recTpl.clear_portfolio_default')}</button>}
        {mode && (
          <p className="flex flex-wrap items-center gap-2" data-testid="record-default-reason">
            <input className="input w-64 py-1 text-xs" value={reason} placeholder={t('recTpl.default_reason')} aria-label={t('recTpl.default_reason')} data-testid="record-default-reason-input"
              onChange={(e) => setReason(e.target.value)} />
            <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="record-default-confirm" disabled={reason.trim().length < 3 || (mode.endsWith('-set') && !selectedTpl)}
              onClick={() => {
                const done = (msg: string) => () => { setMode(null); setReason(''); toast(t(msg), 'ok'); };
                const fail = () => toast(t('common.error'), 'err');
                if (mode === 'project-set' && selectedTpl) projOps.set.mutate({ record_type: selectedTpl.record_type, data: selectedTpl.data, reason: reason.trim() }, { onSuccess: done('recTpl.project_default_saved'), onError: fail });
                else if (mode === 'project-clear') projOps.clear.mutate(reason.trim(), { onSuccess: done('recTpl.project_default_cleared'), onError: fail });
                else if (mode === 'portfolio-set' && selectedTpl) portOps.set.mutate({ record_type: perType ? (scopeSel || null) : selectedTpl.record_type, data: selectedTpl.data, reason: reason.trim() }, { onSuccess: done('recTpl.portfolio_default_saved'), onError: fail });
                else if (mode === 'portfolio-clear' && port.data) portOps.clear.mutate({ record_type: port.data.record_type, reason: reason.trim() }, { onSuccess: done('recTpl.portfolio_default_cleared'), onError: fail });
              }}>{t('common.save')}</button>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => { setMode(null); setReason(''); }}>{t('common.cancel')}</button>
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
