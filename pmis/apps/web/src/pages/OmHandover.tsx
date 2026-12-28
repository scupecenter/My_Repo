import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  applyHandoverAssets, decideHandoverItem, deleteOmPmTemplate, finalizeHandoverBatch,
  freezeHandoverDossier, saveHandoverReadiness, saveOmPmTemplate,
  useAddHandoverItems, useCreateHandoverBatch, useHandoverBatch, useHandoverBatches,
  useOmPmTemplates,
  useOmHandoverSettings, useOmHandoverView, useSaveOmHandoverSettings,
  type HandoverItem, type HandoverScope, type HandoverTrigger, type ItemDecision,
} from '@/api/omHandover';

/**
 * /om/handover (999722, O&M PR3): PAC/DLP/FAC batch handover per site + discipline.
 * CW and TE batches are independent; every item is decided on its own
 * (ACCEPT / ACCEPT_WITH_SNAGS / REJECT, reason mandatory), custody moves for accepted
 * items only at finalize, and dossier/readiness/Go-No-Go/hypercare state is shown
 * from the same doors. Off by default in Settings (`om.handover`).
 */
export function OmHandover() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const view = useOmHandoverView();
  const batches = useHandoverBatches();
  const [selected, setSelected] = useState<string | null>(null);
  const detail = useHandoverBatch(selected);
  const [reason, setReason] = useState('');
  const [snags, setSnags] = useState('');
  const [error, setError] = useState<string | null>(null);
  const settings = useOmHandoverSettings();
  const saveSettings = useSaveOmHandoverSettings();
  const createBatch = useCreateHandoverBatch();
  const addItems = useAddHandoverItems(selected ?? '');
  const [draft, setDraft] = useState({ site_id: '', code: '', title: '', trigger_type: 'PAC' as HandoverTrigger,
    scope: 'CW' as HandoverScope, contract_owner: '', operational_custodian: '', dlp_months: 12, readiness_record_id: '' });
  const [item, setItem] = useState({ entity_type: 'SITE', entity_id: '', entity_ref: '', name: '' });
  const [dossier, setDossier] = useState({ label: '', url: '', sha256: '', signed_by: '', kind: '', version: '', content_base64: '' });
  const [signoff, setSignoff] = useState({ name: '', date: '' });
  const pmTemplates = useOmPmTemplates();
  const [pm, setPm] = useState({ asset_type: '', title: '', interval_days: 90, priority: 'P3' });

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['om-handover'] }); };
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); refresh(); } catch (e) {
      setError(e instanceof Error ? e.message : t('om_handover.failed'));
    }
  };
  const decide = (item: HandoverItem, decision: ItemDecision) =>
    act(() => decideHandoverItem(item.id, decision, reason,
      decision === 'ACCEPT_WITH_SNAGS' ? snags.split(',').map((s) => s.trim()).filter(Boolean) : [],
      signoff.name.trim() && signoff.date ? { name: signoff.name.trim(), date: signoff.date } : null));

  if (view.data && !view.data.enabled) {
    return (
      <div className="card mx-auto mt-10 w-[min(560px,94vw)] space-y-3 p-5" data-testid="om-handover-off">
        <h1 className="text-lg font-bold">{t('om_handover.title')}</h1>
        <p className="text-sm text-mute">{t('om_handover.off')}</p>
        {error && <p className="text-sm" role="alert">{error}</p>}
        <label className="block text-sm">
          {t('om_handover.reason')}
          <input className="input w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn btn-accent" data-testid="om-handover-enable"
          disabled={reason.trim().length < 3 || !settings.data || saveSettings.isPending}
          onClick={() => settings.data && void act(() => saveSettings.mutateAsync({
            version: settings.data.version, reason, enabled: true,
            dlp_alert_days: settings.data.dlp_alert_days, dlp_months: settings.data.dlp_months,
            hypercare_days: settings.data.hypercare_days, readiness_threshold: settings.data.readiness_threshold,
            require_go_no_go: settings.data.require_go_no_go, require_dossier: settings.data.require_dossier,
                create_assets: settings.data.create_assets, create_pm_plans: settings.data.create_pm_plans,
          }))}>
          {t('om_handover.enable')}
        </button>
      </div>
    );
  }

  const b = detail.data;
  return (
    <div className="space-y-4 p-4" data-testid="om-handover">
      <h1 className="text-lg font-bold">{t('om_handover.title')}</h1>
      <p className="text-sm text-mute">{t('om_handover.note')}</p>
      {error && <p className="text-sm" role="alert">{error}</p>}
      <div className="grid gap-4 md:grid-cols-[320px_1fr]">
        <div className="card space-y-2 p-4">
          <h2 className="font-bold">{t('om_handover.batches')}</h2>
          {(batches.data?.items ?? []).map((x) => (
            <button key={x.id} type="button" className="block w-full text-start"
              onClick={() => setSelected(x.id)}>
              {x.code} · {x.trigger_type} · {x.scope} · {x.status}
              {x.outcome ? ` · ${x.outcome}` : ''}
              {x.verification_status === 'LEGACY_UNVERIFIED' ? ' · LEGACY_UNVERIFIED' : ''}
            </button>
          ))}
          {batches.data && batches.data.items.length === 0 && (
            <p className="text-sm text-mute">{t('om_handover.empty')}</p>
          )}
          <div className="space-y-2 border-t border-line pt-3" data-testid="om-handover-create">
            <h3 className="font-bold">{t('om_handover.create_batch')}</h3>
            {(['site_id', 'readiness_record_id', 'code', 'title', 'contract_owner', 'operational_custodian'] as const).map((k) => (
              <label key={k} className="block text-sm">
                {t(`om_handover.${k}`)}
                <input className="input w-full" value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              </label>
            ))}
            <label className="block text-sm">
              {t('om_handover.trigger_type')}
              <select className="input w-full" value={draft.trigger_type}
                onChange={(e) => setDraft({ ...draft, trigger_type: e.target.value as HandoverTrigger })}>
                {(['PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL'] as HandoverTrigger[]).map((x) => (
                  <option key={x} value={x}>{x}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              {t('om_handover.scope')}
              <select className="input w-full" value={draft.scope}
                onChange={(e) => setDraft({ ...draft, scope: e.target.value as HandoverScope })}>
                <option value="CW">CW</option>
                <option value="TE">TE</option>
              </select>
            </label>
            <label className="block text-sm">
              {t('om_handover.dlp_months')}
              <input className="input w-full" type="number" min={0} max={120} value={draft.dlp_months}
                onChange={(e) => setDraft({ ...draft, dlp_months: Number(e.target.value) })} />
            </label>
            <button type="button" className="btn btn-accent" data-testid="om-handover-create-submit"
              disabled={!draft.site_id.trim() || !draft.readiness_record_id.trim() || !draft.code.trim() || !draft.title.trim()
                || !draft.contract_owner.trim() || !draft.operational_custodian.trim() || createBatch.isPending}
              onClick={() => void act(() => createBatch.mutateAsync(draft))}>
              {t('om_handover.create_batch')}
            </button>
          </div>
          {settings.data?.enabled && (
            <button type="button" data-testid="om-handover-disable"
              disabled={reason.trim().length < 3 || saveSettings.isPending}
              onClick={() => void act(() => saveSettings.mutateAsync({
                version: settings.data.version, reason, enabled: false,
                dlp_alert_days: settings.data.dlp_alert_days, dlp_months: settings.data.dlp_months,
            hypercare_days: settings.data.hypercare_days, readiness_threshold: settings.data.readiness_threshold,
                require_go_no_go: settings.data.require_go_no_go, require_dossier: settings.data.require_dossier,
                create_assets: settings.data.create_assets, create_pm_plans: settings.data.create_pm_plans,
              }))}>
              {t('om_handover.disable')}
            </button>
          )}
        </div>
        {b && (
          <div className="card space-y-3 p-4">
            <h2 className="font-bold">{b.code} — {b.title}</h2>
            <p className="text-sm">
              {b.trigger_type} · {b.scope} · {b.status}
              {b.pac_date ? ` · PAC ${b.pac_date}` : ''}
              {b.dlp_end ? ` · DLP → ${b.dlp_end}` : ''}
              {b.fac_date ? ` · FAC ${b.fac_date}` : ''}
            </p>
            <p className="text-sm text-mute">
              {t('om_handover.contract_owner')}: {b.contract_owner} ·{' '}
              {t('om_handover.operational_custodian')}: {b.operational_custodian} ·{' '}
              {b.counts.accept + b.counts.accept_with_snags}/{b.counts.total} ·{' '}
              {t('om_handover.rejected')}: {b.counts.reject} ·{' '}
              {t('om_handover.transferred')}: {b.counts.transferred}
            </p>
            <label className="block text-sm">
              {t('om_handover.reason')}
              <input className="input w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t('om_handover.signoff_name')}
              <input className="input w-full" value={signoff.name}
                onChange={(e) => setSignoff({ ...signoff, name: e.target.value })} />
            </label>
            <label className="block text-sm">
              {t('om_handover.signoff_date')}
              <input className="input w-full" type="date" value={signoff.date}
                onChange={(e) => setSignoff({ ...signoff, date: e.target.value })} />
            </label>
            <label className="block text-sm">
              {t('om_handover.snag_refs')}
              <input className="input w-full" value={snags} onChange={(e) => setSnags(e.target.value)} />
            </label>
            <table className="w-full text-sm">
              <thead><tr>
                <th className="text-start">{t('om_handover.item')}</th>
                <th className="text-start">{t('om_handover.decision')}</th>
                <th className="text-start">{t('om_handover.custody')}</th>
                <th />
              </tr></thead>
              <tbody>
                {(b.items ?? []).map((i) => (
                  <tr key={i.id}>
                    <td>{i.entity_ref} — {i.name} ({i.scope})</td>
                    <td>{i.decision}{i.decision_reason ? `: ${i.decision_reason}` : ''}</td>
                    <td>{i.custody_status}</td>
                    <td className="space-x-1">
                      {b.status === 'OPEN' && (['ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'] as ItemDecision[]).map((d) => (
                        <button key={d} type="button" disabled={reason.trim().length < 3}
                          onClick={() => void decide(i, d)}>{d}</button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1 text-sm">
              <p>{t('om_handover.dossiers')}: {(b.dossiers ?? []).map((d) =>
                `v${d.version} ${d.dossier_hash.slice(0, 12)}…${d.signed_by ? ` (${d.signed_by})` : ''}`).join(', ') || '—'}</p>
              <p>{t('om_handover.readiness')}: {(b.readiness ?? []).map((r) =>
                `${r.kind} ${r.status}${r.decision ? ` ${r.decision}` : ''}${r.score_pct != null ? ` ${r.score_pct}%` : ''}`).join(', ') || '—'}</p>
              <p>{t('om_handover.custody')}: {(b.custody_transfers ?? []).map((c) =>
                `${c.custody_kind} ${c.entity_ref}: ${c.from_holder} → ${c.to_holder}`).join(', ') || '—'}</p>
            </div>
            {b.status === 'OPEN' && (
              <div className="space-y-2 border-t border-line pt-3" data-testid="om-handover-add-item">
                <h3 className="font-bold">{t('om_handover.add_item')}</h3>
                <label className="block text-sm">
                  {t('om_handover.entity_type')}
                  <select className="input w-full" value={item.entity_type}
                    onChange={(e) => setItem({ ...item, entity_type: e.target.value })}>
                    {['SITE', 'ASSET', 'SYSTEM', 'DOCUMENT', 'SERIAL', 'SPARE_PART', 'OTHER'].map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </label>
                {(['entity_id', 'entity_ref', 'name'] as const).map((k) => (
                  <label key={k} className="block text-sm">
                    {t(`om_handover.${k}`)}
                    <input className="input w-full" value={item[k]}
                      onChange={(e) => setItem({ ...item, [k]: e.target.value })} />
                  </label>
                ))}
                <button type="button" data-testid="om-handover-add-item-submit"
                  disabled={!item.entity_id.trim() || !item.entity_ref.trim() || !item.name.trim() || addItems.isPending}
                  onClick={() => void act(() => addItems.mutateAsync({ items: [{ ...item, scope: b.scope, item_kind: item.entity_type === 'SPARE_PART' ? 'spare' : 'site', spare_ref: item.entity_type === 'SPARE_PART' ? item.entity_ref : undefined }] }))}>
                  {t('om_handover.add_item')}
                </button>
              </div>
            )}
            {b.status === 'OPEN' && (
              <div className="space-y-2 border-t border-line pt-3" data-testid="om-handover-freeze-dossier">
                <h3 className="font-bold">{t('om_handover.freeze_dossier')}</h3>
                {(['label', 'url', 'sha256', 'signed_by', 'kind', 'version'] as const).map((k) => (
                  <label key={k} className="block text-sm">
                    {t(`om_handover.dossier_${k}`)}
                    <input className="input w-full" value={dossier[k]}
                      onChange={(e) => setDossier({ ...dossier, [k]: e.target.value })} />
                  </label>
                ))}
                <label className="block text-sm">
                  {t('om_handover.dossier_file')}
                  <input className="input w-full" type="file" data-testid="om-handover-dossier-file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => setDossier((d) => ({ ...d, label: d.label || f.name,
                        url: d.url || `/docs/${f.name}`,
                        kind: f.name.toLowerCase().endsWith('.ifc') ? 'BIM_IFC' : d.kind,
                        content_base64: String(r.result).split(',')[1] ?? '' }));
                      r.readAsDataURL(f);
                    }} />
                </label>
                <button type="button" data-testid="om-handover-freeze-submit"
                  disabled={!dossier.label.trim() || !dossier.url.trim()
                    || (!dossier.content_base64 && !/^[0-9a-f]{64}$/.test(dossier.sha256.trim()))}
                  onClick={() => void act(() => freezeHandoverDossier(b.id,
                    [{ label: dossier.label.trim(), url: dossier.url.trim(),
                       sha256: dossier.sha256.trim() || undefined,
                       kind: dossier.kind.trim() || undefined,
                       version: dossier.version.trim() || undefined,
                       signed_by: dossier.signed_by.trim() || undefined,
                       content_base64: dossier.content_base64 || undefined }],
                    dossier.signed_by.trim() || null))}>
                  {t('om_handover.freeze_dossier')}
                </button>
              </div>
            )}
            {b.status !== 'OPEN' && (
              <button type="button" data-testid="om-handover-apply-assets"
                onClick={() => void act(() => applyHandoverAssets(b.id))}>
                {t('om_handover.apply_assets')}
              </button>
            )}
            {b.status === 'OPEN' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => saveHandoverReadiness(b.id, { kind: 'GO_NO_GO', decision: 'GO', reason }))}>
                  GO
                </button>
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => saveHandoverReadiness(b.id, { kind: 'GO_NO_GO', decision: 'NO_GO', reason }))}>
                  NO_GO
                </button>
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => finalizeHandoverBatch(b.id, reason))}>
                  {t('om_handover.finalize')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="card space-y-2 p-4" data-testid="om-pm-templates">
        <h2 className="font-bold">{t('om_handover.pm_templates')}</h2>
        {(pmTemplates.data?.items ?? []).filter((x) => x.active).map((x) => (
          <p key={x.id} className="text-sm">
            {x.asset_type} · {x.title} · {x.interval_days}d · {x.priority}{' '}
            <button type="button" onClick={() => void act(async () => {
              await deleteOmPmTemplate(x.id);
              await qc.invalidateQueries({ queryKey: ['om-handover', 'pm-templates'] });
            })}>{t('om_handover.pm_delete')}</button>
          </p>
        ))}
        <div className="grid gap-2 md:grid-cols-4">
          <label className="block text-sm">{t('om_handover.pm_asset_type')}
            <input className="input w-full" value={pm.asset_type}
              onChange={(e) => setPm({ ...pm, asset_type: e.target.value })} /></label>
          <label className="block text-sm">{t('om_handover.pm_title')}
            <input className="input w-full" value={pm.title}
              onChange={(e) => setPm({ ...pm, title: e.target.value })} /></label>
          <label className="block text-sm">{t('om_handover.pm_interval_days')}
            <input className="input w-full" type="number" min={1} max={3650} value={pm.interval_days}
              onChange={(e) => setPm({ ...pm, interval_days: Number(e.target.value) })} /></label>
          <label className="block text-sm">{t('om_handover.pm_priority')}
            <select className="input w-full" value={pm.priority}
              onChange={(e) => setPm({ ...pm, priority: e.target.value })}>
              {['P1', 'P2', 'P3', 'P4'].map((x) => <option key={x} value={x}>{x}</option>)}
            </select></label>
        </div>
        <button type="button" data-testid="om-pm-template-add"
          disabled={!pm.asset_type.trim() || pm.title.trim().length < 3}
          onClick={() => void act(async () => {
            await saveOmPmTemplate({ ...pm, skills: [], checklist: [], active: true });
            await qc.invalidateQueries({ queryKey: ['om-handover', 'pm-templates'] });
          })}>{t('om_handover.pm_add')}</button>
        {settings.data && (
          <div className="flex flex-wrap gap-4 text-sm">
            {(['create_assets', 'create_pm_plans'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="checkbox" checked={settings.data[k]}
                  disabled={reason.trim().length < 3 || saveSettings.isPending}
                  onChange={(e) => void act(() => saveSettings.mutateAsync({
                    version: settings.data.version, reason, enabled: settings.data.enabled,
                    dlp_alert_days: settings.data.dlp_alert_days, dlp_months: settings.data.dlp_months,
                    hypercare_days: settings.data.hypercare_days,
                    readiness_threshold: settings.data.readiness_threshold,
                    require_go_no_go: settings.data.require_go_no_go,
                    require_dossier: settings.data.require_dossier,
                    create_assets: settings.data.create_assets,
                    create_pm_plans: settings.data.create_pm_plans,
                    [k]: e.target.checked,
                  }))} />
                {t(`om_handover.${k}`)}
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
