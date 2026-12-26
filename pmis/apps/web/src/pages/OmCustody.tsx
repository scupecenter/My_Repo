import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ASSET_CLASSES, useAssignAssetIdentity,
  useCustodyHistory, useCustodyState, useOmCustodyView, useRecordCustody,
  useSetSiteHierarchy, useSiteCmdb, useSiteHierarchy,
  type AssetClass, type CustodyPhase, type CustodyVerification, type NodeClass,
} from '@/api/omCustody';

/**
 * /om/custody (999721, O&M PR2): Site Hub hierarchy (parent/root/node_class/
 * customer) and the append-only custody ledger per site + discipline, both
 * axes (contract owner, operational custody) with the latest state shown.
 * Legacy sites read LEGACY_UNVERIFIED / DELIVERY until a verified transfer.
 * Off by default in Settings (`om.enabled`); the database doors decide.
 */
export function OmCustody() {
  const { t } = useTranslation();
  const view = useOmCustodyView();
  const [siteId, setSiteId] = useState('');
  const [loaded, setLoaded] = useState<string | null>(null);
  const [discipline, setDiscipline] = useState('all');
  const hierarchy = useSiteHierarchy(loaded);
  const state = useCustodyState(loaded, discipline);
  const history = useCustodyHistory(loaded, discipline);
  const cmdb = useSiteCmdb(loaded);
  const setHierarchy = useSetSiteHierarchy(loaded ?? '');
  const record = useRecordCustody(loaded ?? '');
  const assignIdentity = useAssignAssetIdentity(loaded ?? '');
  const [assetId, setAssetId] = useState('');
  const [serialId, setSerialId] = useState('');
  const [parentAssetId, setParentAssetId] = useState('');
  const [assetClass, setAssetClass] = useState<AssetClass | ''>('');
  const [criticality, setCriticality] = useState<'' | 'critical' | 'high' | 'medium' | 'low'>('');
  const [parentId, setParentId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [nodeClass, setNodeClass] = useState<NodeClass>('site');
  const [verify, setVerify] = useState(false);
  const [contractOwner, setContractOwner] = useState('');
  const [operational, setOperational] = useState('');
  const [phase, setPhase] = useState<CustodyPhase>('DELIVERY');
  const [verification, setVerification] = useState<CustodyVerification>('LEGACY_UNVERIFIED');
  const [evidence, setEvidence] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); } catch (e) {
      setError(e instanceof Error ? e.message : t('om_custody.failed'));
    }
  };

  if (view.data && !view.data.enabled) {
    return (
      <div className="card mx-auto mt-10 w-[min(560px,94vw)] space-y-2 p-5" data-testid="om-custody-off">
        <h1 className="text-lg font-bold">{t('om_custody.title')}</h1>
        <p className="text-sm text-mute">{t('om_custody.off')}</p>
      </div>
    );
  }

  const h = hierarchy.data;
  const s = state.data;
  const disciplines = view.data?.custody.disciplines ?? ['all'];
  return (
    <div className="space-y-4 p-4" data-testid="om-custody">
      <h1 className="text-lg font-bold">{t('om_custody.title')}</h1>
      <p className="text-sm text-mute">{t('om_custody.note')}</p>
      {error && <p className="text-sm" role="alert">{error}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          {t('om_custody.site_id')}
          <input className="input w-80" value={siteId} onChange={(e) => setSiteId(e.target.value)} />
        </label>
        <label className="block text-sm">
          {t('om_custody.discipline')}
          <select className="input" value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
            {disciplines.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <button type="button" disabled={!siteId.trim()}
          onClick={() => setLoaded(siteId.trim())}>{t('om_custody.load')}</button>
      </div>

      {h && (
        <div className="card space-y-2 p-4">
          <h2 className="font-bold">{h.site_code} · {h.node_class}</h2>
          <p className="text-sm">
            {t('om_custody.parent')}: {h.parent_site_id ?? '—'} ·{' '}
            {t('om_custody.root')}: {h.root_site_id} ·{' '}
            {t('om_custody.customer')}: {h.effective_customer_id ?? '—'} ·{' '}
            {h.hierarchy_verification} · {h.om_custody_phase}
          </p>
          <p className="text-sm text-mute">
            {t('om_custody.children')}: {h.children.map((c) => `${c.site_code} (${c.node_class})`).join(', ') || '—'}
          </p>
        </div>
      )}

      {s && (
        <div className="card space-y-2 p-4">
          <h2 className="font-bold">{t('om_custody.current')} · {s.discipline}</h2>
          <p className="text-sm">
            {t('om_custody.contract_owner')}: {s.contract_owner_party_id ?? '—'} ·{' '}
            {t('om_custody.operational_custody')}: {s.operational_custody_party_id ?? '—'} ·{' '}
            {s.custody_phase} · {s.verification}
            {s.is_default ? ' · LEGACY_UNVERIFIED' : ''}
          </p>
          <p className="text-sm text-mute">
            {t('om_custody.history')}: {(history.data?.items ?? []).map((x) =>
              `${x.effective_at} ${x.custody_phase}/${x.verification}`).join(' · ') || '—'}
          </p>
        </div>
      )}

      {cmdb.data && (
        <div className="card space-y-2 p-4" data-testid="om-cmdb">
          <h2 className="font-bold">{t('om_custody.cmdb')}</h2>
          <p className="text-sm text-mute">
            {t('om_custody.cmdb_unmatched')}: {cmdb.data.unmatched.site_unmatched} / {cmdb.data.unmatched.serial_unmatched}
            {cmdb.data.tree.cyclic.length ? ` · ${t('om_custody.cmdb_cyclic')}: ${cmdb.data.tree.cyclic.length}` : ''}
          </p>
          <ul className="space-y-1 text-sm">
            {cmdb.data.tree.order.map((id) => {
              const a = cmdb.data.assets.find((x) => x.id === id);
              if (!a) return null;
              return (
                <li key={a.id}>
                  {a.code} · {a.title_en}
                  {a.asset_class ? ` · ${a.asset_class}` : ''}
                  {a.criticality ? ` · ${a.criticality}` : ''}
                  {a.parent_asset_id ? ` · ${t('om_custody.cmdb_parent')}: ${a.parent_asset_id}` : ''}
                </li>);
            })}
          </ul>
            <h3 className="font-bold">{t('om_custody.cmdb_assign')}</h3>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="block text-sm">{t('om_custody.cmdb_asset')}
                <select className="input w-full" value={assetId}
                  onChange={(e) => setAssetId(e.target.value)}>
                  <option value="">{t('om_custody.cmdb_none')}</option>
                  {cmdb.data.assets.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} · {a.title_en}</option>))}
                </select></label>
              <label className="block text-sm">{t('om_custody.cmdb_serial')}
                <input className="input w-full" value={serialId}
                  onChange={(e) => setSerialId(e.target.value)} /></label>
              <label className="block text-sm">{t('om_custody.cmdb_parent')}
                <select className="input w-full" value={parentAssetId}
                  onChange={(e) => setParentAssetId(e.target.value)}>
                  <option value="">{t('om_custody.cmdb_none')}</option>
                  {cmdb.data.assets.filter((a) => a.id !== assetId).map((a) => (
                    <option key={a.id} value={a.id}>{a.code} · {a.title_en}</option>))}
                </select></label>
              <label className="block text-sm">{t('om_custody.cmdb_class')}
                <select className="input w-full" value={assetClass}
                  onChange={(e) => setAssetClass(e.target.value as AssetClass | '')}>
                  <option value="">{t('om_custody.cmdb_none')}</option>
                  {ASSET_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select></label>
              <label className="block text-sm">{t('om_custody.cmdb_criticality')}
                <select className="input w-full" value={criticality}
                  onChange={(e) => setCriticality(
                    e.target.value as '' | 'critical' | 'high' | 'medium' | 'low')}>
                  <option value="">{t('om_custody.cmdb_none')}</option>
                  {(['critical', 'high', 'medium', 'low'] as const).map((c) => (
                    <option key={c} value={c}>{c}</option>))}
                </select></label>
            </div>
            <button type="button" disabled={!assetId || reason.trim().length < 3}
              onClick={() => void act(() => assignIdentity.mutateAsync({
                asset_id: assetId,
                warehouse_serial_id: serialId.trim() || null,
                parent_asset_id: parentAssetId || null,
                asset_class: assetClass || null,
                criticality: criticality || null,
                reason,
              }))}>{t('om_custody.save')}</button>
          </div>
        )}

      {loaded && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card space-y-2 p-4">
            <h2 className="font-bold">{t('om_custody.set_hierarchy')}</h2>
            <label className="block text-sm">{t('om_custody.parent')}
              <input className="input w-full" value={parentId}
                onChange={(e) => setParentId(e.target.value)} /></label>
            <label className="block text-sm">{t('om_custody.customer')}
              <input className="input w-full" value={customerId}
                onChange={(e) => setCustomerId(e.target.value)} /></label>
            <label className="block text-sm">{t('om_custody.node_class')}
              <select className="input w-full" value={nodeClass}
                onChange={(e) => setNodeClass(e.target.value as NodeClass)}>
                {(['root', 'branch', 'site', 'sub_site'] as NodeClass[]).map((n) => (
                  <option key={n} value={n}>{n}</option>))}
              </select></label>
            <label className="block text-sm">
              <input type="checkbox" checked={verify}
                onChange={(e) => setVerify(e.target.checked)} /> {t('om_custody.verify')}
            </label>
            <button type="button" disabled={reason.trim().length < 3}
              onClick={() => void act(() => setHierarchy.mutateAsync({
                parent_site_id: parentId.trim() || null,
                node_class: parentId.trim() ? nodeClass : 'root',
                customer_id: customerId.trim() || null, verify, reason,
              }))}>{t('om_custody.save')}</button>
          </div>
          <div className="card space-y-2 p-4">
            <h2 className="font-bold">{t('om_custody.record')}</h2>
            <label className="block text-sm">{t('om_custody.contract_owner')}
              <input className="input w-full" value={contractOwner}
                onChange={(e) => setContractOwner(e.target.value)} /></label>
            <label className="block text-sm">{t('om_custody.operational_custody')}
              <input className="input w-full" value={operational}
                onChange={(e) => setOperational(e.target.value)} /></label>
            <label className="block text-sm">{t('om_custody.phase')}
              <select className="input w-full" value={phase}
                onChange={(e) => setPhase(e.target.value as CustodyPhase)}>
                {(['DELIVERY', 'OM', 'HANDED_BACK'] as CustodyPhase[]).map((n) => (
                  <option key={n} value={n}>{n}</option>))}
              </select></label>
            <label className="block text-sm">{t('om_custody.verification')}
              <select className="input w-full" value={verification}
                onChange={(e) => setVerification(e.target.value as CustodyVerification)}>
                {(['LEGACY_UNVERIFIED', 'VERIFIED', 'DISPUTED'] as CustodyVerification[]).map((n) => (
                  <option key={n} value={n}>{n}</option>))}
              </select></label>
            <label className="block text-sm">{t('om_custody.evidence')}
              <input className="input w-full" value={evidence}
                onChange={(e) => setEvidence(e.target.value)} /></label>
            <button type="button" disabled={reason.trim().length < 3}
              onClick={() => void act(() => record.mutateAsync({
                discipline,
                contract_owner_party_id: contractOwner.trim() || null,
                operational_custody_party_id: operational.trim() || null,
                custody_phase: phase, verification,
                evidence_ref: evidence.trim() || null, supersedes_id: null, reason,
              }))}>{t('om_custody.save')}</button>
          </div>
        </div>
      )}
      {loaded && (
        <label className="block text-sm">{t('om_custody.reason')}
          <input className="input w-full" value={reason}
            onChange={(e) => setReason(e.target.value)} /></label>
      )}
    </div>
  );
}
