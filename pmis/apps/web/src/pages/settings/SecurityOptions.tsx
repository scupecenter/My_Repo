import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRescanSecurityOptions, useSecurityOptions, useSetSecurityOptions } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type Draft = { scan: boolean; csp: boolean; host: string; port: string; socket: string; timeout: string; failure: 'fail_closed' | 'fail_open';
  unscanned: 'block' | 'allow';
  excludedExt: string; excludedBytes: string; retroBatch: string; rescanSig: boolean; sigMinutes: string; alerts: boolean; retroNow: boolean };

/**
 * Settings, Security, Scan and page policy (migration 1121 + file protection item 1): the ClamAV upload scan is ON by default at install with full admin settings (host/port/socket, timeout, failure mode, exclusions, retro scan, signature-update rescan, alerts), the page policy is enforced by default. Files stored while the scan is off are unscanned, never clean.
 * Off for the page policy means report-only; on flips the served header on this server within a few seconds (the systemd policy unit applies it). Everyone reads the state; only a System Admin changes it, with a reason
 * and a step-up, and the change is audited. Turning an option off is as easy as turning it on.
 */
export function SecurityOptions() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSecurityOptions(), set = useSetSecurityOptions(), rescan = useRescanSecurityOptions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [rescanOpen, setRescanOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="secopt-loading" />;
  const cur = q.data;
  const base: Draft = { scan: cur.malware_scan, csp: cur.csp_enforce, host: cur.malware_host, port: String(cur.malware_port),
    socket: cur.malware_socket ?? '', timeout: String(cur.malware_timeout_ms), failure: cur.malware_failure_mode,
    unscanned: cur.malware_unscanned_download,
    excludedExt: cur.malware_excluded_extensions.join(', '), excludedBytes: String(cur.malware_excluded_max_bytes),
    retroBatch: String(cur.malware_retro_scan_batch), rescanSig: cur.malware_rescan_on_signature_update,
    sigMinutes: String(cur.malware_signature_check_minutes), alerts: cur.malware_alerts_enabled, retroNow: false };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const onWord = (b: boolean) => t(b ? 'locks.on' : 'locks.off');
  const rows: { key: 'scan' | 'csp'; id: 'scan' | 'csp'; usable: boolean; unusable?: string }[] = [
    { key: 'scan', id: 'scan', usable: cur.malware_scanner_installed, unusable: 'secopt.scan_not_installed' },
    { key: 'csp', id: 'csp', usable: true },
  ];
  return (
    <section className="card space-y-4 p-4" data-testid="page-security-options">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldAlert size={16} aria-hidden />{t('secopt.title')}</h2>
        <p className="text-sm text-mute">{t('secopt.note')}</p>
      </div>
      <div className="space-y-3">
        {rows.map((r) => (
          <label key={r.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid={`secopt-${r.id}`} checked={v[r.key]} disabled={ro} onChange={(e) => setDraft({ ...v, [r.key]: e.target.checked })} />
            <span>
              <span className="font-semibold">{t(`secopt.${r.id}`)}</span>
              {(r.id === 'scan' ? cur.malware_scan : cur.csp_enforce) && <span className="chip ms-2 bg-state-locked-bg text-state-locked-fg" data-testid={`secopt-${r.id}-in-force`}>{t('seclocks.in_force')}</span>}
              <span className="block text-xs text-mute">{t(`secopt.${r.id}_note`)}</span>
              {!r.usable && r.unusable && <span className="block text-xs text-mute" data-testid={`secopt-${r.id}-unusable`}>{t(r.unusable)}</span>}
            </span>
          </label>
        ))}
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-2" data-testid="secopt-clamav-settings">
        {([['host', 'secopt.host', 'text'], ['port', 'secopt.port', 'number'], ['socket', 'secopt.socket', 'text'], ['timeout', 'secopt.timeout', 'number'],
           ['excludedExt', 'secopt.excluded_ext', 'text'], ['excludedBytes', 'secopt.excluded_bytes', 'number'],
           ['retroBatch', 'secopt.retro_batch', 'number'], ['sigMinutes', 'secopt.sig_minutes', 'number']] as const).map(([k, label, type]) => (
          <label key={k} className="block">{t(label)}
            <input className="input mt-1 w-full" type={type} data-testid={`secopt-${k}`} value={v[k]} disabled={ro}
              onChange={(e) => setDraft({ ...v, [k]: e.target.value })} />
          </label>
        ))}
        <label className="block">{t('secopt.failure')}
          <select className="input mt-1 w-full" data-testid="secopt-failure" value={v.failure} disabled={ro}
            onChange={(e) => setDraft({ ...v, failure: e.target.value as Draft['failure'] })}>
            <option value="fail_closed">{t('secopt.failure_closed')}</option>
            <option value="fail_open">{t('secopt.failure_open')}</option>
          </select>
        </label>
        <label className="block">{t('secopt.unscanned_download')}
          <select className="input mt-1 w-full" data-testid="secopt-unscanned-download" value={v.unscanned} disabled={ro}
            onChange={(e) => setDraft({ ...v, unscanned: e.target.value as Draft['unscanned'] })}>
            <option value="block">{t('secopt.unscanned_block')}</option>
            <option value="allow">{t('secopt.unscanned_allow')}</option>
          </select>
          <span className="block text-xs text-mute">{t('secopt.unscanned_download_note')}</span>
        </label>
        {([['rescanSig', 'secopt.rescan_sig'], ['alerts', 'secopt.alerts'], ['retroNow', 'secopt.retro_now']] as const).map(([k, label]) => (
          <label key={k} className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" data-testid={`secopt-${k}`} checked={v[k]} disabled={ro}
              onChange={(e) => setDraft({ ...v, [k]: e.target.checked })} />
            <span>{t(label)}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-mute" data-testid="secopt-unscanned">{t('secopt.unscanned', { count: cur.malware_unscanned_count })}</p>
      <p className="text-xs text-mute" data-testid="secopt-counts">
        {t('secopt.counts', { clean: cur.scan_counts.clean, unscanned: cur.scan_counts.unscanned, pending: cur.scan_counts.pending_rescan,
          infected: cur.scan_counts.infected, due: cur.scan_counts.rescan_due, version: cur.scan_counts.signature_version ?? '—' })}
      </p>
      <p className="text-xs text-mute" data-testid="secopt-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('secopt.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="secopt-readonly">{t('secopt.readonly')}</p>
        : (
          <div className="flex gap-2">
            <button className="btn btn-accent" data-testid="secopt-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="secopt-scan-now" disabled={!cur.malware_scan || !cur.malware_scanner_installed} onClick={() => setRescanOpen(true)}>{t('secopt.scan_now')}</button>
          </div>
        )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="secopt-dialog" title={t('secopt.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, malware_scan: v.scan, csp_enforce: v.csp, reason,
            malware_host: v.host.trim(), malware_port: Number(v.port), malware_socket: v.socket.trim() || null,
            malware_timeout_ms: Number(v.timeout), malware_failure_mode: v.failure, malware_unscanned_download: v.unscanned,
            malware_excluded_extensions: v.excludedExt.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
            malware_excluded_max_bytes: Number(v.excludedBytes), malware_retro_scan_batch: Number(v.retroBatch),
            malware_rescan_on_signature_update: v.rescanSig, malware_signature_check_minutes: Number(v.sigMinutes),
            malware_alerts_enabled: v.alerts, malware_retro_scan_now: v.retroNow },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="secopt-confirm">
            {t('secopt.confirm', { scan: onWord(v.scan), csp: onWord(v.csp) })}
          </p>
        </FormDialog>
      )}
      {rescanOpen && (
        <FormDialog open onClose={() => setRescanOpen(false)} testid="secopt-rescan-dialog" title={t('secopt.scan_now')} busy={rescan.isPending} error={rescan.isError ? errText(rescan.error, t) : null}
          onSubmit={(reason) => rescan.mutate({ reason }, {
            onSuccess: (r) => {
              toast(t('secopt.scan_now_done', { done: r.done, infected: r.infected, pending: r.still_pending }));
              setRescanOpen(false);
            },
          })}>
          <p className="text-sm text-mute">{t('secopt.counts', { clean: cur.scan_counts.clean, unscanned: cur.scan_counts.unscanned, pending: cur.scan_counts.pending_rescan, infected: cur.scan_counts.infected, due: cur.scan_counts.rescan_due, version: cur.scan_counts.signature_version ?? '—' })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** The administrator notice: shown on every Settings screen to a System Admin while the upload scan or the page policy enforcement is off. Everyone else sees nothing. */
export function SecurityOptionsNotice() {
  const { t } = useTranslation();
  const q = useSecurityOptions();
  const d = q.data;
  if (!d || !d.can_edit || d.notices.length === 0) return null;
  return (
    <div role="status" className="mb-3 rounded border border-line p-3 text-sm" data-testid="secopt-notice">
      <p className="flex items-center gap-2 font-semibold"><ShieldAlert size={16} aria-hidden />{t('secopt.notice_title')}</p>
      <ul className="ms-6 list-disc">
        {d.notices.map((n) => <li key={n} data-testid={`secopt-notice-${n}`}>{t(`secopt.notice_${n}`)}</li>)}
      </ul>
      <Link className="underline" to="/admin/settings/security/options" data-testid="secopt-notice-link">{t('secopt.notice_link')}</Link>
    </div>
  );
}
