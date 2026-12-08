import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSecurityOptions, useSetSecurityOptions } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type Draft = { scan: boolean; csp: boolean };

/**
 * Settings, Security, Scan and page policy (migration 1121, contract 0.15.1121): the upload malware scan and the Content-Security-Policy are options (the scan is off by default, the page policy is enforced by default).
 * Off for the page policy means report-only; on flips the served header on this server within a few seconds (the systemd policy unit applies it). Everyone reads the state; only a System Admin changes it, with a reason
 * and a step-up, and the change is audited. Turning an option off is as easy as turning it on.
 */
export function SecurityOptions() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSecurityOptions(), set = useSetSecurityOptions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="secopt-loading" />;
  const cur = q.data;
  const v = draft ?? { scan: cur.malware_scan, csp: cur.csp_enforce };
  const dirty = v.scan !== cur.malware_scan || v.csp !== cur.csp_enforce;
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const onWord = (b: boolean) => t(b ? 'locks.on' : 'locks.off');
  const rows: { key: keyof Draft; id: 'scan' | 'csp'; usable: boolean; unusable?: string }[] = [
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
      <p className="text-xs text-mute" data-testid="secopt-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('secopt.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="secopt-readonly">{t('secopt.readonly')}</p>
        : <button className="btn btn-accent" data-testid="secopt-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="secopt-dialog" title={t('secopt.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, malware_scan: v.scan, csp_enforce: v.csp, reason },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="secopt-confirm">
            {t('secopt.confirm', { scan: onWord(v.scan), csp: onWord(v.csp) })}
          </p>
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
