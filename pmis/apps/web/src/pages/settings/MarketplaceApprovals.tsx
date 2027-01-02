import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import {
  useApplyMarketplaceRequest, useCreateMarketplaceRequest, useDecideMarketplaceRequest, useMarketplaceApprovals, useMarketplaceReleases,
  useMarketplaceRequests, useRecordMarketplaceReleasePackage, useRescanMarketplaceRelease, useSaveMarketplaceApprovals, useSetMarketplaceReleaseEnabled, useWithdrawMarketplaceRequest,
  type MarketplaceRelease, type MarketplaceRequest,
} from '@/api/marketplaceApprovals';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { Select } from '@/components/ui/Select';

const ACTIONS = ['install', 'remove', 'suspend', 'resume', 'rollback'] as const;
type Dlg =
  | { t: 'settings' }
  | { t: 'new' }
  | { t: 'decide'; req: MarketplaceRequest; approve: boolean }
  | { t: 'withdraw'; req: MarketplaceRequest }
  | { t: 'release' }
  | { t: 'rescan'; rel: MarketplaceRelease }
  | { t: 'enable'; rel: MarketplaceRelease; enabled: boolean };

/**
 * Settings, Screens, Marketplace approvals (FT-32 PART 2, contract 0.15.5073): the approval workflow of the App Marketplace with role separation
 * (requester, approver-applier; no separate installer role), request expiry and withdrawal, and the release records with the scan record (fingerprint, result, date), the
 * compatibility check and the recorded rollback. The database enforces every rule; this screen shows who did what and offers only the steps the
 * (requester, approver, installer), request expiry and withdrawal, and the release records with the scan record (fingerprint, result, date), the
 * compatibility check and the recorded rollback. A release is recorded only by uploading its package: the server hashes and scans the
 * bytes and derives the verdict (item 7), and a held package can be re-scanned. The database enforces every rule; this screen shows who did what and offers only the steps the
 * caller may take. Every change has a reason and an audit row.
 */
export function MarketplaceApprovals() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const settings = useMarketplaceApprovals();
  const reqs = useMarketplaceRequests();
  const rels = useMarketplaceReleases();
  const saveSettings = useSaveMarketplaceApprovals();
  const create = useCreateMarketplaceRequest();
  const withdraw = useWithdrawMarketplaceRequest();
  const decide = useDecideMarketplaceRequest();
  const apply = useApplyMarketplaceRequest();
  const record = useRecordMarketplaceReleasePackage();
  const rescan = useRescanMarketplaceRelease();
  const setEnabled = useSetMarketplaceReleaseEnabled();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [ttl, setTtl] = useState('30');
  const [alerts, setAlerts] = useState(true);
  const [retention, setRetention] = useState('365');
  const [cardKey, setCardKey] = useState('');
  const [action, setAction] = useState<(typeof ACTIONS)[number]>('install');
  const [note, setNote] = useState('');
  const [releaseId, setReleaseId] = useState('');
  const [rCard, setRCard] = useState('');
  const [rVersion, setRVersion] = useState('');
  const [rFile, setRFile] = useState<File | null>(null);
  const [rMin, setRMin] = useState('');
  const [rMax, setRMax] = useState('');
  const [rLog, setRLog] = useState('');
  const [rLogAr, setRLogAr] = useState('');
  const [rUrl, setRUrl] = useState('');
  const [rResult, setRResult] = useState('');
  const [rDepends, setRDepends] = useState('');
  const [rConflicts, setRConflicts] = useState('');
  const [rSnapshot, setRSnapshot] = useState('');
  const [lastScan, setLastScan] = useState<{ card: string; version: string; scan_status: string; fingerprint: string } | null>(null);
  if (!settings.data) return <QueryFallback queries={[settings]} testid="mpa-loading" />;
  const s = settings.data;
  const isAdmin = me.data?.is_system_admin === true;
  const myId = me.data?.user.id;
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const when = (iso: string | null) => (iso ? fmtDateTime(iso, i18n.language) : '');
  const requests = reqs.data ?? [];
  const releases = rels.data ?? [];

  const openSettings = () => { setTtl(String(s.request_ttl_days)); setAlerts(s.alerts); setRetention(String(s.retention_days)); setDlg({ t: 'settings' }); };
  const openNew = () => { setCardKey(''); setAction('install'); setNote(''); setReleaseId(''); setDlg({ t: 'new' }); };
  const openRelease = () => { setRCard(''); setRVersion(''); setRFp(''); setRScan('scan_pending'); setRMin(''); setRMax(''); setRLog(''); setRLogAr(''); setRUrl(''); setRResult(''); setDlg({ t: 'release' }); };
  const openRelease = () => { setRCard(''); setRVersion(''); setRFile(null); setRMin(''); setRMax(''); setRLog(''); setRLogAr(''); setRDepends(''); setRConflicts(''); setRSnapshot(''); setDlg({ t: 'release' }); };
  const listOf = (x: string) => { const v = x.split(',').map((y) => y.trim()).filter(Boolean); return v.length ? v : null; };
  const snapshot = (): Record<string, unknown> | null | undefined => {
    if (!rSnapshot.trim()) return null;
    try { const v = JSON.parse(rSnapshot) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined; }
    catch { return undefined; }
  };
  const compatOk = (x: string) => !x.trim() || /^0\.15\.[0-9]+$/.test(x.trim());
  const releaseBad = !/^[a-z]+:[a-z0-9_.-]{1,79}$/.test(rCard.trim()) || !rVersion.trim() || rVersion.trim().length > 40
    || !rFile || !compatOk(rMin) || !compatOk(rMax) || snapshot() === undefined;

  return (
    <div className="space-y-3" data-testid="page-mpa">
      <section className="card space-y-2 p-4" data-testid="mpa-settings">
        <h2 className="font-bold">{t('mpa.title')}</h2>
        <p className="text-sm text-mute">{t('mpa.note')}</p>
        <p className="text-sm" data-testid="mpa-settings-line">{t('mpa.settings_line', { days: s.request_ttl_days, alerts: s.alerts ? t('mpa.on') : t('mpa.off'), keep: s.retention_days })}</p>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <button type="button" className="btn px-2 py-1 text-xs" data-testid="mpa-settings-edit" onClick={openSettings}>{t('mpa.edit_settings')}</button>}
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="mpa-new" onClick={openNew}>{t('mpa.new_request')}</button>
        </div>
      </section>

      <section className="card space-y-2 p-4" data-testid="mpa-requests">
        <h3 className="font-bold">{t('mpa.requests')}</h3>
        {requests.length === 0 ? <p className="text-sm text-mute" data-testid="mpa-requests-empty">{t('mpa.requests_empty')}</p> : (
          <ul className="space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="rounded border border-line p-2 text-sm" data-testid={`mpa-req-${r.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{t(`mpa.action_${r.action}`)} · {r.card_key}</span>
                  <span className="chip" data-testid={`mpa-req-status-${r.id}`}>{t(`mpa.status_${r.status}`)}</span>
                </div>
                <p className="text-xs text-mute" data-testid={`mpa-req-roles-${r.id}`}>
                  {t('mpa.role_requester', { who: r.requester_name })}
                  {r.decider_name && ` · ${t('mpa.role_approver', { who: r.decider_name })}`}
                  {r.applier_name && ` · ${t('mpa.role_installer', { who: r.applier_name })}`}
                </p>
                <p className="text-xs text-mute">{t('mpa.created', { at: when(r.created_at) })}{r.status === 'open' && ` · ${t('mpa.expires', { at: when(r.expires_at) })}`}</p>
                {r.note && <p className="text-xs">{r.note}</p>}
                {r.decision_reason && <p className="text-xs text-mute">{t('mpa.reason_line', { why: r.decision_reason })}</p>}
                <div className="mt-1 flex flex-wrap gap-2">
                  {r.status === 'open' && myId === r.requested_by && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mpa-withdraw-${r.id}`} onClick={() => setDlg({ t: 'withdraw', req: r })}>{t('mpa.withdraw')}</button>}
                  {r.status === 'open' && isAdmin && myId !== r.requested_by && (
                    <>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mpa-approve-${r.id}`} onClick={() => setDlg({ t: 'decide', req: r, approve: true })}>{t('mpa.approve')}</button>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mpa-decline-${r.id}`} onClick={() => setDlg({ t: 'decide', req: r, approve: false })}>{t('mpa.decline')}</button>
                    </>
                  )}
                  {r.status === 'approved' && isAdmin && myId !== r.requested_by && myId !== r.decided_by && (
                    <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid={`mpa-apply-${r.id}`} disabled={apply.isPending}
                      onClick={() => apply.mutate({ id: r.id, version: r.row_version }, { onSuccess: () => toast(t('settings.audited')) })}>{t('mpa.apply')}</button>
                  )}
                  {r.status === 'approved' && isAdmin && (myId === r.requested_by || myId === r.decided_by) && <span className="text-xs text-mute" data-testid={`mpa-separation-${r.id}`}>{t('mpa.separation')}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {apply.isError && <p role="alert" className="text-sm text-lateInk" data-testid="mpa-apply-error">{errText(apply.error, t)}</p>}
      </section>

      <section className="card space-y-2 p-4" data-testid="mpa-releases">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">{t('mpa.releases')}</h3>
          {isAdmin && <button type="button" className="btn px-2 py-1 text-xs" data-testid="mpa-release-new" onClick={openRelease}>{t('mpa.record_release')}</button>}
        </div>
        {lastScan && <p className="text-sm" data-testid="mpa-last-scan">{t('mpa.last_scan', { card: lastScan.card, version: lastScan.version, status: t(`mpa.${lastScan.scan_status}`), fp: lastScan.fingerprint })}</p>}
        {releases.length === 0 ? <p className="text-sm text-mute" data-testid="mpa-releases-empty">{t('mpa.releases_empty')}</p> : (
          <ul className="space-y-2">
            {releases.map((r) => (
              <li key={r.id} className="rounded border border-line p-2 text-sm" data-testid={`mpa-rel-${r.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{r.card_key} · {r.version}</span>
                  <span className="flex gap-1">
                    <span className="chip" data-testid={`mpa-rel-scan-${r.id}`}>{t(`mpa.${r.scan_status}`)}</span>
                    <span className="chip" data-testid={`mpa-rel-enabled-${r.id}`}>{r.enabled ? t('mpa.on') : t('mpa.off')}</span>
                  </span>
                </div>
                <p className="text-xs text-mute" data-testid={`mpa-rel-fp-${r.id}`}>{t('mpa.fingerprint', { fp: r.fingerprint ?? t('common.none') })}{r.scanned_at && ` · ${t('mpa.scanned', { at: when(r.scanned_at) })}`}</p>
                {r.scan_result && <p className="text-xs text-mute">{r.scan_result}</p>}
                {(r.compat_min || r.compat_max) && <p className="text-xs text-mute">{t('mpa.range', { min: r.compat_min ?? '-', max: r.compat_max ?? '-' })}</p>}
                {(i18n.language.startsWith('ar') ? r.changelog_ar : r.changelog_en) && <p className="text-xs">{i18n.language.startsWith('ar') ? r.changelog_ar : r.changelog_en}</p>}
                {!r.compatible && <p className="text-xs text-lateInk" data-testid={`mpa-rel-incompat-${r.id}`}>{t('mpa.incompatible', { why: r.compat_reasons.join(' ') })}</p>}
                {isAdmin && (
                  <span className="mt-1 flex flex-wrap gap-2">
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mpa-rel-toggle-${r.id}`} onClick={() => setDlg({ t: 'enable', rel: r, enabled: !r.enabled })}>{r.enabled ? t('mpa.disable') : t('mpa.enable')}</button>
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mpa-rel-rescan-${r.id}`} onClick={() => setDlg({ t: 'rescan', rel: r })}>{t('mpa.rescan')}</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {dlg?.t === 'settings' && (
        <FormDialog open onClose={close} testid="mpa-settings-dialog" title={t('mpa.edit_settings')} busy={saveSettings.isPending} error={saveSettings.isError ? errText(saveSettings.error, t) : null}
          onSubmit={(reason) => saveSettings.mutate({ version: s.version, body: { request_ttl_days: Number(ttl), alerts, retention_days: Number(retention), reason } }, { onSuccess: done })}>
          <label className="block text-sm">{t('mpa.ttl')}<input className="input w-full" type="number" min={1} max={365} value={ttl} onChange={(e) => setTtl(e.target.value)} data-testid="mpa-ttl" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} data-testid="mpa-alerts" />{t('mpa.alerts')}</label>
          <label className="block text-sm">{t('mpa.retention')}<input className="input w-full" type="number" min={30} max={3650} value={retention} onChange={(e) => setRetention(e.target.value)} data-testid="mpa-retention" /></label>
        </FormDialog>
      )}

      {dlg?.t === 'new' && (
        <FormDialog open onClose={close} testid="mpa-new-dialog" withReason={false} title={t('mpa.new_request')} busy={create.isPending} error={create.isError ? errText(create.error, t) : null}
          disabled={!cardKey.trim() || (action === 'rollback' && !releaseId)}
          onSubmit={() => create.mutate({ card_key: cardKey.trim(), action, note: note.trim() || null, release_id: action === 'rollback' ? releaseId : null }, { onSuccess: () => { toast(t('mpa.requested')); close(); } })}>
          <label className="block text-sm">{t('mpa.card_key')}<input className="input w-full" value={cardKey} placeholder="switch:weather" onChange={(e) => setCardKey(e.target.value)} data-testid="mpa-card-key" /></label>
          <label className="block text-sm">{t('mpa.action')}
            <Select className="input w-full" value={action} onChange={(e) => setAction(e.target.value as (typeof ACTIONS)[number])} data-testid="mpa-action">
              {ACTIONS.map((a) => <option key={a} value={a}>{t(`mpa.action_${a}`)}</option>)}
            </Select>
          </label>
          {action === 'rollback' && (
            <label className="block text-sm">{t('mpa.rollback_to')}
              <Select className="input w-full" value={releaseId} onChange={(e) => setReleaseId(e.target.value)} data-testid="mpa-release-pick">
                <option value="">{t('mpa.pick_release')}</option>
                {releases.filter((r) => !cardKey.trim() || r.card_key === cardKey.trim()).map((r) => <option key={r.id} value={r.id}>{r.card_key} · {r.version}</option>)}
              </Select>
            </label>
          )}
          <label className="block text-sm">{t('mpa.note_label')}<input className="input w-full" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid="mpa-note" /></label>
        </FormDialog>
      )}

      {dlg?.t === 'withdraw' && (
        <FormDialog open onClose={close} testid="mpa-withdraw-dialog" withReason={false} title={t('mpa.withdraw')} busy={withdraw.isPending} error={withdraw.isError ? errText(withdraw.error, t) : null}
          onSubmit={() => withdraw.mutate({ id: dlg.req.id }, { onSuccess: () => { toast(t('mpa.withdrawn')); close(); } })} />
      )}

      {dlg?.t === 'decide' && (
        <FormDialog open onClose={close} testid="mpa-decide-dialog" title={dlg.approve ? t('mpa.approve') : t('mpa.decline')} busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          onSubmit={(reason) => decide.mutate({ id: dlg.req.id, version: dlg.req.row_version, approve: dlg.approve, reason }, { onSuccess: done })} />
      )}

      {dlg?.t === 'release' && (
        <FormDialog open onClose={close} testid="mpa-release-dialog" title={t('mpa.record_release')} busy={record.isPending} error={record.isError ? errText(record.error, t) : null}
          disabled={!rCard.trim() || !rVersion.trim() || (rCard.trim().startsWith('mobile:') && !/^https:\/\/\S+$/.test(rUrl.trim())) || (rUrl.trim() !== '' && !/^https:\/\/\S+$/.test(rUrl.trim()))}
          onSubmit={(reason) => record.mutate({ card_key: rCard.trim(), version: rVersion.trim(), fingerprint: rFp.trim() || null, compat_min: rMin.trim() || null, compat_max: rMax.trim() || null, changelog_en: [rUrl.trim(), rLog.trim()].filter(Boolean).join('\n') || null, changelog_ar: [rUrl.trim(), rLogAr.trim()].filter(Boolean).join('\n') || null, scan_status: rScan, scan_result: rResult.trim() || null, scanned_at: rScan === 'scan_pending' ? null : new Date().toISOString(), reason }, { onSuccess: done })}>
          <label className="block text-sm">{t('mpa.card_key')}<input className="input w-full" value={rCard} list="mpa-card-keys" onChange={(e) => setRCard(e.target.value)} data-testid="mpa-r-card" /></label>
          <datalist id="mpa-card-keys"><option value="mobile:connect-mobile-android" /><option value="mobile:connect-mobile-ios" /></datalist>
          <label className="block text-sm">{t('mpa.download_url')}<input className="input w-full" value={rUrl} placeholder="https://…" onChange={(e) => setRUrl(e.target.value)} data-testid="mpa-r-url" /></label>
          disabled={releaseBad}
          onSubmit={(reason) => record.mutate({
            file: rFile!,
            meta: {
              card_key: rCard.trim(), version: rVersion.trim(),
              compat_min: rMin.trim() || null, compat_max: rMax.trim() || null,
              changelog_en: rLog.trim() || null, changelog_ar: rLogAr.trim() || null,
              depends_on: listOf(rDepends), conflicts: listOf(rConflicts),
              settings_snapshot: snapshot() ?? null, reason,
            },
          }, { onSuccess: (r) => { setLastScan({ card: rCard.trim(), version: rVersion.trim(), scan_status: r.scan_status, fingerprint: r.fingerprint }); done(); } })}>
          <p className="text-sm text-mute">{t('mpa.package_note')}</p>
          <label className="block text-sm">{t('mpa.card_key')}<input className="input w-full" value={rCard} placeholder="switch:weather" onChange={(e) => setRCard(e.target.value)} data-testid="mpa-r-card" /></label>
          <label className="block text-sm">{t('mpa.version')}<input className="input w-full" value={rVersion} onChange={(e) => setRVersion(e.target.value)} data-testid="mpa-r-version" /></label>
          <label className="block text-sm">{t('mpa.fingerprint_label')}<input className="input w-full" value={rFp} placeholder="SHA-256" onChange={(e) => setRFp(e.target.value)} data-testid="mpa-r-fp" /></label>
          <label className="block text-sm">{t('mpa.scan')}
            <Select className="input w-full" value={rScan} onChange={(e) => setRScan(e.target.value as typeof rScan)} data-testid="mpa-r-scan">
              {(['scan_pending', 'scan_pass', 'scan_fail'] as const).map((x) => <option key={x} value={x}>{t(`mpa.${x}`)}</option>)}
            </Select>
          <label className="block text-sm">{t('mpa.package_file')}
            <input className="input w-full" type="file" onChange={(e) => setRFile(e.target.files?.[0] ?? null)} data-testid="mpa-r-file" />
          </label>
          {rFile && <p className="text-xs text-mute" data-testid="mpa-r-file-line">{t('mpa.package_line', { name: rFile.name, size: rFile.size })}</p>}
          <label className="block text-sm">{t('mpa.compat_min')}<input className="input w-full" value={rMin} placeholder="0.15.5000" onChange={(e) => setRMin(e.target.value)} data-testid="mpa-r-min" /></label>
          <label className="block text-sm">{t('mpa.compat_max')}<input className="input w-full" value={rMax} placeholder="0.15.5999" onChange={(e) => setRMax(e.target.value)} data-testid="mpa-r-max" /></label>
          <label className="block text-sm">{t('mpa.scan_result_label')}<input className="input w-full" maxLength={1000} value={rResult} onChange={(e) => setRResult(e.target.value)} data-testid="mpa-r-result" /></label>
          <label className="block text-sm">{t('mpa.changelog')}<input className="input w-full" maxLength={900} value={rLog} onChange={(e) => setRLog(e.target.value)} data-testid="mpa-r-log" /></label>
          <label className="block text-sm">{t('mpa.changelog_ar')}<input className="input w-full" maxLength={900} value={rLogAr} onChange={(e) => setRLogAr(e.target.value)} data-testid="mpa-r-log-ar" /></label>
          <label className="block text-sm">{t('mpa.changelog')}<input className="input w-full" maxLength={1000} value={rLog} onChange={(e) => setRLog(e.target.value)} data-testid="mpa-r-log" /></label>
          <label className="block text-sm">{t('mpa.changelog_ar')}<input className="input w-full" maxLength={1000} value={rLogAr} onChange={(e) => setRLogAr(e.target.value)} data-testid="mpa-r-log-ar" /></label>
          <label className="block text-sm">{t('mpa.depends_on')}<input className="input w-full" value={rDepends} placeholder="switch:weather, ui:avatars" onChange={(e) => setRDepends(e.target.value)} data-testid="mpa-r-depends" /></label>
          <label className="block text-sm">{t('mpa.conflicts')}<input className="input w-full" value={rConflicts} onChange={(e) => setRConflicts(e.target.value)} data-testid="mpa-r-conflicts" /></label>
          <label className="block text-sm">{t('mpa.settings_snapshot')}
            <textarea className="input w-full" rows={3} dir="ltr" value={rSnapshot} placeholder='{"ui.product_name":"..."}' onChange={(e) => setRSnapshot(e.target.value)} data-testid="mpa-r-snapshot" />
          </label>
          {snapshot() === undefined && <p role="alert" className="text-xs text-lateInk" data-testid="mpa-r-snapshot-invalid">{t('mpa.snapshot_invalid')}</p>}
        </FormDialog>
      )}

      {dlg?.t === 'rescan' && (
        <FormDialog open onClose={close} testid="mpa-rescan-dialog" title={t('mpa.rescan')} busy={rescan.isPending} error={rescan.isError ? errText(rescan.error, t) : null}
          onSubmit={(reason) => rescan.mutate({ id: dlg.rel.id, reason }, { onSuccess: (r) => { setLastScan({ card: dlg.rel.card_key, version: dlg.rel.version, scan_status: r.scan_status, fingerprint: dlg.rel.fingerprint ?? '' }); done(); } })}>
          <p className="text-sm text-mute">{t('mpa.rescan_note', { card: dlg.rel.card_key, version: dlg.rel.version })}</p>
        </FormDialog>
      )}

      {dlg?.t === 'enable' && (
        <FormDialog open onClose={close} testid="mpa-enable-dialog" title={dlg.enabled ? t('mpa.enable') : t('mpa.disable')} busy={setEnabled.isPending} error={setEnabled.isError ? errText(setEnabled.error, t) : null}
          onSubmit={(reason) => setEnabled.mutate({ id: dlg.rel.id, version: dlg.rel.row_version, enabled: dlg.enabled, reason }, { onSuccess: done })} />
      )}
    </div>
  );
}
