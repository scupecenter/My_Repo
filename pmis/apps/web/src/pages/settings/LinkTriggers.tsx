import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLinkTriggers, usePreviewLinkTrigger, useSaveLinkRule, useSaveLinkTrigger, type LinkRuleBody, type LinkTriggerPreview } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

/**
 * Settings, Alerts, Link triggers (admin only; contract 0.15.488, migration 0629). Per declared register link, opt-in: when the approved record that holds the
 * link differs from the approved record it links to in a date or list field, the daily job PROPOSES a new version (before and after value). It never writes a
 * record: an entry holder of the target row applies the proposal, through the new-version call, the Matrix and the approval chain. Off by default; a dry run
 * shows what a run would propose and writes nothing.
 * Q7 (migration 3905, contract 0.15.3905): the same screen also holds the second kind, a DRAFT rule: when a record of the linked register is approved, one entry
 * draft opens in this register, with the back link and the mapped fields. Same switch, reason, audit and dry run; the guards are in the database.
 */
export function LinkTriggers() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useLinkTriggers();
  const save = useSaveLinkTrigger();
  const saveRule = useSaveLinkRule();
  const preview = usePreviewLinkTrigger();
  const [linkKey, setLinkKey] = useState('');
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [reason, setReason] = useState('');
  const [rLink, setRLink] = useState('');
  const [rType, setRType] = useState('');
  const [rMap, setRMap] = useState<{ from: string; to: string }[]>([{ from: '', to: '' }]);
  const [rNotice, setRNotice] = useState(false);
  const [rUpload, setRUpload] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const ruleHead = useRef<HTMLHeadingElement>(null);
  // Keyboard and screen reader users: choosing Edit moves focus to the form heading, where the form now says it is editing.
  useEffect(() => { if (editId) ruleHead.current?.focus(); }, [editId]);
  const [rCap, setRCap] = useState('50');
  const [rEvent, setREvent] = useState<'approved' | 'target_state_changed'>('approved');
  const [rState, setRState] = useState<'entry' | 'in_review' | 'in_approval' | 'voided'>('in_review');
  const [rReason, setRReason] = useState('');
  const [shown, setShown] = useState<{ id: string; data: LinkTriggerPreview } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="lt-loading" />;
  const links = q.data.links;
  const link = links.find((l) => `${l.register_key}.${l.field_code}` === linkKey);
  const srcType = link?.source_fields.find((f) => f.code === src)?.field_type;
  const dstOptions = (link?.target_fields ?? []).filter((f) => srcType === undefined || f.field_type === srcType);
  const canAdd = !!link && src !== '' && dst !== '' && reason.trim().length >= 3 && !save.isPending;
  const rule = links.find((l) => `${l.register_key}.${l.field_code}` === rLink);
  const toOptionsFor = (from: string) => { const ft = rule?.origin_fields.find((f) => f.code === from)?.field_type; return (rule?.draft_fields ?? []).filter((f) => f.code !== rule?.field_code && (ft === undefined || f.field_type === ft)); };
  const setPair = (i: number, patch: Partial<{ from: string; to: string }>) => setRMap(rMap.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const pairs = rMap.filter((p) => p.from !== '' || p.to !== '');
  const pairsOk = pairs.every((p) => p.from !== '' && p.to !== '') && pairs.length <= 20 && new Set(pairs.map((p) => p.to)).size === pairs.length;
  const uploadOk = rUpload === '' || /^[A-Za-z0-9_.-]{1,60}$/.test(rUpload);
  const resetRule = () => { setRMap([{ from: '', to: '' }]); setRType(''); setRReason(''); setRNotice(false); setRUpload(''); setEditId(null); };
  const ruleBody = (x: { register_key: string; field_code: string; event_kind?: string; params?: unknown }, over: Partial<LinkRuleBody>): LinkRuleBody => {
    const p = (x.params ?? {}) as { to_state?: 'entry' | 'in_review' | 'in_approval' | 'voided' | null; record_type?: string | null; map?: { from: string; to: string }[]; daily_cap?: number; notice_only?: boolean; require_upload?: string };
    return { register_key: x.register_key, field_code: x.field_code, event_kind: x.event_kind === 'target_state_changed' ? 'target_state_changed' : 'approved', to_state: p.to_state ?? null, record_type: p.record_type ?? null, map: p.map ?? [], daily_cap: p.daily_cap ?? 50, notice_only: p.notice_only === true ? true : null, require_upload: p.require_upload ?? null, reason: '', ...over };
  };
  const capNum = Number(rCap);
  const canAddRule = !!rule && rReason.trim().length >= 3 && Number.isInteger(capNum) && capNum >= 1 && capNum <= 200 && pairsOk && uploadOk && !saveRule.isPending;
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  return (
    <section className="space-y-4" data-testid="link-triggers">
      <header>
        <h2 className="text-lg font-semibold">{t('linkTriggers.title')}</h2>
        <p className="text-sm text-mute">{t('linkTriggers.intro')}</p>
      </header>
      {q.data.triggers.length === 0 ? <p className="text-sm text-mute" data-testid="lt-empty">{t('linkTriggers.empty')}</p> : (
        <ul className="space-y-2" data-testid="lt-list">
          {q.data.triggers.map((x) => (
            <li key={x.id} className="rounded border border-line p-3 text-sm" data-testid={`lt-row-${x.id}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold" dir="ltr">{x.register_key}.{x.field_code} → {x.target_register}</span>
                {x.action_kind === 'open_draft'
                  ? <span className="text-mute" dir="ltr" data-testid={`lt-draft-${x.id}`}>{x.event_kind === 'target_state_changed' ? t('linkTriggers.draft_kind_state', { from: x.target_register, to: x.register_key, state: t(`linkTriggers.state_${(x.params as { to_state?: string }).to_state ?? 'in_review'}`) }) : t('linkTriggers.draft_kind', { from: x.target_register, to: x.register_key })}{(x.params as { map?: { from: string; to: string }[] }).map?.map((m) => ` ${m.from}→${m.to}`).join(',') ?? ''} · {t('linkTriggers.draft_count', { today: x.drafts_today ?? 0, total: x.drafts_total ?? 0, cap: Number((x.params as { daily_cap?: number }).daily_cap ?? 50) })}{(x.params as { notice_only?: boolean }).notice_only ? ` · ${t('linkTriggers.rule_notice_tag')}` : ''}{(x.params as { require_upload?: string }).require_upload ? ` · ${t('linkTriggers.rule_upload_tag', { code: (x.params as { require_upload?: string }).require_upload })}` : ''}</span>
                  : <span className="text-mute" dir="ltr">{x.source_field} → {x.target_field}</span>}
                {x.action_kind !== 'open_draft' && <span className="text-mute">{t('linkTriggers.open', { n: x.open_proposals })}</span>}
                <label className="ms-auto flex items-center gap-2">
                  <input type="checkbox" checked={x.enabled} disabled={save.isPending} data-testid={`lt-enabled-${x.id}`} title={t('linkTriggers.enabled_help')}
                    onChange={(e) => {
                      const r = window.prompt(t('linkTriggers.reason'));
                      if (!r || r.trim().length < 3) return;
                      if (x.action_kind === 'open_draft') {
                        saveRule.mutate({ id: x.id, body: ruleBody(x, { enabled: e.target.checked, reason: r.trim() }) }, { onError: fail });
                      } else {
                        save.mutate({ id: x.id, body: { register_key: x.register_key, field_code: x.field_code, source_field: x.source_field ?? '', target_field: x.target_field ?? '', enabled: e.target.checked, reason: r.trim() } }, { onError: fail });
                      }
                    }} />
                  {t('linkTriggers.enabled')}
                </label>
                {x.action_kind === 'open_draft' && (
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lt-edit-${x.id}`} aria-label={`${t('linkTriggers.rule_edit')} ${x.register_key}.${x.field_code}`} onClick={() => {
                    const p = x.params as { to_state?: 'entry' | 'in_review' | 'in_approval' | 'voided' | null; record_type?: string | null; map?: { from: string; to: string }[]; daily_cap?: number; notice_only?: boolean; require_upload?: string };
                    setEditId(x.id); setRLink(`${x.register_key}.${x.field_code}`); setREvent(x.event_kind === 'target_state_changed' ? 'target_state_changed' : 'approved'); setRState(p.to_state ?? 'in_review'); setRType(p.record_type ?? '');
                    setRMap(p.map && p.map.length > 0 ? p.map.map((m) => ({ ...m })) : [{ from: '', to: '' }]); setRCap(String(p.daily_cap ?? 50)); setRNotice(p.notice_only === true); setRUpload(p.require_upload ?? ''); setRReason('');
                  }}>{t('linkTriggers.rule_edit')}</button>
                )}
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lt-preview-${x.id}`} disabled={preview.isPending}
                  onClick={() => preview.mutate(x.id, { onSuccess: (data) => setShown({ id: x.id, data }), onError: fail })}>{t('linkTriggers.dry_run')}</button>
              </div>
              {shown?.id === x.id && (
                <div className="mt-2 rounded bg-hover p-2" data-testid={`lt-preview-result-${x.id}`}>
                  <p className="font-semibold">{shown.data.kind === 'open_draft' ? t('linkTriggers.dry_draft', { today: shown.data.drafts_today ?? 0, cap: shown.data.daily_cap ?? 50, n: shown.data.total }) : t('linkTriggers.dry_total', { n: shown.data.total })}</p>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {shown.data.items.map((it, i) => shown.data.kind === 'open_draft'
                      ? <li key={i} dir="ltr">{it.source_code ?? '-'}: {it.already_opened ? t('linkTriggers.opened') : t('linkTriggers.would_open')} {JSON.stringify(it.draft_data ?? {})}</li>
                      : <li key={i} dir="ltr">{it.source_code ?? '-'} → {it.target_code ?? it.target_register}: {it.before ?? '-'} → {it.after ?? '-'}</li>)}
                  </ul>
                  <p className="mt-1 text-xs text-mute">{t('linkTriggers.dry_note')}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap items-end gap-3 rounded border border-line p-3 text-sm" data-testid="lt-form"
        onSubmit={(e) => { e.preventDefault(); if (canAdd && link) save.mutate({ id: null, body: { register_key: link.register_key, field_code: link.field_code, source_field: src, target_field: dst, enabled: false, reason: reason.trim() } }, { onSuccess: () => { setSrc(''); setDst(''); setReason(''); }, onError: fail }); }}>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.link')}</span>
          <select className="input" data-testid="lt-link" value={linkKey} onChange={(e) => { setLinkKey(e.target.value); setSrc(''); setDst(''); }}>
            <option value="">{t('registers.choose')}</option>
            {links.map((l) => <option key={`${l.register_key}.${l.field_code}`} value={`${l.register_key}.${l.field_code}`}>{l.register_key}.{l.field_code} → {l.target_register}</option>)}
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.source_field')}</span>
          <select className="input" data-testid="lt-src" value={src} onChange={(e) => { setSrc(e.target.value); setDst(''); }}>
            <option value="">{t('registers.choose')}</option>
            {(link?.source_fields ?? []).map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.target_field')}</span>
          <select className="input" data-testid="lt-dst" value={dst} onChange={(e) => setDst(e.target.value)}>
            <option value="">{t('registers.choose')}</option>
            {dstOptions.map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.reason')}</span>
          <input className="input w-64" data-testid="lt-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit" className="btn btn-accent" disabled={!canAdd} data-testid="lt-add">{t('linkTriggers.add')}</button>
        <p className="w-full text-xs text-mute">{t('linkTriggers.add_help')}</p>
      </form>
      <form className="flex flex-wrap items-end gap-3 rounded border border-line p-3 text-sm" data-testid="lr-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canAddRule || !rule) return;
          const cur = editId ? q.data.triggers.find((x) => x.id === editId) : undefined;
          saveRule.mutate({ id: editId, body: { register_key: rule.register_key, field_code: rule.field_code, event_kind: rEvent, to_state: rEvent === 'target_state_changed' ? rState : null, record_type: rType === '' ? null : rType, map: pairs, daily_cap: capNum,
            notice_only: rNotice ? true : null, require_upload: rUpload === '' ? null : rUpload, enabled: cur ? cur.enabled : false, reason: rReason.trim() } }, { onSuccess: () => resetRule(), onError: fail });
        }}>
        <h3 ref={ruleHead} tabIndex={-1} className="w-full text-sm font-semibold" data-testid="lr-heading">{editId ? t('linkTriggers.rule_editing') : t('linkTriggers.rule_title')}</h3>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_link')}</span>
          <select className="input" data-testid="lr-link" value={rLink} disabled={editId !== null} onChange={(e) => { setRLink(e.target.value); setRMap([{ from: '', to: '' }]); setRType(''); }}>
            <option value="">{t('registers.choose')}</option>
            {links.map((l) => <option key={`${l.register_key}.${l.field_code}`} value={`${l.register_key}.${l.field_code}`}>{t('linkTriggers.draft_kind', { from: l.target_register, to: l.register_key })} ({l.field_code})</option>)}
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_event')}</span>
          <select className="input" data-testid="lr-event" value={rEvent} onChange={(e) => setREvent(e.target.value as 'approved' | 'target_state_changed')}>
            <option value="approved">{t('linkTriggers.event_approved')}</option>
            <option value="target_state_changed">{t('linkTriggers.event_state')}</option>
          </select></label>
        {rEvent === 'target_state_changed' && (
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_state')}</span>
            <select className="input" data-testid="lr-state" value={rState} onChange={(e) => setRState(e.target.value as 'entry' | 'in_review' | 'in_approval' | 'voided')}>
              {(['entry', 'in_review', 'in_approval', 'voided'] as const).map((st) => <option key={st} value={st}>{t(`linkTriggers.state_${st}`)}</option>)}
            </select></label>)}
        {(rule?.draft_types.length ?? 0) > 0 && (
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_type')}</span>
            <select className="input" data-testid="lr-type" value={rType} onChange={(e) => setRType(e.target.value)}>
              <option value="">{t('registers.choose')}</option>
              {rule?.draft_types.map((x) => <option key={x} value={x}>{x}</option>)}
            </select></label>)}
        <div className="flex w-full flex-col gap-2" data-testid="lr-map">
          {rMap.map((p, i) => (
            <div key={i} className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_from')}</span>
                <select className="input" aria-label={`${t('linkTriggers.rule_from')} ${i + 1}`} data-testid={i === 0 ? 'lr-from' : `lr-from-${i}`} value={p.from} onChange={(e) => setPair(i, { from: e.target.value, to: '' })}>
                  <option value="">{t('registers.choose')}</option>
                  {(rule?.origin_fields ?? []).map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
                </select></label>
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_to')}</span>
                <select className="input" aria-label={`${t('linkTriggers.rule_to')} ${i + 1}`} data-testid={i === 0 ? 'lr-to' : `lr-to-${i}`} value={p.to} onChange={(e) => setPair(i, { to: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {toOptionsFor(p.from).map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
                </select></label>
              {rMap.length > 1 && <button type="button" className="btn px-2 py-1 text-xs" aria-label={`${t('linkTriggers.rule_pair_remove')} ${i + 1}`} data-testid={`lr-map-remove-${i}`} onClick={() => setRMap(rMap.filter((_, j) => j !== i))}>{t('linkTriggers.rule_pair_remove')}</button>}
            </div>
          ))}
          {!pairsOk && <p className="text-xs text-lateInk" role="status" data-testid="lr-map-error">{t('linkTriggers.rule_pair_invalid')}</p>}
          <div><button type="button" className="btn px-2 py-1 text-xs" data-testid="lr-map-add" disabled={rMap.length >= 20 || !rule} onClick={() => setRMap([...rMap, { from: '', to: '' }])}>{t('linkTriggers.rule_pair_add')}</button></div>
        </div>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_cap')}</span>
          <input className="input w-24" type="number" min={1} max={200} data-testid="lr-cap" value={rCap} onChange={(e) => setRCap(e.target.value)} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="lr-notice" checked={rNotice} onChange={(e) => setRNotice(e.target.checked)} />{t('linkTriggers.rule_notice')}</label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.rule_upload')}</span>
          <input className="input w-56" dir="ltr" data-testid="lr-upload" value={rUpload} disabled={rNotice} onChange={(e) => setRUpload(e.target.value.trim())} aria-invalid={!uploadOk} aria-describedby={uploadOk ? undefined : 'lr-upload-error'} /></label>
        {!uploadOk && <p id="lr-upload-error" className="w-full text-xs text-lateInk" role="alert" data-testid="lr-upload-error">{t('linkTriggers.rule_upload_invalid')}</p>}
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('linkTriggers.reason')}</span>
          <input className="input w-64" data-testid="lr-reason" value={rReason} onChange={(e) => setRReason(e.target.value)} /></label>
        <button type="submit" className="btn btn-accent" disabled={!canAddRule} data-testid="lr-add">{editId ? t('linkTriggers.rule_save') : t('linkTriggers.rule_add')}</button>
        {editId && <button type="button" className="btn" data-testid="lr-cancel" onClick={resetRule}>{t('linkTriggers.rule_cancel')}</button>}
        <p className="w-full text-xs text-mute">{t('linkTriggers.rule_help')}</p>
      </form>
    </section>
  );
}
