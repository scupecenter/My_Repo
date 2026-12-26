import { LoadingSkeleton } from './States';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Share2, Trash2 } from 'lucide-react';
import {
  useCreateShareLink, useRevokeShareLink, useSaveShareLinkSettings, useShareLinkKillSwitch,
  useShareLinks, useShareLinkSettings, type DashboardShareLink, type ShareAudience, type ShareTargetKind,
} from '@/api/dashboardShares';
import { useToast } from '@/components/Toast';
import { QrCode } from '@/components/TwoFactor';
import { Select } from '@/components/ui/Select';

/** The GET /dashboard parameters a share link may carry (contract 0.15.402). */
const SHARE_KEYS = ['ref_date', 'region_id', 'cluster_code', 'scenario', 'stream', 'view', 'exclude_overrides'] as const;

/** Portal project/party ids are UUIDs; anything else never reaches the API. */
export const isShareUuid = (v: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());

export const shareParamsOf = (sp: URLSearchParams): Record<string, string> =>
  Object.fromEntries(SHARE_KEYS.map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v !== ''));

/** Create-a-link dialog on the dashboard toolbar (owner decision 2026-11-26 00:51): the link opens the same view, read-only, after the opener's own sign-in. */
export function ShareDashboardButton({ sp, inMenu = false }: { sp: URLSearchParams; inMenu?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateShareLink();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [audience, setAudience] = useState<ShareAudience>('internal');
  const [projectId, setProjectId] = useState('');
  const [externalPartyId, setExternalPartyId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [maxViews, setMaxViews] = useState('');
  const shareSettings = useShareLinkSettings();
  const publicAllowed = shareSettings.data?.public_enabled === true && shareSettings.data?.kill_switch !== true
    && (shareSettings.data?.allowed_targets ?? []).includes('dashboard');
  // 999989 (item 24): a portal audience is offered only while its own switch
  // is on (off by default); prices/contacts are never sent for a portal link.
  const portalAudiences: ShareAudience[] = [
    ...(shareSettings.data?.customer_portal_enabled === true ? ['customer' as const] : []),
    ...(shareSettings.data?.regulator_portal_enabled === true ? ['regulator' as const] : []),
  ];
  const isPortal = audience !== 'internal';
  const portalIncomplete = isPortal && (passcode.length < 4 || !isShareUuid(projectId) || !isShareUuid(externalPartyId));
  const [made, setMade] = useState<{ url: string; audience: ShareAudience } | null>(null);
  const [copied, setCopied] = useState(false);
  const params = shareParamsOf(sp);

  const close = () => { setOpen(false); setMade(null); setLabel(''); setReason(''); setDays(30); setIsPublic(false); setAudience('internal'); setProjectId(''); setExternalPartyId(''); setPasscode(''); setMaxViews(''); };
  const submit = () => {
    create.mutate(
      { label: label.trim() || undefined, params, days, reason: reason.trim(),
        ...((isPublic || isPortal) ? { is_public: true, target_kind: 'dashboard' as const,
          ...(passcode ? { passcode } : {}),
          ...(maxViews ? { max_views: Number(maxViews) } : {}),
          ...(isPortal ? { audience, project_id: projectId.trim(),
            external_party_id: externalPartyId.trim(), allow_contacts: false, allow_prices: false } : {}) } : {}) },
      {
        onSuccess: (r) => setMade({ url: `${window.location.origin}${r.path}`, audience }),
        onError: () => toast(t('dashshare.create_failed')),
      },
    );
  };

  return (
    <>
      <button className={inMenu ? "btn justify-start" : "btn"} data-testid="dash-share-link" onClick={() => setOpen(true)}>
        <Share2 size={16} />
        {t('dashshare.share')}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={t('dashshare.share')} data-testid="dashshare-dialog">
          <div className="card w-full max-w-md space-y-3 p-4">
            <h2 className="text-lg font-semibold">{t('dashshare.title')}</h2>
            <p className="text-sm text-mute">{t('dashshare.hint')}</p>
            {!made ? (
              <>
                <label className="block text-sm font-semibold" htmlFor="dsh-label">{t('dashshare.label')}
                  <input id="dsh-label" data-testid="dashshare-label" className="input mt-1 w-full" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('dashshare.label_ph')} />
                </label>
                <label className="block text-sm font-semibold" htmlFor="dsh-days">{t('dashshare.days')}
                  <Select id="dsh-days" data-testid="dashshare-days" className="input mt-1 w-full" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                    {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t('dashshare.days_n', { n: d })}</option>)}
                  </Select>
                </label>
                {publicAllowed && (
                  <>
                    <label className="flex items-center gap-2 text-sm font-semibold" htmlFor="dsh-public">
                      <input id="dsh-public" data-testid="dashshare-public" type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
                      {t('dashshare.public')}
                    </label>
                    {isPublic && <p className="text-sm text-mute">{t('dashshare.public_hint')}</p>}
                    {isPublic && portalAudiences.length > 0 && (
                      <label className="block text-sm font-semibold" htmlFor="dsh-audience">{t('dashshare.audience')}
                        <Select id="dsh-audience" data-testid="dashshare-audience" className="input mt-1 w-full" value={audience}
                          onChange={(e) => setAudience(e.target.value as ShareAudience)}>
                          <option value="internal">{t('dashshare.audience_internal')}</option>
                          {portalAudiences.map((a) => (
                            <option key={a} value={a}>{t(`dashshare.audience_${a}`)}</option>
                          ))}
                        </Select>
                      </label>
                    )}
                    {isPublic && isPortal && (
                      <>
                        <p className="text-sm text-mute">{t('dashshare.portal_hint')}</p>
                        <label className="block text-sm font-semibold" htmlFor="dsh-project">{t('dashshare.portal_project')}
                          <input id="dsh-project" data-testid="dashshare-portal-project" className="input mt-1 w-full" dir="ltr" value={projectId} onChange={(e) => setProjectId(e.target.value)} autoComplete="off" />
                        </label>
                        <label className="block text-sm font-semibold" htmlFor="dsh-party">{t('dashshare.portal_party')}
                          <input id="dsh-party" data-testid="dashshare-portal-party" className="input mt-1 w-full" dir="ltr" value={externalPartyId} onChange={(e) => setExternalPartyId(e.target.value)} autoComplete="off" />
                        </label>
                      </>
                    )}
                    {isPublic && (
                      <>
                        <label className="block text-sm font-semibold" htmlFor="dsh-passcode">{t('dashshare.passcode')}
                          <input id="dsh-passcode" data-testid="dashshare-passcode" type="password" className="input mt-1 w-full" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoComplete="off" />
                        </label>
                        <label className="block text-sm font-semibold" htmlFor="dsh-maxviews">{t('dashshare.max_views')}
                          <input id="dsh-maxviews" data-testid="dashshare-maxviews" type="number" min={1} className="input mt-1 w-full" value={maxViews} onChange={(e) => setMaxViews(e.target.value)} />
                        </label>
                      </>
                    )}
                  </>
                )}
                <label className="block text-sm font-semibold" htmlFor="dsh-reason">{t('dashshare.reason')}
                  <input id="dsh-reason" data-testid="dashshare-reason" className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div className="flex justify-end gap-2">
                  <button className="btn" data-testid="dashshare-cancel" onClick={close}>{t('common.cancel')}</button>
                  <button className="btn btn-primary" data-testid="dashshare-create" disabled={reason.trim().length < 3 || portalIncomplete || create.isPending} onClick={submit}>{t('dashshare.create')}</button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <input className="input w-full" dir="ltr" readOnly value={made.url} data-testid="dashshare-url" onFocus={(e) => e.target.select()} />
                  <button
                    className="btn" data-testid="dashshare-copy" aria-label={t('dashshare.copy')}
                    onClick={() => void navigator.clipboard?.writeText(made.url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); })}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                  </button>
                </div>
                <p className="text-sm text-mute">{t('dashshare.made_hint')}</p>
                {made.audience !== 'internal' && (
                  <div className="flex justify-center" data-testid="dashshare-portal-qr">
                    <QrCode value={made.url} label={t(`dashshare.audience_${made.audience}`)} />
                  </div>
                )}
                <div className="flex justify-end"><button className="btn" data-testid="dashshare-done" onClick={close}>{t('common.close')}</button></div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

const fmt = (iso: string | null | undefined, locale: string) => (iso ? new Date(iso).toLocaleString(locale) : '—');

/** Settings > Dashboard > Share links: every link of the caller (all of them for a System Admin), with revoke. */
export function ShareLinksCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const links = useShareLinks();
  const revoke = useRevokeShareLink();
  const [ask, setAsk] = useState<DashboardShareLink | null>(null);
  const [reason, setReason] = useState('');
  const locale = i18n.language === 'ar' ? 'ar-LY' : 'en-GB';
  const [now] = useState(() => Date.now()); // when the card was opened: a link that expires meanwhile shows as expired after the next load
  const stateOf = (l: DashboardShareLink) =>
    l.revoked_at ? t('dashshare.st_revoked') : l.expires_at && Date.parse(l.expires_at) <= now ? t('dashshare.st_expired')
      : l.state === 'exhausted' ? t('dashshare.st_exhausted') : t('dashshare.st_active');

  return (
    <section className="card space-y-3 p-4" data-testid="dsettings-shares">
      <h2 className="font-semibold">{t('dashshare.settings_title')}</h2>
      <p className="text-sm text-mute">{t('dashshare.settings_hint')}</p>
      {links.isLoading && <LoadingSkeleton rows={2} testid="dsettings-shares-loading" />}
      {links.data && links.data.length === 0 && <p className="text-sm text-mute" data-testid="dsettings-shares-empty">{t('dashshare.empty')}</p>}
      {links.data && links.data.length > 0 && (
        <table className="w-full text-sm" data-testid="dsettings-shares-table">
          <caption className="sr-only">{t('dashshare.settings_title')}</caption>
          <thead><tr className="text-start text-mute">
            <th className="p-1 text-start">{t('dashshare.col_label')}</th><th className="p-1 text-start">{t('dashshare.col_by')}</th>
            <th className="p-1 text-start">{t('dashshare.col_created')}</th><th className="p-1 text-start">{t('dashshare.col_expires')}</th>
            <th className="p-1 text-start">{t('dashshare.col_target')}</th><th className="p-1 text-start">{t('dashshare.col_views')}</th><th className="p-1 text-start">{t('dashshare.col_opens')}</th><th className="p-1 text-start">{t('dashshare.col_state')}</th><th className="p-1" />
          </tr></thead>
          <tbody>
            {links.data.map((l) => (
              <tr key={l.id} data-testid={`dsettings-share-${l.id}`}>
                <td className="p-1">{l.label || t('dashshare.untitled')}</td>
                <td className="p-1">{l.created_by_name}</td>
                <td className="p-1" dir="ltr">{fmt(l.created_at, locale)}</td>
                <td className="p-1" dir="ltr">{fmt(l.expires_at, locale)}</td>
                <td className="p-1">{l.audience && l.audience !== 'internal' ? t(`dashshare.audience_${l.audience}`) : l.is_public ? t('dashshare.public') : t('dashshare.internal')} · {l.target_kind}{l.target_id ? ` · ${l.target_id}` : ''}</td><td className="p-1">{l.view_count}{l.max_views ? ` / ${l.max_views}` : ''}</td><td className="p-1">{l.open_count}</td>
                <td className="p-1">{stateOf(l)}</td>
                <td className="p-1">
                  {!l.revoked_at && (
                    <button className="btn btn-ghost p-1" aria-label={t('dashshare.revoke')} data-testid={`dsettings-share-revoke-${l.id}`} onClick={() => { setAsk(l); setReason(''); }}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ShareLinkSettingsPanel />
      {ask && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" data-testid="dashshare-revoke-dialog">
          <div className="card w-full max-w-sm space-y-3 p-4">
            <h3 className="font-semibold">{t('dashshare.revoke_title', { label: ask.label || t('dashshare.untitled') })}</h3>
            <label className="block text-sm font-semibold" htmlFor="dsh-rev-reason">{t('dashshare.reason')}
              <input id="dsh-rev-reason" data-testid="dashshare-revoke-reason" className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="flex justify-end gap-2">
              <button className="btn" data-testid="dashshare-revoke-cancel" onClick={() => setAsk(null)}>{t('common.cancel')}</button>
              <button
                className="btn btn-primary" data-testid="dashshare-revoke-confirm" disabled={reason.trim().length < 3 || revoke.isPending}
                onClick={() => revoke.mutate({ id: ask.id, reason: reason.trim() }, { onSuccess: () => setAsk(null), onError: () => toast(t('dashshare.revoke_failed')) })}
              >{t('dashshare.revoke')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

const TARGET_KINDS: ShareTargetKind[] = ['dashboard', 'report', 'report_pack', 'board_pack'];

/** Admin settings for public share links (999686): off by default, allowed targets, TTL, contacts/prices, kill switch. */
function ShareLinkSettingsPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const settings = useShareLinkSettings();
  const save = useSaveShareLinkSettings();
  const kill = useShareLinkKillSwitch();
  const [reason, setReason] = useState('');
  const d = settings.data;
  if (!d) return null;
  const base = {
    public_enabled: d.public_enabled, allowed_targets: d.allowed_targets, max_ttl_days: d.max_ttl_days,
    kill_switch: d.kill_switch, allow_contacts: d.allow_contacts, allow_prices: d.allow_prices,
    passcode_required_sensitive: d.passcode_required_sensitive, rate_limit_per_min: d.rate_limit_per_min,
    expiry_warning_days: d.expiry_warning_days,
    customer_portal_enabled: d.customer_portal_enabled === true,
    regulator_portal_enabled: d.regulator_portal_enabled === true,
  };
  const toggleTarget = (kind: ShareTargetKind, on: boolean) => {
    const allowed = on ? [...new Set([...d.allowed_targets, kind])] : d.allowed_targets.filter((k) => k !== kind);
    save.mutate({ ...base, allowed_targets: allowed, reason: reason.trim() }, { onError: () => toast(t('dashshare.settings_failed')) });
  };
  const patch = (body: Partial<typeof base>) =>
    save.mutate({ ...base, ...body, reason: reason.trim() }, { onError: () => toast(t('dashshare.settings_failed')) });
  const disabled = d.can_edit !== true || reason.trim().length < 3 || save.isPending;
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="dsettings-share-settings">
      <h3 className="font-semibold">{t('dashshare.public_settings')}</h3>
      <p className="text-sm text-mute">{t('dashshare.public_settings_hint')}</p>
      <label className="block text-sm font-semibold" htmlFor="dsh-settings-reason">{t('dashshare.reason')}
        <input id="dsh-settings-reason" data-testid="dashshare-settings-reason" className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} disabled={d.can_edit !== true} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dashshare-public-enabled" checked={d.public_enabled} disabled={disabled}
          onChange={(e) => patch({ public_enabled: e.target.checked })} /> {t('dashshare.public_enabled')}
      </label>
      <div className="flex flex-wrap gap-3 text-sm">
        {TARGET_KINDS.map((kind) => (
          <label key={kind} className="flex items-center gap-1">
            <input type="checkbox" data-testid={`dashshare-target-${kind}`} checked={d.allowed_targets.includes(kind)} disabled={disabled}
              onChange={(e) => toggleTarget(kind, e.target.checked)} /> {kind}
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dashshare-allow-contacts" checked={d.allow_contacts} disabled={disabled}
          onChange={(e) => patch({ allow_contacts: e.target.checked })} /> {t('dashshare.allow_contacts')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dashshare-allow-prices" checked={d.allow_prices} disabled={disabled}
          onChange={(e) => patch({ allow_prices: e.target.checked })} /> {t('dashshare.allow_prices')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dashshare-customer-portal" checked={base.customer_portal_enabled} disabled={disabled}
          onChange={(e) => patch({ customer_portal_enabled: e.target.checked })} /> {t('dashshare.customer_portal')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dashshare-regulator-portal" checked={base.regulator_portal_enabled} disabled={disabled}
          onChange={(e) => patch({ regulator_portal_enabled: e.target.checked })} /> {t('dashshare.regulator_portal')}
      </label>
      <label className="block text-sm font-semibold" htmlFor="dsh-max-ttl">{t('dashshare.max_ttl')}
        <input id="dsh-max-ttl" data-testid="dashshare-max-ttl" type="number" min={1} max={365} className="input mt-1 w-32" defaultValue={d.max_ttl_days} disabled={disabled}
          onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 365 && v !== d.max_ttl_days) patch({ max_ttl_days: v }); }} />
      </label>
      <button className="btn" data-testid="dashshare-kill-switch" disabled={d.can_edit !== true || reason.trim().length < 3 || kill.isPending}
        onClick={() => kill.mutate({ on: !d.kill_switch, reason: reason.trim() }, { onError: () => toast(t('dashshare.settings_failed')) })}>
        {d.kill_switch ? t('dashshare.kill_off') : t('dashshare.kill_on')}
      </button>
      {d.kill_switch && <p className="text-sm" role="alert">{t('dashshare.kill_active')}</p>}
    </div>
  );
}
