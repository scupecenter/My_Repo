import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { api } from '@/api/client';
import { useCustomRegisters, useEnableCustomRegister, useUpdateCustomRegister } from '@/api/customRegisters';
import { useDocumentSearchIndex, useSetDocumentSearchOcr } from '@/api/documentSearchIndex';
import { useDeleteMarketplacePayments, useInstallPackage, useMarketplace, useMarketplaceCheckout, useMarketplacePayments, useMarketplaceRefund, usePackages, useSaveMarketplacePayments, useSetExternalSuspended, useSetPackageEnabled, useTestMarketplacePayments, useTestPackage, useWipePackage, type MarketplaceCard } from '@/api/marketplace';
import { useOutbound, useSetOutboundEnabled } from '@/api/outbound';
import { useSaveUiFeatures, useUiFeaturesSetting, type UiFeaturesPatch } from '@/api/uiFeatures';
import { useSetWeatherConfig, useWeatherConfig } from '@/api/weather';
import { errText, FormDialog } from '@/components/FormDialog';
import { UpdaterRemote } from './UpdaterRemote';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { applyLanguagePack, forgetMarketplacePackage, rememberMarketplacePackage } from '@/i18n';
import { fmtDateTime } from '@/lib/time';

const KINDS = ['module', 'custom_register', 'ui_feature', 'module_switch', 'package'] as const;
const STATES = ['on', 'off', 'restricted'] as const;

/**
 * Settings, Screens, App Marketplace / سوق الإضافات (FT-32, contract 0.15.5072, spec docs/specs/ft32-app-marketplace.md): every optional part of
 * the system as a card, read live from the owning mechanisms. Turning a card on or off calls the owning setting through its existing route (reason,
 * If-Match and the audit row stay with the owner; rule 1 of the spec). A card the caller may not change is shown read only with the right the
 * owning route checks (rule 3 of the spec), never hidden. The grid holds one column on a narrow screen, two from md and three from xl: a card is a
 * short summary meant to be scanned, and wider rows stretch the text past a comfortable line length.
 */

/** Native Stripe/PayPal panel: OFF by default, sealed keys, test fingerprint binding. */
function MarketplacePaymentsPanel() {
  const { t } = useTranslation();
  const q = useMarketplacePayments();
  const test = useTestMarketplacePayments();
  const save = useSaveMarketplacePayments();
  const wipe = useDeleteMarketplacePayments();
  const checkout = useMarketplaceCheckout();
  const refund = useMarketplaceRefund();
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [fingerprints, setFingerprints] = useState<{ stripe?: string; paypal?: string }>({});
  if (!q.data) return null;
  const cur = q.data;
  const f = draft ?? { enabled: cur.enabled, stripe_mode: cur.stripe.mode, publishable_key: cur.stripe.publishable_key,
    stripe_secret: '', stripe_webhook: '', paypal_mode: cur.paypal.mode, client_id: cur.paypal.client_id,
    paypal_secret: '', webhook_id: cur.paypal.webhook_id,
    mappings: JSON.stringify(cur.mappings), package_key: '', provider: 'stripe' };
  const set = (k: string, v: string | boolean) => { setDraft({ ...f, [k]: v }); setFingerprints({}); };
  const body = () => ({ enabled: f.enabled === true,
    stripe: { mode: String(f.stripe_mode), publishable_key: String(f.publishable_key),
      ...(String(f.stripe_secret) ? { secret: String(f.stripe_secret) } : {}),
      ...(String(f.stripe_webhook) ? { webhook_secret: String(f.stripe_webhook) } : {}) },
    paypal: { mode: String(f.paypal_mode), client_id: String(f.client_id),
      ...(String(f.paypal_secret) ? { secret: String(f.paypal_secret) } : {}),
      webhook_id: String(f.webhook_id) },
    mappings: JSON.parse(String(f.mappings || '[]')) as unknown, reason });
  const err = (e: Error) => setResult(errText(e, t));
  const field = (k: string, label: string, secret = false) => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" type={secret ? 'password' : 'text'}
        data-testid={`mppay-${k}`} value={String(f[k] ?? '')} autoComplete="off"
        onChange={(e) => set(k, e.target.value)} /></label>);
  return (
    <section className="card space-y-3 p-4" data-testid="marketplace-payments">
      <h2 className="font-bold">{t('marketplace.pay_title')}</h2>
      <p className="text-sm text-mute">{t('marketplace.pay_note')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="mppay-enabled" checked={f.enabled === true}
          onChange={(e) => set('enabled', e.target.checked)} />{t('marketplace.pay_enabled')}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('stripe_mode', 'marketplace.pay_stripe_mode')}{field('publishable_key', 'marketplace.pay_publishable')}
        {field('stripe_secret', cur.stripe.secret_configured ? 'marketplace.pay_secret_set' : 'marketplace.pay_stripe_secret', true)}
        {field('stripe_webhook', cur.stripe.webhook_configured ? 'marketplace.pay_secret_set' : 'marketplace.pay_stripe_webhook', true)}
        {field('paypal_mode', 'marketplace.pay_paypal_mode')}{field('client_id', 'marketplace.pay_client_id')}
        {field('paypal_secret', cur.paypal.secret_configured ? 'marketplace.pay_secret_set' : 'marketplace.pay_paypal_secret', true)}
        {field('webhook_id', 'marketplace.pay_webhook_id')}
      </div>
      <label className="block text-sm">{t('marketplace.pay_mappings')}
        <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={3} data-testid="mppay-mappings"
          value={String(f.mappings)} onChange={(e) => set('mappings', e.target.value)} /></label>
      <label className="block text-sm">{t('marketplace.pkg_reason')}
        <input className="input mt-1 w-full" data-testid="mppay-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="mppay-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="mppay-test"
          onClick={() => { try { test.mutate(body(), { onSuccess: (r) => {
            setFingerprints({ stripe: r.fingerprints.stripe ?? undefined, paypal: r.fingerprints.paypal ?? undefined });
            setResult(t('marketplace.pay_tested')); }, onError: err }); } catch (e) { err(e as Error); } }}>
          {t('marketplace.pay_test')}</button>
        <button type="button" className="btn btn-accent" data-testid="mppay-save"
          disabled={save.isPending || reason.trim().length < 3 || (f.enabled === true && !fingerprints.stripe && !fingerprints.paypal)}
          onClick={() => { try { save.mutate({ ...body(), tested_fingerprints: fingerprints },
            { onSuccess: () => { setDraft(null); setResult(t('marketplace.pay_saved')); }, onError: err }); }
            catch (e) { err(e as Error); } }}>
          {t('marketplace.pay_save')}</button>
        <button type="button" className="btn" data-testid="mppay-delete"
          disabled={wipe.isPending || reason.trim().length < 3}
          onClick={() => wipe.mutate({ reason }, { onSuccess: () => { setDraft(null); setResult(t('marketplace.pay_deleted')); }, onError: err })}>
          {t('marketplace.pay_delete')}</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('provider', 'marketplace.pay_provider')}{field('package_key', 'marketplace.pay_package')}
      </div>
      <button type="button" className="btn" data-testid="mppay-checkout"
        disabled={!cur.enabled || !String(f.package_key)}
        onClick={() => checkout.mutate({ provider: String(f.provider), package_key: String(f.package_key),
          success_url: `${window.location.origin}/admin/settings/screens/marketplace?paid=1`,
          cancel_url: `${window.location.origin}/admin/settings/screens/marketplace?paid=0` },
          { onSuccess: (r) => { window.location.href = r.approve_url; }, onError: err })}>
        {t('marketplace.pay_checkout')}</button>
      {cur.checkouts.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="mppay-checkouts">
          {cur.checkouts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2">
              <span dir="ltr">{c.provider} {c.package_key} {c.status} {c.amount_minor} {c.currency}</span>
              {(c.status === 'paid' || c.status === 'partially_refunded') && (
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mppay-refund-${c.id}`}
                  disabled={reason.trim().length < 3}
                  onClick={() => refund.mutate({ checkout_id: c.id, reason },
                    { onSuccess: () => setResult(t('marketplace.pay_refunded')), onError: err })}>
                  {t('marketplace.pay_refund')}</button>)}
            </li>))}
        </ul>)}
    </section>
  );
}

/** One reason dialog drives the owning route of the card. The verb is the owner's own action name, never a generic "install". */
function Toggle({ card, verb, busy, error, onFlip }: { card: MarketplaceCard; verb: string; busy: boolean; error: string | null; onFlip: (reason: string, done: () => void) => void }) {
  const [open, setOpen] = useState(false);
  const id = card.key.replace(':', '-');
  return (
    <>
      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mp-toggle-${id}`} onClick={() => setOpen(true)}>{verb}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`mp-dialog-${id}`} title={`${verb}: ${card.name_en}`} busy={busy} error={error}
          onSubmit={(reason) => onFlip(reason, () => setOpen(false))} />
      )}
    </>
  );
}

/** A toggle child per owning route: it fetches exactly the setting it flips, so nothing else loads. */
function UiToggle({ card }: { card: MarketplaceCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useUiFeaturesSetting();
  const save = useSaveUiFeatures();
  const section = card.key.slice('ui:'.length);
  const cur = (q.data?.sections as unknown as Record<string, Record<string, unknown> | undefined> | undefined)?.[section];
  if (!q.data || typeof cur?.enabled !== 'boolean') return null; // a section without an on/off flag is changed on its own screen only
  return (
    <Toggle card={card} verb={t(card.state === 'on' ? 'marketplace.turn_off' : 'marketplace.turn_on')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
      onFlip={(reason, done) => save.mutate(
        { sections: { [section]: { ...cur, enabled: !cur.enabled } } as unknown as UiFeaturesPatch, reason, version: q.data.version },
        { onSuccess: () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); done(); } })} />
  );
}

function WeatherToggle({ card }: { card: MarketplaceCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useWeatherConfig();
  const save = useSetWeatherConfig();
  if (!q.data) return null;
  const s = q.data;
  const body = (reason: string) => ({ enabled: card.state !== 'on', provider: s.provider, days: s.days, refresh_minutes: s.refresh_minutes, rain_mm: s.rain_mm, wind_kmh: s.wind_kmh, heat_c: s.heat_c, reason });
  return (
    <Toggle card={card} verb={t(card.state === 'on' ? 'marketplace.turn_off' : 'marketplace.turn_on')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
      onFlip={(reason, done) => save.mutate({ version: s.version, body: body(reason) },
        { onSuccess: () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); done(); } })} />
  );
}

function OutboundToggle({ card }: { card: MarketplaceCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useOutbound();
  const save = useSetOutboundEnabled();
  if (!q.data) return null;
  return (
    <Toggle card={card} verb={t(card.state === 'on' ? 'marketplace.turn_off' : 'marketplace.turn_on')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
      onFlip={(reason, done) => save.mutate({ version: q.data.version, body: { enabled: card.state !== 'on', reason } },
        { onSuccess: () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); done(); } })} />
  );
}

function OcrToggle({ card }: { card: MarketplaceCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useDocumentSearchIndex();
  const save = useSetDocumentSearchOcr();
  if (!q.data) return null;
  return (
    <Toggle card={card} verb={t(card.state === 'on' ? 'marketplace.turn_off' : 'marketplace.turn_on')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
      onFlip={(reason, done) => save.mutate({ version: q.data.ocr_version, body: { enabled: card.state !== 'on', reason } },
        { onSuccess: () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); done(); } })} />
  );
}

/** A custom register: hidden -> show; draft -> the enable door (a required column must exist); live -> hide. Data is never deleted (rule 5). */
function RegisterToggle({ card }: { card: MarketplaceCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useCustomRegisters();
  const update = useUpdateCustomRegister();
  const enable = useEnableCustomRegister();
  const r = q.data?.items.find((x) => x.module_key === card.key.slice('register:'.length));
  if (!r) return null;
  const busy = update.isPending || enable.isPending;
  const error = update.isError ? errText(update.error, t) : enable.isError ? errText(enable.error, t) : null;
  const done = () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); };
  // the owner's own action names: show a hidden register, enable a draft, hide a live one
  const verb = t(!r.is_active ? 'marketplace.show' : !r.enabled ? 'marketplace.enable' : 'marketplace.hide');
  return (
    <Toggle card={card} verb={verb} busy={busy} error={error}
      onFlip={(reason, close) => {
        const ok = { onSuccess: () => { done(); close(); } };
        if (!r.is_active) update.mutate({ key: r.register_key, version: r.version, patch: { is_active: true, reason } }, ok);
        else if (!r.enabled) enable.mutate({ key: r.register_key, version: r.version, reason }, ok);
        else update.mutate({ key: r.register_key, version: r.version, patch: { is_active: false, reason } }, ok);
      }} />
  );
}

/** The toggle of a card, dispatched to the owning route; null where the owner has no on/off for this caller. */
function CardSwitch({ card }: { card: MarketplaceCard }) {
  if (card.kind === 'ui_feature') return <UiToggle card={card} />;
  if (card.kind === 'custom_register') return <RegisterToggle card={card} />;
  if (card.key === 'switch:weather') return <WeatherToggle card={card} />;
  if (card.key === 'switch:outbound') return <OutboundToggle card={card} />;
  if (card.key === 'switch:ocr') return <OcrToggle card={card} />;
  return null;
}

/** E3: the global external kill switch; only a System Admin sees the toggle (can_edit), everyone with catalogue view sees the state. */
function KillSwitch({ suspended, version, canEdit }: { suspended: boolean; version: number; canEdit: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const save = useSetExternalSuspended();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="mp-killswitch">
      <span className={`chip ${suspended ? 'bg-lateBg text-lateInk' : 'bg-card2'}`}>{t(suspended ? 'marketplace.external_suspended_on' : 'marketplace.external_suspended_off')}</span>
      {canEdit && <button type="button" className="btn px-2 py-1 text-xs" data-testid="mp-killswitch-toggle" onClick={() => setOpen(true)}>{t(suspended ? 'marketplace.external_resume' : 'marketplace.external_suspend')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mp-killswitch-dialog" title={t(suspended ? 'marketplace.external_resume' : 'marketplace.external_suspend')}
          busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version, body: { suspended: !suspended, reason } },
            { onSuccess: () => { toast(t('settings.audited')); void qc.invalidateQueries({ queryKey: ['marketplace'] }); setOpen(false); } })} />
      )}
    </div>
  );
}

export function Marketplace() {
  const { t, i18n } = useTranslation();
  const q = useMarketplace();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<string>('all');
  const [state, setState] = useState<string>('all');
  const ar = i18n.language.startsWith('ar');
  const name = (c: MarketplaceCard): string => {
    if (c.kind === 'module') {
      const k = `nav.${c.key.slice('module:'.length)}`;
      if (i18n.exists(k)) return t(k);
    }
    return ar && c.name_ar ? c.name_ar : c.name_en;
  };
  const cards = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data?.cards ?? []).filter((c) =>
      (kind === 'all' || c.kind === kind)
      && (state === 'all' || c.state === state)
      && (!needle || c.name_en.toLowerCase().includes(needle) || (c.name_ar ?? '').includes(search.trim()) || (c.summary_en ?? '').toLowerCase().includes(needle) || (c.summary_ar ?? '').includes(search.trim()) || c.key.toLowerCase().includes(needle)));
  }, [q.data, search, kind, state]);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="marketplace-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="marketplace-loading" />;
  return (
    <div className="space-y-3" data-testid="page-marketplace">
      <section className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('marketplace.title')}</h2>
          <p className="text-sm text-mute">{t('marketplace.note')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="input w-full max-w-xs" placeholder={t('marketplace.search')} aria-label={t('marketplace.search')} value={search} onChange={(e) => setSearch(e.target.value)} data-testid="mp-search" />
          {(['all', ...KINDS] as const).map((k) => (
            <button key={k} type="button" className={`btn px-2 py-1 text-xs ${kind === k ? 'btn-accent' : ''}`} data-testid={`mp-kind-${k}`} onClick={() => setKind(k)}>{t(`marketplace.kind_${k}`)}</button>
          ))}
          {(['all', ...STATES] as const).map((s) => (
            <button key={s} type="button" className={`btn px-2 py-1 text-xs ${state === s ? 'btn-accent' : ''}`} data-testid={`mp-state-${s}`} onClick={() => setState(s)}>{t(`marketplace.state_${s}`)}</button>
          ))}
        </div>
        <InstallFromFile />
        <UpdaterRemote />
        <MarketplacePaymentsPanel />
        <p className="text-xs text-mute" data-testid="mp-counts">{t('marketplace.counts', { on: q.data.counts.on, off: q.data.counts.off, restricted: q.data.counts.restricted, total: q.data.counts.total })}</p>
        <KillSwitch suspended={q.data.external_suspended.suspended} version={q.data.external_suspended.version} canEdit={q.data.external_suspended.can_edit} />
      </section>
      {cards.length === 0 ? (
        <p className="card p-4 text-sm text-mute" data-testid="mp-empty">{t('marketplace.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="mp-grid">
          {cards.map((c) => {
            const id = c.key.replace(':', '-');
            return (
              <li key={c.key} className="card flex h-full flex-col space-y-1 p-4" data-testid={`mp-card-${id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="min-w-0 break-words font-bold">{name(c)}</h3>
                  <span className={`chip shrink-0 whitespace-nowrap ${c.state === 'on' ? 'bg-doneBg text-doneInk' : c.state === 'restricted' ? 'bg-waitBg text-waitInk' : 'bg-card2'}`} data-testid={`mp-badge-${id}`}>{t(`marketplace.${c.state}`)}</span>
                </div>
                <p className="text-xs text-mute">{t(`marketplace.kind_${c.kind}`)}</p>
                {(ar ? c.summary_ar : c.summary_en) && <p className="text-sm text-mute" data-testid={`mp-summary-${id}`}>{(ar ? c.summary_ar : c.summary_en) ?? ''}</p>}
                {(ar ? c.audience_ar : c.audience_en) && <p className="text-xs text-mute" data-testid={`mp-audience-${id}`}>{t('marketplace.audience', { who: (ar ? c.audience_ar : c.audience_en) ?? '' })}</p>}
                {c.version !== null && <p className="text-xs text-mute" data-testid={`mp-version-${id}`}>{t('marketplace.version_line', { version: c.version })}</p>}
                {(ar ? c.compat_ar : c.compat_en) && <p className="text-xs text-mute" data-testid={`mp-compat-${id}`}>{(ar ? c.compat_ar : c.compat_en) ?? ''}</p>}
                {c.last_change && <p className="text-xs text-mute" data-testid={`mp-lastchange-${id}`}>{t('marketplace.last_change', { at: fmtDateTime(c.last_change.at, i18n.language), by: c.last_change.by, action: c.last_change.action })}</p>}
                {c.gated && <p className="text-xs text-mute">{t('marketplace.gated')}</p>}
                <div className="flex flex-wrap gap-1">
                  {c.external && <span className="chip bg-waitBg text-waitInk" data-testid={`mp-external-${id}`}>{t('marketplace.external')}</span>}
                  {c.suspended && <span className="chip bg-lateBg text-lateInk" data-testid={`mp-suspended-${id}`}>{t('marketplace.suspended')}</span>}
                </div>
                <p className="text-xs text-mute" data-testid={`mp-permissions-${id}`}>{ar ? c.permissions_ar : c.permissions_en}</p>
                <p className="text-xs text-mute" data-testid={`mp-datapolicy-${id}`}>{ar ? c.data_policy_ar : c.data_policy_en}</p>
                {c.depends_on.length > 0 && (
                  <p className="text-xs text-mute" data-testid={`mp-depends-${id}`}>
                    {t('marketplace.depends_on', { deps: c.depends_on.join(', ') })}
                    {c.depends_on.some((d) => { const dep = q.data.cards.find((x) => x.key === d); return dep && dep.state === 'off'; }) && ` ${t('marketplace.depends_warning')}`}
                  </p>
                )}
                <p className="text-xs text-mute" data-testid={`mp-approval-${id}`}>{ar ? c.approval_ar : c.approval_en}</p>
                <p className="text-xs text-mute" data-testid={`mp-security-${id}`}>{ar ? c.security_ar : c.security_en}</p>
                <p className="text-xs text-mute" data-testid={`mp-rollback-${id}`}>{ar ? c.rollback_ar : c.rollback_en}</p>
                <p className="text-xs text-mute" data-testid={`mp-release-${id}`}>{ar ? c.release_ar : c.release_en}</p>
                {!c.can_edit && (
                  <p className="text-xs text-mute" data-testid={`mp-readonly-${id}`}>
                    {c.owner_right ? t('marketplace.readonly_right', { right: t(`marketplace.right_${c.owner_right.replace(':', '_').replace('.', '_')}`) }) : t('marketplace.readonly')}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                  {c.settings_link && <NavLink to={c.settings_link} className="btn px-2 py-1 text-xs" data-testid={`mp-open-${id}`}>{t('marketplace.open')}</NavLink>}
                  {c.switchable && c.can_edit && <CardSwitch card={c} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}


/** Install from file: choose a package file, test it, install it, then enable, disable or wipe it. */
function InstallFromFile() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePackages();
  const test = useTestPackage();
  const install = useInstallPackage();
  const toggle = useSetPackageEnabled();
  const wipe = useWipePackage();
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  const applyPack = async (key: string) => {
    try {
      const pack = await api.get<{ code: string; dir: 'ltr' | 'rtl'; translations: Record<string, string> }>(
        `/settings/marketplace/packages/${key}/translations`);
      rememberMarketplacePackage(key);
      await applyLanguagePack(pack.code, pack.dir, pack.translations);
      setResult(t('marketplace.pkg_applied'));
    } catch (e) { err(e as { problem?: { detail?: string; code?: string } }); }
  };
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="mp-install-file">
      <div><h3 className="font-semibold">{t('marketplace.pkg_title')}</h3>
      <p className="text-sm text-mute">{t('marketplace.pkg_note')}</p></div>
      <label className="block text-sm">{t('marketplace.pkg_file')}
        <input className="input mt-1 w-full" type="file" accept=".json,application/json" data-testid="mp-pkg-file"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <label className="block text-sm">{t('marketplace.pkg_reason')}
        <input className="input mt-1 w-full" data-testid="mp-pkg-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {result && <p className="text-sm" data-testid="mp-pkg-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="mp-pkg-test" disabled={!file || test.isPending}
          onClick={() => file && test.mutate(file, { onSuccess: (r) => setResult(r.detail), onError: err })}>{t('marketplace.pkg_test')}</button>
        <button type="button" className="btn btn-accent" data-testid="mp-pkg-install"
          disabled={!file || install.isPending || reason.trim().length < 3}
          onClick={() => file && install.mutate({ file, reason },
            { onSuccess: () => { setResult(t('marketplace.pkg_installed')); toast(t('settings.audited')); }, onError: err })}>
          {t('marketplace.pkg_install')}</button>
      </div>
      {(q.data?.items ?? []).map((pkg) => (
        <div key={pkg.key} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm" data-testid={`mp-pkg-${pkg.key}`}>
          <span className="font-semibold">{pkg.name_en}</span>
          <span className="font-mono text-xs">{pkg.key} {pkg.version} {pkg.kind}</span>
          <span className="chip bg-card2 text-mute">{t(pkg.enabled ? 'marketplace.on' : 'marketplace.off')}</span>
          {pkg.kind === 'language_pack' && pkg.enabled && (
            <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mp-pkg-apply-${pkg.key}`}
              onClick={() => void applyPack(pkg.key)}>{t('marketplace.pkg_apply')}</button>
          )}
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mp-pkg-toggle-${pkg.key}`}
            disabled={toggle.isPending || reason.trim().length < 3}
            onClick={() => { if (pkg.enabled) forgetMarketplacePackage(); toggle.mutate({ key: pkg.key, enabled: !pkg.enabled, reason }, { onError: err }); }}>
            {t(pkg.enabled ? 'marketplace.turn_off' : 'marketplace.turn_on')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mp-pkg-wipe-${pkg.key}`}
            disabled={wipe.isPending || reason.trim().length < 3}
            onClick={() => { forgetMarketplacePackage(); wipe.mutate({ key: pkg.key, reason }, { onError: err }); }}>{t('marketplace.pkg_wipe')}</button>
        </div>
      ))}
    </div>
  );
}
